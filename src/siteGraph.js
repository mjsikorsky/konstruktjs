import { Group, Matrix4, Quaternion, Vector3 } from 'three'
import { buildStructure, kinds } from './structure.js'
import { createFinishes } from './finishes.js'
import { createTerrainMesh } from './terrain/mesh.js'
import { createWalkSurface } from './terrain/walk.js'
import { createWetness } from './terrain/wetness.js'
import { readSite } from './terrain/site.js'
import { createSnapIndex } from './snapping.js'
import {
  approachTo,
  describePlacement,
  prepareStructure,
  spanBetween
} from './placement.js'
import { buildWireRun } from './homestead/wire-run.js'
import { createGateRig } from './homestead/rig.js'
import { createMotionRig } from './motionRig.js'
import { createCoverRig } from './coverRig.js'
import { createRainBarrelRig } from './workshop/barrel.js'
import { createAssemblyRig } from './assemblyRig.js'
import { roadOnBridge } from './paths/road.js'
import { createDrainCut, drainAlongRoad } from './paths/drain.js'
import { createBasinWater } from './stonecraft/basin.js'
import { createRillWater } from './stonecraft/stone-path.js'

const SCHEMA_VERSION = '1.0.0'
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const COLOR_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/
const KIND_SET = new Set(kinds)
const BUILTIN_APPROACH_KINDS = new Set([
  'ladder',
  'climbingNet',
  'slide',
  'shoreRamp',
  'road',
  'paving'
])
const MOTION_RIG_KINDS = new Set(['playFrame', 'vault', 'greenhouse'])
const GATE_RIG_KINDS = new Set([
  'yardFence',
  'estateFence',
  'gardenPortal',
  'arborGate',
  'post-rail'
])
const GEOMETRY_EDGE_TYPES = new Set([
  'span',
  'approach',
  'extend',
  'deckOverlay',
  'drainAlong'
])
const NODE_TYPES = new Set(['structure', 'instanced', 'wireRun'])
const EDGE_TYPES = new Set([
  'span',
  'approach',
  'extend',
  'attachPoint',
  'deckOverlay',
  'drainAlong',
  'terrainCut',
  'wireAnchor'
])
const PORT_SELECTORS = new Set([
  'connector',
  'endPlane',
  'segment',
  'wallAnchor',
  'fastener',
  'snapNearest'
])
const SNAP_TYPES = new Set(['connector', 'endpoint', 'crossing', 'segment'])
const ELEVATION_BINDINGS = new Set([
  'none',
  'startY',
  'endY',
  'levelY',
  'freeboardFromWater'
])
const COPY_ELEVATIONS = new Set(['none', 'startY', 'endY', 'levelY'])
const TERRAIN_CUT_MODES = new Set(['drainCut', 'excavate', 'flattenPad'])
const WIRE_MOUNTS = new Set(['pole', 'roof', 'wall', 'socket'])
const FINISH_SIZES = new Set([128, 256, 512, 1024])
const DETAILS = new Set(['low', 'full'])

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function isId(v) {
  return typeof v === 'string' && v.length >= 1 && v.length <= 128 && ID_RE.test(v)
}

function isPoint(p) {
  return isPlainObject(p) && Number.isFinite(p.x) && Number.isFinite(p.z)
}

function isPosition(p) {
  return isPoint(p) && Number.isFinite(p.y)
}

function isMatrixArray(m) {
  return Array.isArray(m) && m.length === 16 && m.every(Number.isFinite)
}

function isColor(v) {
  return (
    (typeof v === 'string' && COLOR_RE.test(v)) ||
    (Number.isInteger(v) && v >= 0 && v <= 0xffffff)
  )
}

function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalStringify).join(',') + ']'
  const keys = Object.keys(value).sort()
  const parts = []
  for (const k of keys) {
    if (value[k] === undefined) continue
    parts.push(JSON.stringify(k) + ':' + canonicalStringify(value[k]))
  }
  return '{' + parts.join(',') + '}'
}

function validatePortRef(ref, path, nodeMap, errors) {
  if (!isPlainObject(ref)) {
    errors.push(`${path}: portRef must be an object.`)
    return
  }
  if (!isId(ref.node)) {
    errors.push(`${path}.node: expected a valid node identifier.`)
    return
  }
  const upstream = nodeMap.get(ref.node)
  if (!upstream) {
    errors.push(`${path}.node: unknown upstream node "${ref.node}".`)
    return
  }
  if (upstream.type === 'instanced') {
    if (!isId(ref.instanceId)) {
      errors.push(`${path}.instanceId: required when referencing instanced node "${ref.node}".`)
    } else if (!upstream.placements.some(p => p.id === ref.instanceId)) {
      errors.push(`${path}.instanceId: unknown placement "${ref.instanceId}" on node "${ref.node}".`)
    }
  } else if (ref.instanceId !== undefined) {
    errors.push(`${path}.instanceId: only valid for instanced nodes.`)
  }
  const selector = ref.selector ?? 'connector'
  if (!PORT_SELECTORS.has(selector)) {
    errors.push(`${path}.selector: unsupported selector "${selector}".`)
    return
  }
  if (selector === 'connector') {
    if (ref.connectorId !== undefined && typeof ref.connectorId !== 'string')
      errors.push(`${path}.connectorId: must be a string.`)
    if (ref.connectorIndex !== undefined && !Number.isInteger(ref.connectorIndex))
      errors.push(`${path}.connectorIndex: must be an integer.`)
  } else if (selector === 'endPlane') {
    if (ref.end !== undefined && ref.end !== 'start' && ref.end !== 'end')
      errors.push(`${path}.end: must be "start" or "end".`)
  } else if (selector === 'segment') {
    if (!Number.isInteger(ref.segment) || ref.segment < 0)
      errors.push(`${path}.segment: must be a non-negative integer.`)
    if (!Number.isFinite(ref.t) || ref.t < 0 || ref.t > 1)
      errors.push(`${path}.t: must be a finite number in [0, 1].`)
  } else if (selector === 'wallAnchor' || selector === 'fastener') {
    if (ref.anchorId !== undefined && typeof ref.anchorId !== 'string')
      errors.push(`${path}.anchorId: must be a string.`)
  } else if (selector === 'snapNearest') {
    const q = ref.query
    if (!isPlainObject(q) || !isPoint(q.target)) {
      errors.push(`${path}.query.target: must provide finite x and z coordinates.`)
    } else {
      if (q.target.y !== undefined && !Number.isFinite(q.target.y))
        errors.push(`${path}.query.target.y: must be finite.`)
      if (q.radius !== undefined && (!Number.isFinite(q.radius) || q.radius <= 0))
        errors.push(`${path}.query.radius: must be positive.`)
      if (q.heightTolerance !== undefined && (!Number.isFinite(q.heightTolerance) || q.heightTolerance < 0))
        errors.push(`${path}.query.heightTolerance: must be non-negative.`)
      if (q.types !== undefined) {
        if (!Array.isArray(q.types) || !q.types.length || !q.types.every(t => SNAP_TYPES.has(t)))
          errors.push(`${path}.query.types: must be a non-empty array of valid snap types.`)
      }
    }
  }
}

function findCyclePath(nodeIds, adj) {
  const color = new Map() // 0=unvisited, 1=visiting, 2=done
  const parent = new Map()
  for (const id of nodeIds) color.set(id, 0)
  for (const start of nodeIds) {
    if (color.get(start) !== 0) continue
    const stack = [[start, 0]]
    color.set(start, 1)
    while (stack.length) {
      const top = stack[stack.length - 1]
      const [u, idx] = top
      const nexts = adj.get(u) ?? []
      if (idx < nexts.length) {
        top[1] = idx + 1
        const v = nexts[idx]
        const c = color.get(v)
        if (c === 1) {
          const cycle = [v, u]
          let cur = u
          while (cur !== v && parent.has(cur)) {
            cur = parent.get(cur)
            cycle.push(cur)
          }
          cycle.reverse()
          return cycle
        }
        if (c === 0) {
          parent.set(v, u)
          color.set(v, 1)
          stack.push([v, 0])
        }
      } else {
        color.set(u, 2)
        stack.pop()
      }
    }
  }
  return null
}

/**
 * Validate a declarative SiteGraph against the v1 schema, referential integrity,
 * and acyclic DAG constraints. Returns `{ valid, errors, order, dependencies }`.
 */
