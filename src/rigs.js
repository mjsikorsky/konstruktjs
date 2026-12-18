import { createMotionRig } from './motionRig.js'
import { createGateRig } from './homestead/rig.js'
import { createCoverRig } from './coverRig.js'
import { createRainBarrelRig } from './workshop/barrel.js'
import { describePlacement } from './placement.js'

const GATE_KINDS = new Set([
  'yardFence',
  'estateFence',
  'gardenPortal',
  'arborGate',
  'post-rail'
])

function cloneVec(v) {
  return v ? { x: v.x, y: v.y, z: v.z } : undefined
}

/**
 * Inspect any built Structure (or its Plan) and emit a uniform list of
 * kinematic JointDescriptor records across swings, sluices, greenhouses,
 * gates, slatted pool covers, and rain barrels.
 */
export function describeJoints(source) {
  const plan = source?.plan ?? source
  if (!plan || typeof plan !== 'object') return []

  const joints = []

  if (plan.kind === 'playFrame' && plan.playFrame?.mode === 'swing') {
    for (const seat of plan.playFrame.seats ?? []) {
      joints.push({
        id: seat.id,
        channel: seat.id,
        rigType: 'motion',
        kind: 'hinge',
        unit: 'deg',
        min: -45,
        max: 45,
        initial: seat.angle ?? 0,
        pivot: cloneVec(seat.pivot),
        axis: cloneVec(seat.axis),
        partIds: [...(seat.partIds ?? [])]
      })
    }
  } else if (plan.kind === 'vault' && plan.vault?.mode === 'sluice') {
    for (const g of plan.vault.gates ?? []) {
      joints.push({
        id: g.id,
        channel: g.id,
        rigType: 'motion',
        kind: 'slide',
        unit: 'm',
        min: 0,
        max: g.maxLift,
        initial: g.lift ?? 0,
        axis: { x: 0, y: 1, z: 0 },
        partIds: [...(g.partIds ?? [])]
      })
    }
  } else if (plan.kind === 'greenhouse' && plan.greenhouse) {
    const { door, vents = [] } = plan.greenhouse
    if (door?.mode === 'leaf') {
      joints.push({
        id: 'door',
        channel: 'door',
        rigType: 'motion',
        kind: 'hinge',
        unit: 'deg',
        min: 0,
        max: 95,
        initial: door.angle ?? 0,
        pivot: cloneVec(door.pivot),
        axis: cloneVec(door.axis),
        partIds: [...(door.partIds ?? [])]
      })
    }
    vents.forEach((v, i) => {
      joints.push({
        id: 'vent-' + i,
        channel: 'vent-' + i,
        rigType: 'motion',
        kind: 'hinge',
        unit: 'deg',
        min: 0,
        max: 45,
        initial: v.angle ?? 0,
        pivot: cloneVec(v.pivot),
        axis: cloneVec(v.axis),
        partIds: [...(v.partIds ?? [])]
      })
    })
  } else if (
    GATE_KINDS.has(plan.kind) &&
    plan.gates?.length === 1 &&
    (plan.kind !== 'post-rail' || plan.joinery?.layout === 'gate')
  ) {
    const [gate] = plan.gates
    const measured = plan.kind === 'post-rail' && plan.joinery?.layout === 'gate'
    const maxAngle = gate.maxAngle ?? 105
    for (const [i, leaf] of (gate.leaves ?? []).entries()) {
      joints.push({
        id: leaf.id,
        channel: 'leaf' + i,
        rigType: 'gate',
        kind: 'hinge',
        unit: 'deg',
        min: measured ? 0 : -maxAngle,
        max: maxAngle,
        initial: leaf.angle ?? 0,
        pivot: cloneVec(leaf.hinge),
        axis: { x: 0, y: 1, z: 0 },
        partIds: [...(leaf.partIds ?? [])]
      })
    }
  } else if (plan.kind === 'pool' && plan.cover?.type === 'slatted') {
    joints.push({
      id: 'cover',
      channel: 'cover',
      rigType: 'cover',
      kind: 'progress',
      unit: 'ratio',
      min: 0,
      max: 1,
      initial: plan.cover.progress ?? 0,
      partIds: []
    })
  } else if (plan.kind === 'rainBarrel' && plan.barrel) {
    joints.push({
      id: 'fill',
      channel: 'fill',
      rigType: 'rainBarrel',
      kind: 'progress',
      unit: 'ratio',
      min: 0,
      max: 1,
      initial: plan.barrel.fill ?? 0,
      partIds: []
    })
  }

  return joints
}