export function validateSiteGraph(graph) {
  const errors = []
  if (!isPlainObject(graph)) {
    return { valid: false, errors: ['SiteGraph must be a plain object.'], order: [], dependencies: new Map() }
  }
  if (graph.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`schemaVersion: expected "${SCHEMA_VERSION}".`)
  }
  if (graph.id !== undefined && !isId(graph.id)) {
    errors.push('id: must be a valid identifier.')
  }
  if (graph.frame !== undefined) {
    if (!isPlainObject(graph.frame)) {
      errors.push('frame: must be an object.')
    } else {
      if (graph.frame.origin !== undefined && !isPosition(graph.frame.origin))
        errors.push('frame.origin: must be a finite XYZ position.')
      if (graph.frame.yawDeg !== undefined && (!Number.isFinite(graph.frame.yawDeg) || Math.abs(graph.frame.yawDeg) > 360))
        errors.push('frame.yawDeg: must be a finite number in [-360, 360].')
      if (graph.frame.matrix !== undefined && !isMatrixArray(graph.frame.matrix))
        errors.push('frame.matrix: must be an array of 16 finite numbers.')
    }
  }
  if (graph.environment !== undefined) {
    const env = graph.environment
    if (!isPlainObject(env)) {
      errors.push('environment: must be an object.')
    } else {
      if (env.waterLevel !== undefined && env.waterLevel !== null && !Number.isFinite(env.waterLevel))
        errors.push('environment.waterLevel: must be a finite number or null.')
      if (env.ceiling !== undefined && !Number.isFinite(env.ceiling))
        errors.push('environment.ceiling: must be a finite number.')
      if (env.defaultDetail !== undefined && !DETAILS.has(env.defaultDetail))
        errors.push('environment.defaultDetail: must be "low" or "full".')
      if (env.wetness !== undefined) {
        if (!isPlainObject(env.wetness)) errors.push('environment.wetness: must be an object.')
        else {
          if (env.wetness.enabled !== undefined && typeof env.wetness.enabled !== 'boolean')
            errors.push('environment.wetness.enabled: must be boolean.')
          if (env.wetness.band !== undefined && (!Number.isFinite(env.wetness.band) || env.wetness.band <= 0))
            errors.push('environment.wetness.band: must be positive.')
          if (env.wetness.strength !== undefined && (!Number.isFinite(env.wetness.strength) || env.wetness.strength < 0 || env.wetness.strength > 1))
            errors.push('environment.wetness.strength: must be in [0, 1].')
        }
      }
    }
  }
  if (graph.finishes !== undefined) {
    const f = graph.finishes
    if (!isPlainObject(f)) errors.push('finishes: must be an object.')
    else {
      if (f.size !== undefined && !FINISH_SIZES.has(f.size))
        errors.push('finishes.size: must be 128, 256, 512 or 1024.')
      if (f.seed !== undefined && !Number.isInteger(f.seed))
        errors.push('finishes.seed: must be an integer.')
      if (f.wood !== undefined && !isColor(f.wood))
        errors.push('finishes.wood: must be a hex color string or 24-bit integer.')
      if (f.stone !== undefined && !isColor(f.stone))
        errors.push('finishes.stone: must be a hex color string or 24-bit integer.')
      if (f.relief !== undefined && (!Number.isFinite(f.relief) || f.relief < 0 || f.relief > 2))
        errors.push('finishes.relief: must be in [0, 2].')
    }
  }
  if (graph.assertions !== undefined) {
    const a = graph.assertions
    if (!isPlainObject(a)) errors.push('assertions: must be an object.')
    else {
      if (a.minFootingReserve !== undefined && (!Number.isFinite(a.minFootingReserve) || a.minFootingReserve < 0))
        errors.push('assertions.minFootingReserve: must be non-negative.')
      if (a.maxFootingDrift !== undefined && (!Number.isFinite(a.maxFootingDrift) || a.maxFootingDrift < 0))
        errors.push('assertions.maxFootingDrift: must be non-negative.')
      if (a.requireWalkContinuity !== undefined && typeof a.requireWalkContinuity !== 'boolean')
        errors.push('assertions.requireWalkContinuity: must be boolean.')
      if (a.requireClearHeadroom !== undefined && typeof a.requireClearHeadroom !== 'boolean')
        errors.push('assertions.requireClearHeadroom: must be boolean.')
    }
  }

  if (!Array.isArray(graph.nodes) || !graph.nodes.length) {
    errors.push('nodes: must be a non-empty array.')
    return { valid: false, errors, order: [], dependencies: new Map() }
  }
  const edges = graph.edges ?? []
  if (!Array.isArray(edges)) {
    errors.push('edges: must be an array.')
    return { valid: false, errors, order: [], dependencies: new Map() }
  }

  const nodeMap = new Map()
  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i]
    const p = `nodes[${i}]`
    if (!isPlainObject(n)) {
      errors.push(`${p}: must be an object.`)
      continue
    }
    if (!isId(n.id)) {
      errors.push(`${p}.id: expected a valid identifier.`)
      continue
    }
    if (nodeMap.has(n.id)) {
      errors.push(`${p}.id: duplicate node id "${n.id}".`)
      continue
    }
    if (!NODE_TYPES.has(n.type)) {
      errors.push(`${p}.type: unsupported node type "${n.type}".`)
      continue
    }
    nodeMap.set(n.id, n)

    if (n.type === 'structure' || n.type === 'instanced') {
      if (typeof n.kind !== 'string' || !KIND_SET.has(n.kind)) {
        errors.push(`${p}.kind: unknown structure kind "${n.kind}".`)
      }
      if (n.detail !== undefined && !DETAILS.has(n.detail)) {
        errors.push(`${p}.detail: must be "low" or "full".`)
      }
      if (n.options !== undefined && !isPlainObject(n.options)) {
        errors.push(`${p}.options: must be a plain object.`)
      }
      if (n.points !== undefined) {
        if (!Array.isArray(n.points) || n.points.length < 2 || !n.points.every(isPoint)) {
          errors.push(`${p}.points: must be an array of at least two {x, z} points.`)
        }
      } else if (n.type === 'instanced') {
        errors.push(`${p}.points: required for instanced nodes.`)
      }
    }
    if (n.type === 'structure') {
      if (n.waterLevel !== undefined && n.waterLevel !== null && !Number.isFinite(n.waterLevel)) {
        errors.push(`${p}.waterLevel: must be a finite number or null.`)
      }
      if (n.rig !== undefined) {
        if (!isPlainObject(n.rig)) errors.push(`${p}.rig: must be an object.`)
        else {
          if (n.rig.channels !== undefined) {
            if (!isPlainObject(n.rig.channels) || !Object.values(n.rig.channels).every(Number.isFinite))
              errors.push(`${p}.rig.channels: values must be finite numbers.`)
          }
          for (const key of ['coverProgress', 'barrelFill', 'assemblyProgress']) {
            const v = n.rig[key]
            if (v !== undefined && (!Number.isFinite(v) || v < 0 || v > 1))
              errors.push(`${p}.rig.${key}: must be in [0, 1].`)
          }
        }
      }
    }
    if (n.type === 'instanced') {
      if (!Array.isArray(n.placements) || !n.placements.length) {
        errors.push(`${p}.placements: must be a non-empty array.`)
      } else {
        const seen = new Set()
        for (let j = 0; j < n.placements.length; j++) {
          const pl = n.placements[j]
          const pp = `${p}.placements[${j}]`
          if (!isPlainObject(pl) || !isId(pl.id)) {
            errors.push(`${pp}.id: expected a valid identifier.`)
            continue
          }
          if (seen.has(pl.id)) errors.push(`${pp}.id: duplicate placement id "${pl.id}".`)
          seen.add(pl.id)
          if (pl.matrix === undefined && pl.position === undefined) {
            errors.push(`${pp}: supply either position or matrix.`)
          }
          if (pl.position !== undefined && !isPosition(pl.position)) {
            errors.push(`${pp}.position: must be a finite XYZ position.`)
          }
          if (pl.yawDeg !== undefined && (!Number.isFinite(pl.yawDeg) || Math.abs(pl.yawDeg) > 360)) {
            errors.push(`${pp}.yawDeg: must be in [-360, 360].`)
          }
          if (pl.matrix !== undefined && !isMatrixArray(pl.matrix)) {
            errors.push(`${pp}.matrix: must be 16 finite numbers.`)
          }
        }
      }
    }
    if (n.type === 'wireRun') {
      if (!Array.isArray(n.anchors) || n.anchors.length < 2) {
        errors.push(`${p}.anchors: wireRun requires at least two anchors.`)
      } else {
        const seen = new Set()
        for (let j = 0; j < n.anchors.length; j++) {
          const a = n.anchors[j]
          const ap = `${p}.anchors[${j}]`
          if (!isPlainObject(a) || !isId(a.id)) {
            errors.push(`${ap}.id: expected a valid identifier.`)
            continue
          }
          if (seen.has(a.id)) errors.push(`${ap}.id: duplicate anchor id "${a.id}".`)
          seen.add(a.id)
          if (!WIRE_MOUNTS.has(a.mount)) {
            errors.push(`${ap}.mount: must be pole, roof, wall or socket.`)
          }
          if (a.position !== undefined && !isPosition(a.position)) {
            errors.push(`${ap}.position: must be a finite XYZ position.`)
          }
          if (a.normal !== undefined && !isPosition(a.normal)) {
            errors.push(`${ap}.normal: must be a finite XYZ vector.`)
          }
          if (a.across !== undefined && !isPosition(a.across)) {
            errors.push(`${ap}.across: must be a finite XYZ vector.`)
          }
          if (a.height !== undefined && (!Number.isFinite(a.height) || a.height <= 0)) {
            errors.push(`${ap}.height: must be positive.`)
          }
        }
      }
    }
  }

  // Validate wireRun inline refs and build dependency adjacency
  const deps = new Map() // nodeId -> Set<upstreamId>
  const adj = new Map() // upstreamId -> Set<downstreamId>
  for (const id of nodeMap.keys()) {
    deps.set(id, new Set())
    adj.set(id, new Set())
  }
  const addDep = (from, to) => {
    if (!deps.has(to) || !adj.has(from)) return
    deps.get(to).add(from)
    adj.get(from).add(to)
  }

  for (const [id, n] of nodeMap) {
    if (n.type !== 'wireRun' || !Array.isArray(n.anchors)) continue
    for (let j = 0; j < n.anchors.length; j++) {
      const a = n.anchors[j]
      if (a?.ref !== undefined) {
        validatePortRef(a.ref, `nodes(${id}).anchors[${j}].ref`, nodeMap, errors)
        if (isId(a.ref?.node) && nodeMap.has(a.ref.node)) addDep(a.ref.node, id)
      }
    }
  }

  const geometryEdgeByTarget = new Map()
  const wireAnchorBindings = new Map() // `${target}:${anchorId}` -> edge index
  const globalTerrainCutProviders = new Set()

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]
    const ep = `edges[${i}]`
    if (!isPlainObject(e)) {
      errors.push(`${ep}: must be an object.`)
      continue
    }
    if (!EDGE_TYPES.has(e.type)) {
      errors.push(`${ep}.type: unsupported edge type "${e.type}".`)
      continue
    }
    if (e.id !== undefined && !isId(e.id)) {
      errors.push(`${ep}.id: must be a valid identifier.`)
    }

    if (e.type === 'terrainCut') {
      if (!isId(e.from) || !nodeMap.has(e.from)) {
        errors.push(`${ep}.from: unknown upstream node "${e.from}".`)
        continue
      }
      if (e.mode !== undefined && !TERRAIN_CUT_MODES.has(e.mode)) {
        errors.push(`${ep}.mode: unsupported terrainCut mode "${e.mode}".`)
      }
      if (e.targets !== undefined) {
        if (!Array.isArray(e.targets) || !e.targets.length) {
          errors.push(`${ep}.targets: must be a non-empty array of node ids.`)
        } else {
          for (const t of e.targets) {
            if (!isId(t) || !nodeMap.has(t)) errors.push(`${ep}.targets: unknown target node "${t}".`)
            else addDep(e.from, t)
          }
        }
      } else {
        globalTerrainCutProviders.add(e.from)
      }
      continue
    }

    if (!isId(e.target) || !nodeMap.has(e.target)) {
      errors.push(`${ep}.target: unknown target node "${e.target}".`)
      continue
    }
    const targetNode = nodeMap.get(e.target)

    if (e.type === 'wireAnchor') {
      if (targetNode.type !== 'wireRun') {
        errors.push(`${ep}.target: wireAnchor must target a wireRun node.`)
      } else if (!targetNode.anchors?.some(a => a.id === e.anchorId)) {
        errors.push(`${ep}.anchorId: unknown anchor "${e.anchorId}" on wireRun "${e.target}".`)
      } else {
        const key = `${e.target}:${e.anchorId}`
        if (wireAnchorBindings.has(key)) {
          errors.push(`${ep}: duplicate wireAnchor binding for "${key}".`)
        }
        wireAnchorBindings.set(key, i)
      }
      validatePortRef(e.to, `${ep}.to`, nodeMap, errors)
      if (isId(e.to?.node) && nodeMap.has(e.to.node)) addDep(e.to.node, e.target)
      continue
    }

    if (targetNode.type !== 'structure') {
      errors.push(`${ep}.target: "${e.type}" edge must target a structure node.`)
      continue
    }

    if (GEOMETRY_EDGE_TYPES.has(e.type)) {
      if (geometryEdgeByTarget.has(e.target)) {
        errors.push(`${ep}: target "${e.target}" already has a geometry-deriving edge.`)
      } else {
        geometryEdgeByTarget.set(e.target, e)
      }
    }

    if (e.type === 'span') {
      validatePortRef(e.start, `${ep}.start`, nodeMap, errors)
      validatePortRef(e.end, `${ep}.end`, nodeMap, errors)
      if (isId(e.start?.node) && nodeMap.has(e.start.node)) addDep(e.start.node, e.target)
      if (isId(e.end?.node) && nodeMap.has(e.end.node)) addDep(e.end.node, e.target)
    } else if (e.type === 'approach') {
      validatePortRef(e.to, `${ep}.to`, nodeMap, errors)
      if (!Number.isFinite(e.run) || e.run < 0.5 || e.run > 100) {
        errors.push(`${ep}.run: must be a finite number in [0.5, 100].`)
      }
      if (e.matchWidth !== undefined && typeof e.matchWidth !== 'boolean') {
        errors.push(`${ep}.matchWidth: must be boolean.`)
      }
      if (e.widthInset !== undefined && (!Number.isFinite(e.widthInset) || e.widthInset < 0)) {
        errors.push(`${ep}.widthInset: must be non-negative.`)
      }
      if (isId(e.to?.node) && nodeMap.has(e.to.node)) addDep(e.to.node, e.target)
    } else if (e.type === 'extend') {
      validatePortRef(e.from, `${ep}.from`, nodeMap, errors)
      if (!Number.isFinite(e.length) || e.length < 0.5 || e.length > 100) {
        errors.push(`${ep}.length: must be a finite number in [0.5, 100].`)
      }
      if (e.yawOffsetDeg !== undefined && (!Number.isFinite(e.yawOffsetDeg) || Math.abs(e.yawOffsetDeg) > 180)) {
        errors.push(`${ep}.yawOffsetDeg: must be in [-180, 180].`)
      }
      if (e.elevationBinding !== undefined && !ELEVATION_BINDINGS.has(e.elevationBinding)) {
        errors.push(`${ep}.elevationBinding: unsupported binding "${e.elevationBinding}".`)
      }
      if (isId(e.from?.node) && nodeMap.has(e.from.node)) addDep(e.from.node, e.target)
    } else if (e.type === 'attachPoint') {
      validatePortRef(e.to, `${ep}.to`, nodeMap, errors)
      if (!Number.isInteger(e.pointIndex) || e.pointIndex < 0) {
        errors.push(`${ep}.pointIndex: must be a non-negative integer.`)
      }
      if (e.offset !== undefined) {
        if (!isPlainObject(e.offset)) errors.push(`${ep}.offset: must be an object.`)
        else {
          if (e.offset.along !== undefined && !Number.isFinite(e.offset.along))
            errors.push(`${ep}.offset.along: must be finite.`)
          if (e.offset.across !== undefined && !Number.isFinite(e.offset.across))
            errors.push(`${ep}.offset.across: must be finite.`)
        }
      }
      if (e.copyElevation !== undefined && !COPY_ELEVATIONS.has(e.copyElevation)) {
        errors.push(`${ep}.copyElevation: unsupported copyElevation "${e.copyElevation}".`)
      }
      if (isId(e.to?.node) && nodeMap.has(e.to.node)) addDep(e.to.node, e.target)
    } else if (e.type === 'deckOverlay') {
      if (!isId(e.from) || !nodeMap.has(e.from)) {
        errors.push(`${ep}.from: unknown upstream node "${e.from}".`)
      } else {
        addDep(e.from, e.target)
      }
    } else if (e.type === 'drainAlong') {
      if (!isId(e.from) || !nodeMap.has(e.from)) {
        errors.push(`${ep}.from: unknown upstream node "${e.from}".`)
      } else {
        addDep(e.from, e.target)
      }
      if (e.side !== 'left' && e.side !== 'right') {
        errors.push(`${ep}.side: must be "left" or "right".`)
      }
    }
  }

  // Ensure every structure node has points or a geometry-deriving edge,
  // and every wireRun anchor has position, inline ref, or wireAnchor edge.
  for (const [id, n] of nodeMap) {
    if (n.type === 'structure' && n.points === undefined && !geometryEdgeByTarget.has(id)) {
      errors.push(`nodes(${id}): supply points or an inbound span/approach/extend/deckOverlay/drainAlong edge.`)
    }
    if (n.type === 'wireRun' && Array.isArray(n.anchors)) {
      for (const a of n.anchors) {
        if (!a?.id) continue
        const bound = wireAnchorBindings.has(`${id}:${a.id}`)
        const hasPos = a.position !== undefined
        const hasRef = a.ref !== undefined
        const count = (hasPos ? 1 : 0) + (hasRef ? 1 : 0) + (bound ? 1 : 0)
        if (count === 0) {
          errors.push(`nodes(${id}).anchors(${a.id}): supply position, ref, or a wireAnchor edge.`)
        } else if (count > 1) {
          errors.push(`nodes(${id}).anchors(${a.id}): anchor cannot combine multiple position/ref/wireAnchor sources.`)
        }
      }
    }
  }

  // Kahn's topological sort with deterministic tie-breaking.
  // Global terrainCut providers are prioritized first among in-degree 0 nodes so
  // unconstrained downstream nodes naturally inherit their terrain cuts.
  const inDegree = new Map()
  const adjLists = new Map()
  for (const id of nodeMap.keys()) {
    inDegree.set(id, deps.get(id).size)
    adjLists.set(id, [...adj.get(id)].sort())
  }

  const cmpReady = (a, b) => {
    const ga = globalTerrainCutProviders.has(a) ? 0 : 1
    const gb = globalTerrainCutProviders.has(b) ? 0 : 1
    return ga - gb || (a < b ? -1 : a > b ? 1 : 0)
  }

  const ready = [...nodeMap.keys()].filter(id => inDegree.get(id) === 0).sort(cmpReady)
  const order = []
  while (ready.length) {
    const u = ready.shift()
    order.push(u)
    for (const v of adjLists.get(u)) {
      const next = inDegree.get(v) - 1
      inDegree.set(v, next)
      if (next === 0) {
        ready.push(v)
        ready.sort(cmpReady)
      }
    }
  }

  if (order.length < nodeMap.size) {
    const remaining = [...nodeMap.keys()].filter(id => inDegree.get(id) > 0)
    const cycle = findCyclePath(remaining, adjLists)
    errors.push(
      cycle
        ? `Cycle detected in site graph: ${cycle.join(' -> ')}.`
        : `Cycle detected in site graph involving: ${remaining.join(', ')}.`
    )
  }

  return {
    valid: errors.length === 0,
    errors,
    order,
    dependencies: deps
  }
}