/**
 * Unified kinematic rig factory wrapping createMotionRig, createGateRig,
 * createCoverRig, and createRainBarrelRig behind one consistent interface.
 */
export function createRig(model) {
  const joints = describeJoints(model)
  if (!joints.length) {
    throw new TypeError(
      `Structure kind "${model?.plan?.kind ?? 'unknown'}" has no controllable joints.`
    )
  }

  const rigType = joints[0].rigType
  if (rigType === 'motion') {
    const inner = createMotionRig(model)
    return {
      type: 'motion',
      group: inner.group,
      get joints() {
        const byId = new Map(inner.channels.map(c => [c.id, c.value]))
        return joints.map(j => ({ ...j, value: byId.get(j.id) ?? j.initial }))
      },
      get channels() {
        return inner.channels
      },
      set(values) {
        inner.set(values)
      },
      reset() {
        inner.reset()
      },
      describe(matrix, include) {
        return inner.describe(matrix, include)
      },
      dispose() {
        inner.dispose()
      }
    }
  }

  if (rigType === 'gate') {
    const inner = createGateRig(model)
    const leafIds = inner.leaves.map(l => l.id)
    const initialAngles = inner.leaves.map(l => l.angle)
    return {
      type: 'gate',
      group: inner.group,
      get joints() {
        return joints.map((j, i) => ({ ...j, value: inner.leaves[i].angle }))
      },
      get channels() {
        return joints.map((j, i) => ({
          id: j.channel,
          unit: j.unit,
          min: j.min,
          max: j.max,
          initial: j.initial,
          value: inner.leaves[i].angle,
          partIds: j.partIds
        }))
      },
      set(values) {
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
          throw new TypeError('Expected an object of joint channel values.')
        }
        let first = inner.leaves[0].angle
        let second = inner.leaves[1]?.angle
        for (const [key, val] of Object.entries(values)) {
          if (key === 'leaf0' || key === 'first' || key === leafIds[0]) {
            first = val
          } else if (
            inner.leaves.length > 1 &&
            (key === 'leaf1' || key === 'second' || key === leafIds[1])
          ) {
            second = val
          } else {
            throw new RangeError(`Unknown gate channel "${key}".`)
          }
        }
        if (inner.leaves.length > 1) inner.setAngles(first, second)
        else inner.setAngles(first)
      },
      reset() {
        if (inner.leaves.length > 1) inner.setAngles(initialAngles[0], initialAngles[1])
        else inner.setAngles(initialAngles[0])
      },
      describe(matrix, include) {
        return inner.describe(matrix, include)
      },
      dispose() {
        inner.dispose()
      }
    }
  }

  if (rigType === 'cover') {
    const inner = createCoverRig(model)
    const initial = joints[0].initial
    return {
      type: 'cover',
      group: inner.group,
      get joints() {
        return [{ ...joints[0], value: inner.progress }]
      },
      get channels() {
        return [
          {
            id: 'cover',
            unit: 'ratio',
            min: 0,
            max: 1,
            initial,
            value: inner.progress,
            partIds: []
          }
        ]
      },
      set(values) {
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
          throw new TypeError('Expected an object of joint channel values.')
        }
        for (const [key, val] of Object.entries(values)) {
          if (key !== 'cover' && key !== 'progress') {
            throw new RangeError(`Unknown cover channel "${key}".`)
          }
          inner.setProgress(val)
        }
      },
      reset() {
        inner.setProgress(initial)
      },
      describe(matrix, include) {
        return describePlacement(model.plan, matrix, include)
      },
      dispose() {
        inner.dispose()
      }
    }
  }

  if (rigType === 'rainBarrel') {
    const inner = createRainBarrelRig(model)
    const initial = joints[0].initial
    return {
      type: 'rainBarrel',
      group: inner.group,
      get joints() {
        return [{ ...joints[0], value: inner.fill }]
      },
      get channels() {
        return [
          {
            id: 'fill',
            unit: 'ratio',
            min: 0,
            max: 1,
            initial,
            value: inner.fill,
            partIds: []
          }
        ]
      },
      set(values) {
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
          throw new TypeError('Expected an object of joint channel values.')
        }
        for (const [key, val] of Object.entries(values)) {
          if (key !== 'fill') {
            throw new RangeError(`Unknown rainBarrel channel "${key}".`)
          }
          inner.setFill(val)
        }
      },
      reset() {
        inner.setFill(initial)
      },
      describe(matrix, include) {
        return describePlacement(model.plan, matrix, include)
      },
      dispose() {
        inner.dispose()
      }
    }
  }

  throw new TypeError(`Unsupported rig type "${rigType}".`)
}