function buildFrameMatrix(frame) {
  const m = new Matrix4()
  if (!frame) return m
  if (frame.matrix) {
    m.fromArray(frame.matrix)
    return m
  }
  const pos = frame.origin
    ? new Vector3(frame.origin.x, frame.origin.y, frame.origin.z)
    : new Vector3(0, 0, 0)
  const quat = new Quaternion().setFromAxisAngle(
    new Vector3(0, 1, 0),
    ((frame.yawDeg ?? 0) * Math.PI) / 180
  )
  return m.compose(pos, quat, new Vector3(1, 1, 1))
}

function buildPlacementMatrix(pl) {
  const m = new Matrix4()
  if (pl.matrix) {
    m.fromArray(pl.matrix)
    return m
  }
  const pos = new Vector3(pl.position.x, pl.position.y, pl.position.z)
  const quat = new Quaternion().setFromAxisAngle(
    new Vector3(0, 1, 0),
    ((pl.yawDeg ?? 0) * Math.PI) / 180
  )
  return m.compose(pos, quat, new Vector3(1, 1, 1))
}

function normalizeHorizontal(v) {
  const len = Math.hypot(v.x, v.z)
  if (len < 1e-8) return { x: 1, y: 0, z: 0 }
  return { x: v.x / len, y: 0, z: v.z / len }
}

function rotateHorizontal(dir, yawDeg) {
  const rad = (yawDeg * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return normalizeHorizontal({
    x: dir.x * c - dir.z * s,
    z: dir.x * s + dir.z * c
  })
}

function extractCentreline(source) {
  if (!source) return null
  if (source.road?.sections?.length) return source.road.sections.map(s => s.center)
  if (source.stonePath?.sections?.length) return source.stonePath.sections.map(s => s.center)
  if (source.drain?.sections?.length) return source.drain.sections.map(s => s.invert)
  if (source.arch?.deckLine?.length) return source.arch.deckLine
  if (source.timberBridge?.deckLine?.length) return source.timberBridge.deckLine
  if (source.culvert?.deckLine?.length) return source.culvert.deckLine
  if (source.connectors?.length >= 2) return source.connectors.map(c => c.position)
  return null
}

function getSourceData(compiledNode, instanceId) {
  if (compiledNode.type === 'instanced') {
    const inst = compiledNode.instances.get(instanceId)
    if (!inst) throw new RangeError(`Unknown instance "${instanceId}" on node "${compiledNode.id}".`)
    return inst
  }
  return compiledNode.siteData ?? compiledNode.model.plan
}

function resolvePort(ref, compiledMap, snapIndex) {
  const upstream = compiledMap.get(ref.node)
  if (!upstream) throw new RangeError(`Upstream node "${ref.node}" has not been compiled yet.`)
  const source = getSourceData(upstream, ref.instanceId)
  const selector = ref.selector ?? 'connector'

  if (selector === 'connector') {
    const list = source?.connectors ?? []
    if (!list.length) {
      throw new RangeError(`Node "${ref.node}" has no connectors.`)
    }
    let conn
    if (ref.connectorId !== undefined) {
      conn = list.find(c => c.id === ref.connectorId)
      if (!conn) {
        throw new RangeError(
          `Connector "${ref.connectorId}" not found on node "${ref.node}" (available: ${list.map(c => c.id).join(', ')}).`
        )
      }
    } else if (ref.connectorIndex !== undefined) {
      const idx = ref.connectorIndex < 0 ? list.length + ref.connectorIndex : ref.connectorIndex
      conn = list[idx]
      if (!conn) {
        throw new RangeError(`Connector index ${ref.connectorIndex} out of bounds for node "${ref.node}" (${list.length} connectors).`)
      }
    } else {
      conn = list[0]
    }
    return {
      position: { ...conn.position },
      direction: { ...conn.direction },
      width: conn.width,
      connector: conn
    }
  }

  if (selector === 'endPlane') {
    const end = ref.end ?? 'end'
    const plane = source?.endPlanes?.[end]
    if (!plane) throw new RangeError(`Node "${ref.node}" has no "${end}" endPlane.`)
    return {
      position: { ...plane.axisPoint },
      direction: { ...plane.outwardTangent },
      width: (plane.leftFaceDistance ?? 0) + (plane.rightFaceDistance ?? 0),
      endPlane: plane
    }
  }

  if (selector === 'segment') {
    const line = extractCentreline(source)
    if (!line || ref.segment >= line.length - 1) {
      throw new RangeError(`Segment ${ref.segment} is not available on node "${ref.node}".`)
    }
    const a = line[ref.segment]
    const b = line[ref.segment + 1]
    const t = ref.t
    const position = {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t
    }
    const direction = normalizeHorizontal({ x: b.x - a.x, z: b.z - a.z })
    return { position, direction, width: source.connectors?.[0]?.width ?? 1 }
  }

  if (selector === 'wallAnchor') {
    const list = source?.wallAnchors ?? []
    const item = ref.anchorId !== undefined ? list.find(a => a.id === ref.anchorId) : list[0]
    if (!item) throw new RangeError(`Wall anchor "${ref.anchorId ?? 0}" not found on node "${ref.node}".`)
    return {
      position: { ...item.position },
      direction: { ...item.direction },
      normal: { ...item.direction },
      wallAnchor: item
    }
  }

  if (selector === 'fastener') {
    const list = source?.fasteners ?? []
    const item = ref.anchorId !== undefined ? list.find(f => f.id === ref.anchorId) : list[0]
    if (!item) throw new RangeError(`Fastener "${ref.anchorId ?? 0}" not found on node "${ref.node}".`)
    return {
      position: { ...item.position },
      direction: { ...item.direction },
      normal: { ...item.direction },
      fastener: item
    }
  }

  if (selector === 'snapNearest') {
    const q = ref.query
    const hit = snapIndex.nearest(q.target, {
      radius: q.radius ?? 0.25,
      heightTolerance: q.heightTolerance ?? 0.15,
      types: q.types
    })
    if (!hit) {
      throw new RangeError(
        `No snap hit found near (${q.target.x}, ${q.target.z}) within radius ${q.radius ?? 0.25} m.`
      )
    }
    const dir = hit.connector?.direction
      ? { ...hit.connector.direction }
      : { x: 1, y: 0, z: 0 }
    return {
      position: { ...hit.position },
      direction: dir,
      width: hit.connector?.width ?? 1,
      connector: hit.connector,
      hit
    }
  }

  throw new RangeError(`Unsupported port selector "${selector}".`)
}

function createFootprintStamp(compiledNode, mode, baseHeightAt) {
  const bounds = compiledNode.bounds
  if (!bounds || bounds.isEmpty()) return baseHeightAt
  const minX = bounds.min.x
  const maxX = bounds.max.x
  const minZ = bounds.min.z
  const maxZ = bounds.max.z
  const plan = compiledNode.model?.plan
  const targetY =
    plan?.pool?.foundationY ??
    plan?.basin?.center?.y ??
    bounds.min.y
  return (x, z) => {
    const h = baseHeightAt(x, z)
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
      return mode === 'excavate' ? Math.min(h, targetY) : targetY
    }
    return h
  }
}

function applyTerrainCut(compiledNode, mode, heightAt) {
  if (mode === 'drainCut') {
    const source = compiledNode.siteData ?? compiledNode.model.plan
    return createDrainCut(source, heightAt)
  }
  return createFootprintStamp(compiledNode, mode, heightAt)
}

function attachRig(node, model) {
  const cfg = node.rig
  if (!cfg) return null
  if (cfg.assemblyProgress !== undefined) {
    return {
      type: 'assembly',
      rig: createAssemblyRig(model, { progress: cfg.assemblyProgress })
    }
  }
  if (cfg.coverProgress !== undefined) {
    const rig = createCoverRig(model)
    rig.setProgress(cfg.coverProgress)
    return { type: 'cover', rig }
  }
  if (cfg.barrelFill !== undefined) {
    const rig = createRainBarrelRig(model)
    rig.setFill(cfg.barrelFill)
    return { type: 'rainBarrel', rig }
  }
  if (cfg.channels && Object.keys(cfg.channels).length) {
    if (MOTION_RIG_KINDS.has(node.kind)) {
      const rig = createMotionRig(model)
      rig.set(cfg.channels)
      return { type: 'motion', rig }
    }
    if (GATE_RIG_KINDS.has(node.kind)) {
      const rig = createGateRig(model)
      const first = cfg.channels.leaf0 ?? cfg.channels.first ?? 0
      const second = cfg.channels.leaf1 ?? cfg.channels.second
      rig.setAngles(first, second)
      return { type: 'gate', rig }
    }
    throw new TypeError(`Node "${node.id}" (kind "${node.kind}") does not support rig.channels.`)
  }
  return null
}

function attachWaterOverlay(node, plan) {
  if (!node.flags?.waterOverlay) return null
  if (node.kind === 'basin' && plan.basin) return createBasinWater(plan)
  if (node.kind === 'stonePath' && plan.stonePath?.profile === 'rill') return createRillWater(plan)
  return null
}

function resolveStructureRecipe(node, inboundEdges, compiledMap, snapIndex, effectiveWaterAt, defaultDetail) {
  let points = node.points ? node.points.map(p => ({ x: p.x, z: p.z })) : null
  let options = { ...(node.options ?? {}) }
  if (node.detail !== undefined) options.detail = node.detail
  else if (options.detail === undefined && defaultDetail !== undefined) options.detail = defaultDetail

  let waterBoundByEdge = false
  const seamEdges = []

  // First pass: primary geometry-deriving edge
  for (const edge of inboundEdges) {
    if (edge.type === 'span') {
      const start = resolvePort(edge.start, compiledMap, snapIndex)
      const end = resolvePort(edge.end, compiledMap, snapIndex)
      if (!start.connector || !end.connector) {
        throw new TypeError(`span edge targeting "${node.id}" requires connector ports.`)
      }
      const recipe = spanBetween(node.kind, start.connector, end.connector, options)
      points = recipe.points
      options = recipe.options
      seamEdges.push({ edge, ports: [start, end] })
    } else if (edge.type === 'approach') {
      const slot = resolvePort(edge.to, compiledMap, snapIndex)
      if (!slot.connector) {
        throw new TypeError(`approach edge targeting "${node.id}" requires a connector port.`)
      }
      if (BUILTIN_APPROACH_KINDS.has(node.kind)) {
        const approachOpts = { ...options }
        if (edge.matchWidth !== false && approachOpts.width === undefined && edge.widthInset) {
          approachOpts.width = Math.max(0.2, slot.connector.width - edge.widthInset)
        }
        const recipe = approachTo(node.kind, slot.connector, edge.run, approachOpts)
        points = recipe.points
        options = recipe.options
      } else {
        const dir = normalizeHorizontal(slot.direction)
        const b = { x: slot.position.x, z: slot.position.z }
        const a = { x: b.x + dir.x * edge.run, z: b.z + dir.z * edge.run }
        points = [a, b]
        options = { ...options, endY: slot.position.y }
        if (edge.matchWidth !== false && options.width === undefined && Number.isFinite(slot.width)) {
          options.width = Math.max(0.2, slot.width - (edge.widthInset ?? 0))
        }
      }
      seamEdges.push({ edge, ports: [slot] })
    } else if (edge.type === 'extend') {
      const port = resolvePort(edge.from, compiledMap, snapIndex)
      const dir = rotateHorizontal(port.direction, edge.yawOffsetDeg ?? 0)
      const start = { x: port.position.x, z: port.position.z }
      const end = { x: start.x + dir.x * edge.length, z: start.z + dir.z * edge.length }
      points = [start, end]
      const binding = edge.elevationBinding ?? 'none'
      if (binding === 'startY') options.startY = port.position.y
      else if (binding === 'endY') options.endY = port.position.y
      else if (binding === 'levelY') options.levelY = port.position.y
      else if (binding === 'freeboardFromWater') {
        waterBoundByEdge = true
        const wy = effectiveWaterAt ? effectiveWaterAt(start.x, start.z) : null
        if (wy !== null && Number.isFinite(wy)) {
          options.freeboard = Math.max(0, port.position.y - wy)
        }
      }
      seamEdges.push({ edge, ports: [port] })
    } else if (edge.type === 'deckOverlay') {
      const upstream = compiledMap.get(edge.from)
      const source = getSourceData(upstream)
      const overlayOpts = {}
      if (options.detail !== undefined) overlayOpts.detail = options.detail
      if (options.seed !== undefined) overlayOpts.seed = options.seed
      const recipe = roadOnBridge(source, overlayOpts)
      points = recipe.points
      options = recipe.options
    } else if (edge.type === 'drainAlong') {
      const upstream = compiledMap.get(edge.from)
      const source = getSourceData(upstream)
      const recipe = drainAlongRoad(source, edge.side, options)
      points = recipe.points
      options = recipe.options
    }
  }

  // Second pass: attachPoint vertex bindings
  for (const edge of inboundEdges) {
    if (edge.type !== 'attachPoint') continue
    if (!points || edge.pointIndex >= points.length) {
      throw new RangeError(
        `attachPoint edge pointIndex ${edge.pointIndex} out of bounds for node "${node.id}".`
      )
    }
    const port = resolvePort(edge.to, compiledMap, snapIndex)
    const dir = normalizeHorizontal(port.direction)
    const right = { x: -dir.z, z: dir.x }
    const along = edge.offset?.along ?? 0
    const across = edge.offset?.across ?? 0
    points[edge.pointIndex] = {
      x: port.position.x + dir.x * along + right.x * across,
      z: port.position.z + dir.z * along + right.z * across
    }
    const ce = edge.copyElevation ?? 'none'
    if (ce !== 'none') options[ce] = port.position.y
  }

  if (!points || points.length < 2) {
    throw new TypeError(`Node "${node.id}" resolved fewer than 2 plan points.`)
  }
  return { kind: node.kind, points, options, waterBoundByEdge, seamEdges }
}

function resolveWireAnchors(node, inboundEdges, compiledMap, snapIndex) {
  const edgeByAnchor = new Map()
  for (const edge of inboundEdges) {
    if (edge.type === 'wireAnchor') edgeByAnchor.set(edge.anchorId, edge)
  }
  return node.anchors.map(a => {
    const boundEdge = edgeByAnchor.get(a.id)
    const ref = boundEdge ? boundEdge.to : a.ref
    if (!ref) {
      return {
        id: a.id,
        mount: a.mount,
        position: { ...a.position },
        ...(a.normal ? { normal: { ...a.normal } } : {}),
        ...(a.across ? { across: { ...a.across } } : {}),
        ...(a.height !== undefined ? { height: a.height } : {})
      }
    }
    const port = resolvePort(ref, compiledMap, snapIndex)
    const normal = a.normal ? { ...a.normal } : { ...(port.normal ?? port.direction) }
    const out = {
      id: a.id,
      mount: a.mount,
      position: { ...port.position },
      ...(a.across ? { across: { ...a.across } } : {}),
      ...(a.height !== undefined ? { height: a.height } : {})
    }
    if (a.mount !== 'pole') out.normal = normal
    return out
  })
}

function disposeCompiledEntry(entry) {
  if (!entry) return
  try {
    entry.rig?.rig?.dispose?.()
  } finally {
    entry.batch?.dispose?.()
    entry.prototype?.dispose?.()
    entry.model?.dispose?.()
    entry.group?.removeFromParent?.()
  }
}

function buildEffectiveWaterFn(nodeWaterLevel, envWaterLevel, baseWaterFn) {
  if (nodeWaterLevel !== undefined) {
    return nodeWaterLevel === null ? undefined : () => nodeWaterLevel
  }
  if (envWaterLevel !== undefined) {
    return envWaterLevel === null ? undefined : () => envWaterLevel
  }
  return baseWaterFn
}

function waterSignatureFor(nodeWaterLevel, envWaterLevel, baseWaterFn) {
  if (nodeWaterLevel !== undefined) return `node:${nodeWaterLevel}`
  if (envWaterLevel !== undefined) return `env:${envWaterLevel}`
  return baseWaterFn ? 'host:fn' : 'none'
}

function hasRegisterableSnap(source) {
  if (!source) return false
  if (source.connectors?.length) return true
  if (source.endPlanes && Object.values(source.endPlanes).some(Boolean)) return true
  if (extractCentreline(source)?.length >= 2) return true
  return false
}

function registerNodeIntoWalkAndSnap(entry, walk, snap) {
  const walkable = entry.flags.walkable !== false
  const snappable = entry.flags.snappable !== false
  if (entry.type === 'instanced') {
    for (const [instId, siteData] of entry.instances) {
      const key = `${entry.id}:${instId}`
      if (walkable && siteData.surfaces?.length) {
        try {
          walk.replace(key, siteData)
        } catch {
          walk.add(key, siteData)
        }
      }
      if (snappable && hasRegisterableSnap(siteData)) {
        snap.remove(key)
        snap.add(key, siteData)
      }
    }
    return
  }
  const source = entry.siteData ?? entry.model?.plan
  if (!source) return
  if (walkable && source.surfaces?.length) {
    try {
      walk.replace(entry.id, source)
    } catch {
      walk.add(entry.id, source)
    }
  } else {
    walk.remove(entry.id)
  }
  if (snappable && hasRegisterableSnap(source)) {
    snap.remove(entry.id)
    snap.add(entry.id, source)
  } else {
    snap.remove(entry.id)
  }
}

function unregisterNodeFromWalkAndSnap(entry, walk, snap) {
  if (!entry) return
  if (entry.type === 'instanced') {
    for (const instId of entry.instances.keys()) {
      const key = `${entry.id}:${instId}`
      walk.remove(key)
      snap.remove(key)
    }
    return
  }
  walk.remove(entry.id)
  snap.remove(entry.id)
}

/**
 * Compile a declarative SiteGraph into a live Three.js Group, WalkSurface,
 * SnapIndex, optional Wetness/Finishes, and incremental transactional patcher.
 */
export function compileSite(initialGraph, compilerOptions = {}) {
  const baseSite = readSite(compilerOptions.terrain)
  const walkOptions = {
    ...(initialGraph?.assertions?.walk ?? {}),
    ...(compilerOptions.walk ?? {})
  }
  const snapOptions = compilerOptions.snap ?? {}

  let currentGraph = null
  let currentOrder = []
  let currentDeps = new Map()
  let compiledNodes = new Map()
  let finishesInstance = null
  let ownsFinishes = false
  let finishesKey = null
  let wetnessInstance = null
  let activeWalkWaterAt = baseSite.water ?? null
  let disposed = false

  const rootGroup = new Group()
  rootGroup.name = initialGraph?.id ? `site:${initialGraph.id}` : 'site'
  const walk = createWalkSurface(
    {
      heightAt: baseSite.soil,
      waterAt: (x, z) => (activeWalkWaterAt ? activeWalkWaterAt(x, z) : null),
      meshes: baseSite.meshes,
      ceiling: baseSite.ceiling
    },
    walkOptions
  )
  const snap = createSnapIndex(snapOptions)

  let lastDiagnostics = {
    order: [],
    compiled: [],
    reused: [],
    removed: [],
    stats: { nodes: 0, triangles: 0, batches: 0, members: 0 }
  }

  function ensureFinishes(graph) {
    if (compilerOptions.finishes && typeof compilerOptions.finishes.apply === 'function') {
      finishesInstance = compilerOptions.finishes
      ownsFinishes = false
      return finishesInstance
    }
    const cfg = graph.finishes ?? (isPlainObject(compilerOptions.finishes) ? compilerOptions.finishes : null)
    const nextKey = cfg ? canonicalStringify({ size: cfg.size ?? 256, seed: cfg.seed ?? 0 }) : null
    if (nextKey === finishesKey) return finishesInstance
    if (ownsFinishes && finishesInstance) finishesInstance.dispose()
    finishesInstance = cfg ? createFinishes({ size: cfg.size, seed: cfg.seed }) : null
    ownsFinishes = Boolean(finishesInstance)
    finishesKey = nextKey
    return finishesInstance
  }

  function getFinishApplyOptions(graph) {
    const cfg = graph.finishes ?? (isPlainObject(compilerOptions.finishes) ? compilerOptions.finishes : null)
    if (!cfg) return null
    const opts = {}
    if (cfg.wood !== undefined) opts.wood = cfg.wood
    if (cfg.stone !== undefined) opts.stone = cfg.stone
    if (cfg.relief !== undefined) opts.relief = cfg.relief
    return opts
  }

  function runVerification(graph, entriesMap, walkSurface, refinedMeshes) {
    const cfg = graph.assertions ?? {}
    const minReserve = cfg.minFootingReserve ?? 0.01
    const maxDrift = cfg.maxFootingDrift ?? 0.05
    const stepHeight = walkOptions.stepHeight ?? 0.42

    const testMeshes = refinedMeshes
      ? refinedMeshes.map(m => (typeof m?.heightAt === 'function' ? m : createTerrainMesh(m)))
      : baseSite.meshes

    const ceiling = graph.environment?.ceiling ?? baseSite.ceiling
    const groundAt = (x, z) => {
      let y = baseSite.soil(x, z)
      for (const m of testMeshes) {
        const rock = m.heightAt(x, z, ceiling)
        if (rock !== null) y = Math.max(y, rock)
      }
      return y
    }

    let drift = 0
    let reserve = Infinity
    const footingFailures = []
    const headroomFailures = []
    let blocked = false

    for (const entry of entriesMap.values()) {
      const plans =
        entry.type === 'instanced'
          ? [...entry.instances.values()]
          : [entry.siteData ?? entry.model?.plan].filter(Boolean)

      for (const plan of plans) {
        for (const footing of plan.footings ?? []) {
          const { x, y, z } = footing.position
          const gy = groundAt(x, z)
          const d = Math.abs(gy - y)
          const r = gy - y + footing.embed
          drift = Math.max(drift, d)
          reserve = Math.min(reserve, r)
          if (d > maxDrift || r < minReserve) {
            footingFailures.push({ nodeId: entry.id, footingId: footing.id ?? null, drift: d, reserve: r })
          }
        }
        const headroom = plan.clearance?.headroom ?? 1.9
        for (const s of plan.surfaces ?? []) {
          if (testMeshes.some(m => m.intersects(s.points, { below: s.below, above: headroom }))) {
            blocked = true
            headroomFailures.push({ nodeId: entry.id, surfaceId: s.id ?? null })
          }
        }
      }
    }

    const walkFailures = []
    for (const edge of graph.edges ?? []) {
      if (!['span', 'approach', 'extend'].includes(edge.type)) continue
      const targetEntry = entriesMap.get(edge.target)
      if (!targetEntry || targetEntry.flags.walkable === false) continue
      const targetPlan = targetEntry.siteData ?? targetEntry.model?.plan
      if (!targetPlan?.surfaces?.length) continue

      const seamPorts = targetEntry.seamEdges?.flatMap(s => s.ports) ?? []
      for (const port of seamPorts) {
        const dir = normalizeHorizontal(port.direction)
        const s0 = walkSurface.sample(port.position.x, port.position.z, port.position.y)
        const sOut = walkSurface.sample(
          port.position.x + dir.x * 0.15,
          port.position.z + dir.z * 0.15,
          port.position.y
        )
        const sIn = walkSurface.sample(
          port.position.x - dir.x * 0.15,
          port.position.z - dir.z * 0.15,
          port.position.y
        )
        if (s0.blocked || sOut.blocked || sIn.blocked) {
          walkFailures.push({ nodeId: targetEntry.id, edgeType: edge.type, reason: 'blocked' })
        } else if (
          Math.abs(sOut.floorY - s0.floorY) > stepHeight + 1e-6 ||
          Math.abs(sIn.floorY - s0.floorY) > stepHeight + 1e-6
        ) {
          walkFailures.push({
            nodeId: targetEntry.id,
            edgeType: edge.type,
            reason: 'step-delta',
            delta: Math.max(Math.abs(sOut.floorY - s0.floorY), Math.abs(sIn.floorY - s0.floorY))
          })
        }
      }
    }

    const footingsOk = footingFailures.length === 0
    const headroomOk = !blocked
    const walkOk = walkFailures.length === 0
    const accepted =
      footingsOk &&
      (cfg.requireClearHeadroom === false || headroomOk) &&
      (!cfg.requireWalkContinuity || walkOk)

    return {
      accepted,
      footings: {
        ok: footingsOk,
        maxDrift: drift,
        minReserve: reserve === Infinity ? null : reserve,
        failures: footingFailures
      },
      headroom: { ok: headroomOk, blocked, failures: headroomFailures },
      walkContinuity: { ok: walkOk, failures: walkFailures }
    }
  }

  function applyGraph(nextGraph, { forceAll = false } = {}) {
    if (disposed) throw new Error('This compiled site has been disposed.')

    const validation = validateSiteGraph(nextGraph)
    if (!validation.valid) {
      throw new RangeError('Invalid site graph:\n- ' + validation.errors.join('\n- '))
    }

    const snapshot = structuredClone(nextGraph)
    const nodeById = new Map(snapshot.nodes.map(n => [n.id, n]))
    const inboundByTarget = new Map()
    const terrainCutEdges = []
    for (const id of nodeById.keys()) inboundByTarget.set(id, [])
    for (const edge of snapshot.edges ?? []) {
      if (edge.type === 'terrainCut') terrainCutEdges.push(edge)
      else inboundByTarget.get(edge.target).push(edge)
    }

    // Build reverse adjacency to propagate dirtiness downstream
    const dependents = new Map()
    for (const id of nodeById.keys()) dependents.set(id, new Set())
    for (const [id, depSet] of validation.dependencies) {
      for (const up of depSet) dependents.get(up).add(id)
    }
    const orderIndex = new Map(validation.order.map((id, idx) => [id, idx]))

    const prevEnv = currentGraph?.environment ?? {}
    const nextEnv = snapshot.environment ?? {}
    const globalCeilingChanged = prevEnv.ceiling !== nextEnv.ceiling
    const globalWaterChanged = prevEnv.waterLevel !== nextEnv.waterLevel
    const finishesChanged =
      canonicalStringify(currentGraph?.finishes ?? null) !==
      canonicalStringify(snapshot.finishes ?? null)
    const defaultDetail = nextEnv.defaultDetail ?? 'full'

    // Identify initially dirty nodes
    const dirty = new Set()
    for (const id of validation.order) {
      const prev = compiledNodes.get(id)
      const node = nodeById.get(id)
      if (forceAll || !prev || globalCeilingChanged || finishesChanged) {
        dirty.add(id)
        continue
      }
      const prevNodeDef = prev.nodeSignature
      const nextNodeDef = canonicalStringify({
        node,
        inboundEdges: inboundByTarget.get(id),
        defaultDetail
      })
      if (prevNodeDef !== nextNodeDef) {
        dirty.add(id)
        continue
      }
      if (globalWaterChanged && node.waterLevel === undefined && prev.waterDependent) {
        dirty.add(id)
      }
    }

    // Transitive dirty propagation across edges + scoped terrainCuts
    const queue = [...dirty]
    while (queue.length) {
      const u = queue.shift()
      for (const v of dependents.get(u) ?? []) {
        if (!dirty.has(v)) {
          dirty.add(v)
          queue.push(v)
        }
      }
      for (const cut of terrainCutEdges) {
        if (cut.from !== u) continue
        const targets = cut.targets ?? validation.order.slice(orderIndex.get(u) + 1)
        for (const v of targets) {
          if (!dirty.has(v)) {
            dirty.add(v)
            queue.push(v)
          }
        }
      }
    }

    // Staged compilation — all newly built entries live here until commit
    const workingMap = new Map()
    const staged = new Map()
    const stagedSnap = createSnapIndex(snapOptions)
    const compiledList = []
    const reusedList = []

    const finishes = ensureFinishes(snapshot)
    const finishApplyOpts = getFinishApplyOptions(snapshot)

    try {
      for (const id of validation.order) {
        const node = nodeById.get(id)
        const prev = compiledNodes.get(id)

        // Reuse unchanged clean node
        if (!dirty.has(id) && prev) {
          workingMap.set(id, prev)
          registerNodeIntoWalkAndSnap(prev, { add() {}, replace() {}, remove() {} }, stagedSnap)
          reusedList.push(id)
          continue
        }

        // Compose effective heightAt including applicable upstream terrainCuts
        let heightAt = baseSite.soil
        const idx = orderIndex.get(id)
        const activeCuts = []
        for (const cut of terrainCutEdges) {
          const fromIdx = orderIndex.get(cut.from)
          if (fromIdx === undefined || fromIdx >= idx) continue
          if (cut.targets && !cut.targets.includes(id)) continue
          const cutSource = workingMap.get(cut.from)
          if (cutSource) {
            heightAt = applyTerrainCut(cutSource, cut.mode ?? 'drainCut', heightAt)
            activeCuts.push(`${cut.from}:${cut.mode ?? 'drainCut'}:${cutSource.revision}`)
          }
        }

        const effectiveWaterAt = buildEffectiveWaterFn(
          node.waterLevel,
          nextEnv.waterLevel,
          baseSite.water
        )
        let sampledWater = false
        const trackedWaterAt = effectiveWaterAt
          ? (x, z) => {
              sampledWater = true
              return effectiveWaterAt(x, z)
            }
          : undefined

        const effectiveTerrain = {
          heightAt,
          ...(trackedWaterAt ? { waterAt: trackedWaterAt } : {}),
          meshes: baseSite.meshes,
          ...(nextEnv.ceiling !== undefined
            ? { ceiling: nextEnv.ceiling }
            : baseSite.ceiling !== undefined
              ? { ceiling: baseSite.ceiling }
              : {})
        }

        const inbound = inboundByTarget.get(id)
        const nodeSignature = canonicalStringify({ node, inboundEdges: inbound, defaultDetail })
        const flags = {
          walkable: true,
          snappable: true,
          wetness: true,
          visible: true,
          waterOverlay: false,
          ...(node.flags ?? {})
        }

        let entry
        if (node.type === 'structure') {
          const resolved = resolveStructureRecipe(
            node,
            inbound,
            workingMap,
            stagedSnap,
            effectiveWaterAt,
            defaultDetail
          )
          const inputHash = canonicalStringify({
            type: 'structure',
            kind: resolved.kind,
            points: resolved.points,
            options: resolved.options,
            water: waterSignatureFor(node.waterLevel, nextEnv.waterLevel, baseSite.water),
            ceiling: effectiveTerrain.ceiling ?? null,
            cuts: activeCuts,
            rig: node.rig ?? null,
            flags,
            finishes: snapshot.finishes ?? null
          })

          if (prev && prev.inputHash === inputHash) {
            workingMap.set(id, prev)
            registerNodeIntoWalkAndSnap(prev, { add() {}, replace() {}, remove() {} }, stagedSnap)
            reusedList.push(id)
            continue
          }

          const model = buildStructure(
            resolved.kind,
            resolved.points,
            resolved.options,
            effectiveTerrain
          )
          try {
            const rigInfo = attachRig(node, model)
            const displayGroup = rigInfo ? rigInfo.rig.group : model.group
            displayGroup.name = `node:${id}`
            displayGroup.visible = flags.visible !== false
            if (finishes) finishes.apply(displayGroup, finishApplyOpts ?? undefined)
            const siteData = rigInfo?.rig?.describe ? rigInfo.rig.describe() : null
            const water = attachWaterOverlay(node, model.plan)
            const waterDependent =
              sampledWater ||
              resolved.waterBoundByEdge ||
              resolved.options.freeboard !== undefined ||
              Boolean(model.plan.footings?.some(f => f.waterY !== undefined && f.waterY !== null))

            entry = {
              id,
              type: 'structure',
              kind: resolved.kind,
              recipe: { kind: resolved.kind, points: resolved.points, options: resolved.options },
              model,
              rig: rigInfo,
              water,
              group: displayGroup,
              siteData,
              bounds: model.bounds,
              stats: model.stats,
              flags,
              seamEdges: resolved.seamEdges,
              waterDependent,
              inputHash,
              nodeSignature,
              revision: (prev?.revision ?? 0) + 1
            }
          } catch (err) {
            model.dispose()
            throw err
          }
        } else if (node.type === 'instanced') {
          const detail = node.detail ?? defaultDetail
          const opts = { ...(node.options ?? {}), detail }
          const inputHash = canonicalStringify({
            type: 'instanced',
            kind: node.kind,
            points: node.points,
            options: opts,
            placements: node.placements,
            water: waterSignatureFor(undefined, nextEnv.waterLevel, baseSite.water),
            ceiling: effectiveTerrain.ceiling ?? null,
            cuts: activeCuts,
            flags,
            finishes: snapshot.finishes ?? null
          })

          if (prev && prev.inputHash === inputHash) {
            workingMap.set(id, prev)
            registerNodeIntoWalkAndSnap(prev, { add() {}, replace() {}, remove() {} }, stagedSnap)
            reusedList.push(id)
            continue
          }

          const prototype = prepareStructure(node.kind, node.points, opts, effectiveTerrain)
          try {
            const placements = node.placements.map(pl => ({
              id: pl.id,
              matrix: buildPlacementMatrix(pl)
            }))
            const batch = prototype.instantiate(placements, detail)
            batch.group.name = `node:${id}`
            batch.group.visible = flags.visible !== false
            if (finishes) finishes.apply(batch.group, finishApplyOpts ?? undefined)
            const instances = new Map()
            for (let i = 0; i < batch.ids.length; i++) {
              instances.set(batch.ids[i], batch.describe(i))
            }
            entry = {
              id,
              type: 'instanced',
              kind: node.kind,
              prototype,
              batch,
              instances,
              group: batch.group,
              bounds: batch.bounds,
              stats: {
                triangles: batch.stats.triangles,
                batches: batch.stats.batches,
                members: prototype.stats.members * batch.stats.instances,
                instances: batch.stats.instances
              },
              flags,
              seamEdges: [],
              waterDependent: sampledWater,
              inputHash,
              nodeSignature,
              revision: (prev?.revision ?? 0) + 1
            }
          } catch (err) {
            prototype.dispose()
            throw err
          }
        } else if (node.type === 'wireRun') {
          const anchors = resolveWireAnchors(node, inbound, workingMap, stagedSnap)
          const opts = { ...(node.options ?? {}) }
          if (opts.detail === undefined) opts.detail = defaultDetail
          const inputHash = canonicalStringify({
            type: 'wireRun',
            anchors,
            options: opts,
            flags
          })

          if (prev && prev.inputHash === inputHash) {
            workingMap.set(id, prev)
            reusedList.push(id)
            continue
          }

          const model = buildWireRun(anchors, opts)
          model.group.name = `node:${id}`
          model.group.visible = flags.visible !== false
          entry = {
            id,
            type: 'wireRun',
            kind: 'wireRun',
            anchors,
            model,
            group: model.group,
            bounds: model.bounds,
            stats: model.stats,
            flags,
            seamEdges: [],
            waterDependent: false,
            inputHash,
            nodeSignature,
            revision: (prev?.revision ?? 0) + 1
          }
        }

        staged.set(id, entry)
        workingMap.set(id, entry)
        registerNodeIntoWalkAndSnap(entry, { add() {}, replace() {}, remove() {} }, stagedSnap)
        compiledList.push(id)
      }

      // If assertions require validation before commit, run against a staged walk surface
      if (snapshot.assertions?.requireWalkContinuity || snapshot.assertions?.requireClearHeadroom) {
        const stagedWalk = createWalkSurface(
          {
            heightAt: baseSite.soil,
            waterAt: buildEffectiveWaterFn(undefined, nextEnv.waterLevel, baseSite.water),
            meshes: baseSite.meshes,
            ceiling: nextEnv.ceiling ?? baseSite.ceiling
          },
          walkOptions
        )
        for (const id of validation.order) {
          registerNodeIntoWalkAndSnap(workingMap.get(id), stagedWalk, { add() {}, remove() {} })
        }
        const report = runVerification(snapshot, workingMap, stagedWalk)
        if (!report.accepted) {
          const reasons = []
          if (!report.footings.ok) reasons.push(`${report.footings.failures.length} footing failure(s)`)
          if (!report.headroom.ok) reasons.push(`${report.headroom.failures.length} headroom failure(s)`)
          if (!report.walkContinuity.ok) reasons.push(`${report.walkContinuity.failures.length} walk continuity failure(s)`)
          throw new RangeError(`Site assertions failed: ${reasons.join(', ')}.`)
        }
      }
    } catch (err) {
      for (const entry of staged.values()) disposeCompiledEntry(entry)
      throw err
    }

    // Atomic commit phase (cannot fail)
    const frameMatrix = buildFrameMatrix(snapshot.frame)
    rootGroup.matrixAutoUpdate = false
    rootGroup.matrix.copy(frameMatrix)
    rootGroup.matrixWorldNeedsUpdate = true

    const removedList = []
    for (const [oldId, oldEntry] of compiledNodes) {
      if (!workingMap.has(oldId)) {
        unregisterNodeFromWalkAndSnap(oldEntry, walk, snap)
        disposeCompiledEntry(oldEntry)
        removedList.push(oldId)
      }
    }

    for (const id of validation.order) {
      const nextEntry = workingMap.get(id)
      const oldEntry = compiledNodes.get(id)
      if (staged.has(id)) {
        if (oldEntry) {
          oldEntry.group.removeFromParent()
          if (oldEntry.type === 'instanced') unregisterNodeFromWalkAndSnap(oldEntry, walk, snap)
        }
        rootGroup.add(nextEntry.group)
        registerNodeIntoWalkAndSnap(nextEntry, walk, snap)
        if (oldEntry) disposeCompiledEntry(oldEntry)
      }
    }

    currentGraph = snapshot
    currentOrder = validation.order
    currentDeps = validation.dependencies
    compiledNodes = workingMap

    // Update or create Wetness across live group
    const wetnessCfg = {
      enabled: true,
      ...(nextEnv.wetness ?? {}),
      ...(compilerOptions.wetness ?? {})
    }
    const overlayWaters = [...compiledNodes.values()].map(e => e.water?.waterAt).filter(Boolean)
    const siteWaterFn = buildEffectiveWaterFn(undefined, nextEnv.waterLevel, baseSite.water)
    const combinedWaterAt =
      siteWaterFn || overlayWaters.length
        ? (x, z) => {
            let y = siteWaterFn ? siteWaterFn(x, z) : null
            for (const fn of overlayWaters) {
              const wy = fn(x, z)
              if (wy !== null && (y === null || wy > y)) y = wy
            }
            return y
          }
        : null

    if (wetnessInstance) {
      wetnessInstance.dispose()
      wetnessInstance = null
    }
    activeWalkWaterAt = combinedWaterAt
    if (wetnessCfg.enabled !== false && combinedWaterAt) {
      wetnessInstance = createWetness(rootGroup, combinedWaterAt, {
        ...(snapshot.frame ? { localToWorld: frameMatrix } : {}),
        ...(wetnessCfg.band !== undefined ? { band: wetnessCfg.band } : {}),
        ...(wetnessCfg.strength !== undefined ? { strength: wetnessCfg.strength } : {})
      })
    }

    let triangles = 0
    let batches = 0
    let members = 0
    for (const entry of compiledNodes.values()) {
      triangles += entry.stats?.triangles ?? 0
      batches += entry.stats?.batches ?? 0
      members += entry.stats?.members ?? 0
    }

    lastDiagnostics = {
      order: [...currentOrder],
      compiled: compiledList,
      reused: reusedList,
      removed: removedList,
      stats: { nodes: compiledNodes.size, triangles, batches, members }
    }
  }

  applyGraph(initialGraph, { forceAll: true })

  const api = {
    get group() {
      return rootGroup
    },
    get walk() {
      return walk
    },
    get snap() {
      return snap
    },
    get wetness() {
      return wetnessInstance
    },
    get nodes() {
      return compiledNodes
    },
    get order() {
      return currentOrder
    },
    get graph() {
      return structuredClone(currentGraph)
    },
    get diagnostics() {
      return lastDiagnostics
    },
    patch(nextOrUpdater) {
      const next =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(structuredClone(currentGraph))
          : nextOrUpdater
      applyGraph(next)
      return api
    },
    setWaterLevel(waterLevel) {
      if (waterLevel !== null && !Number.isFinite(waterLevel)) {
        throw new TypeError('waterLevel must be a finite number or null.')
      }
      const next = structuredClone(currentGraph)
      next.environment = { ...(next.environment ?? {}), waterLevel }
      applyGraph(next)
      return api
    },
    verify(refinedMeshes) {
      if (disposed) throw new Error('This compiled site has been disposed.')
      return runVerification(currentGraph, compiledNodes, walk, refinedMeshes)
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (wetnessInstance) {
        wetnessInstance.dispose()
        wetnessInstance = null
      }
      for (const entry of compiledNodes.values()) {
        unregisterNodeFromWalkAndSnap(entry, walk, snap)
        disposeCompiledEntry(entry)
      }
      compiledNodes.clear()
      if (ownsFinishes && finishesInstance) {
        finishesInstance.dispose()
        finishesInstance = null
      }
      rootGroup.removeFromParent()
    }
  }

  return api
}
