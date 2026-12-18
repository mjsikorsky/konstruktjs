import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BoxGeometry } from 'three'
import { compileSite, validateSiteGraph } from '../src/index.js'

test('site-graph JSON Schema file is valid JSON with expected top-level contract', () => {
  const raw = readFileSync(new URL('../schemas/site-graph.v1.schema.json', import.meta.url), 'utf8')
  const schema = JSON.parse(raw)
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
  assert.equal(schema.properties.schemaVersion.const, '1.0.0')
  assert.equal(schema.$defs.node.oneOf.length, 3)
  assert.equal(schema.$defs.edge.oneOf.length, 8)
})

test('validateSiteGraph catches schema errors, missing geometry, and reports exact cycle path', () => {
  const badVersion = validateSiteGraph({ schemaVersion: '0.0.1', nodes: [] })
  assert.equal(badVersion.valid, false)
  assert.ok(badVersion.errors.some(e => e.includes('schemaVersion')))
  assert.ok(badVersion.errors.some(e => e.includes('nodes')))

  const missingPoints = validateSiteGraph({
    schemaVersion: '1.0.0',
    nodes: [{ id: 'orphan', type: 'structure', kind: 'stoneStairs' }]
  })
  assert.equal(missingPoints.valid, false)
  assert.ok(missingPoints.errors.some(e => e.includes('orphan')))

  const cyclic = validateSiteGraph({
    schemaVersion: '1.0.0',
    nodes: [
      { id: 'a', type: 'structure', kind: 'boardwalk' },
      { id: 'b', type: 'structure', kind: 'boardwalk' }
    ],
    edges: [
      { type: 'extend', target: 'b', from: { node: 'a', connectorIndex: -1 }, length: 3 },
      { type: 'extend', target: 'a', from: { node: 'b', connectorIndex: -1 }, length: 3 }
    ]
  })
  assert.equal(cyclic.valid, false)
  assert.ok(cyclic.errors.some(e => e.includes('Cycle detected') && e.includes('a -> b -> a')))
})

test('compiles gorge-crossing graph, verifies walk/footings, and incrementally recompiles on water change', () => {
  const bed = (x, z) => {
    const channel = Math.exp(-((x / 5.5) ** 2))
    return 1.25 - 2.35 * channel + 0.02 * Math.sin(z * 0.2)
  }
  const graph = {
    schemaVersion: '1.0.0',
    id: 'gorge-crossing',
    environment: { waterLevel: 0, defaultDetail: 'low' },
    finishes: { size: 128, seed: 7, relief: 0.8 },
    assertions: {
      minFootingReserve: 0.01,
      maxFootingDrift: 0.05,
      requireWalkContinuity: true,
      requireClearHeadroom: true
    },
    nodes: [
      {
        id: 'bridge',
        type: 'structure',
        kind: 'suspensionBridge',
        points: [{ x: -7.35, z: -4.4 }, { x: 7.45, z: -4.4 }],
        options: { width: 1.55, deckRise: 0.78, towerHeight: 2.35, bay: 0.78, plankWidth: 0.21, gap: 0.021, sag: 0.72, seed: 42 }
      },
      { id: 'stairs-west', type: 'structure', kind: 'stoneStairs', options: { width: 1.47 } },
      { id: 'stairs-east', type: 'structure', kind: 'stoneStairs', options: { width: 1.47 } },
      {
        id: 'rail',
        type: 'structure',
        kind: 'terraceRail',
        points: [{ x: -11.75, z: -2.17 }, { x: -9.2, z: -1.85 }, { x: -7.65, z: -1.8 }, { x: -6.87, z: -2.55 }],
        options: { bay: 1.35, style: 'iron', height: 0.96 }
      },
      {
        id: 'pier',
        type: 'structure',
        kind: 'boardwalk',
        points: [
          { x: -11.35, z: 5.7 }, { x: -9.2, z: 5.72 }, { x: -7, z: 5.24 },
          { x: -4.2, z: 3.26 }, { x: -2.76, z: 2.91 }, { x: -1.38, z: 2.91 }
        ],
        options: { width: 1.5, bay: 1.88, deckRise: 0.18, railing: 'both', railStyle: 'cross', railingHeight: 0.91, freeboard: 0.63, maxGrade: 0.13, seed: 28 }
      },
      {
        id: 'shelter',
        type: 'structure',
        kind: 'pavilion',
        options: { width: 2.84, height: 2.06, roof: 'verdigris', rise: 0.86, deckRise: 0.22, seed: 19 }
      }
    ],
    edges: [
      { type: 'approach', target: 'stairs-west', to: { node: 'bridge', connectorIndex: 0 }, run: 1.38, matchWidth: false },
      { type: 'approach', target: 'stairs-east', to: { node: 'bridge', connectorIndex: 1 }, run: 1.38, matchWidth: false },
      { type: 'extend', target: 'shelter', from: { node: 'pier', connectorIndex: -1 }, length: 3.26, elevationBinding: 'freeboardFromWater' }
    ]
  }

  const site = compileSite(graph, { terrain: { heightAt: bed } })
  try {
    assert.equal(site.nodes.size, 6)
    assert.ok(site.order.indexOf('bridge') < site.order.indexOf('stairs-west'))
    assert.ok(site.order.indexOf('pier') < site.order.indexOf('shelter'))
    assert.ok(site.wetness !== null)

    const report = site.verify()
    assert.equal(report.accepted, true)
    assert.equal(report.footings.ok, true)
    assert.equal(report.walkContinuity.ok, true)

    const pierY0 = site.nodes.get('pier').model.plan.connectors.at(-1).position.y
    const shelterRev0 = site.nodes.get('shelter').revision
    const railRev0 = site.nodes.get('rail').revision

    // Raise water level: pier + shelter recompile; dry rail is reused intact
    site.setWaterLevel(0.45)
    assert.ok(site.diagnostics.reused.includes('rail'))
    assert.equal(site.nodes.get('rail').revision, railRev0)
    assert.ok(site.diagnostics.compiled.includes('pier'))
    assert.ok(site.diagnostics.compiled.includes('shelter'))
    assert.ok(site.nodes.get('shelter').revision > shelterRev0)

    const pierY1 = site.nodes.get('pier').model.plan.connectors.at(-1).position.y
    assert.ok(pierY1 > pierY0 + 0.35, `Expected pier deck to rise with water (${pierY0} -> ${pierY1})`)
    assert.equal(site.walk.sample(0, 0).waterY, 0.45)
  } finally {
    site.dispose()
  }
})

test('transactional rollback preserves live site when patch fails', () => {
  const base = {
    schemaVersion: '1.0.0',
    nodes: [
      { id: 'deck', type: 'structure', kind: 'boardwalk', points: [{ x: 0, z: 0 }, { x: 4, z: 0 }], options: { width: 1.4, deckRise: 0.35, detail: 'low' } },
      { id: 'ramp', type: 'structure', kind: 'shoreRamp', options: { detail: 'low' } }
    ],
    edges: [
      { type: 'approach', target: 'ramp', to: { node: 'deck', connectorId: 'end' }, run: 3.5 }
    ]
  }

  const site = compileSite(base, { terrain: () => 0 })
  try {
    const deckGroupBefore = site.nodes.get('deck').group
    const rampRevBefore = site.nodes.get('ramp').revision

    assert.throws(() => {
      site.patch(g => {
        // Modify deck AND force ramp width beyond socket width (throws in approachTo)
        g.nodes[0].options.width = 1.6
        g.nodes[1].options.width = 5.0
        return g
      })
    }, RangeError)

    // Live site is completely untouched after rollback
    assert.equal(site.nodes.get('deck').group, deckGroupBefore)
    assert.equal(site.nodes.get('ramp').revision, rampRevBefore)
    assert.equal(site.group.children.length, 2)
    assert.equal(site.walk.sample(2, 0).source, 'structure')
  } finally {
    site.dispose()
  }
})

test('supports span, deckOverlay, drainAlong, terrainCut, and attachPoint edges', () => {
  const spanGraph = {
    schemaVersion: '1.0.0',
    environment: { defaultDetail: 'low' },
    nodes: [
      { id: 'west', type: 'structure', kind: 'boardwalk', points: [{ x: -8, z: 0 }, { x: -4, z: 0 }], options: { width: 2.2, deckRise: 0.4 } },
      { id: 'east', type: 'structure', kind: 'boardwalk', points: [{ x: 8, z: 0 }, { x: 4, z: 0 }], options: { width: 2.2, deckRise: 0.4 } },
      { id: 'crossing', type: 'structure', kind: 'archBridge', options: { width: 1.5, rise: 0.4 } },
      {
        id: 'spur',
        type: 'structure',
        kind: 'terraceRail',
        points: [{ x: 0, z: 0 }, { x: -8, z: 3 }],
        options: { style: 'iron' }
      }
    ],
    edges: [
      {
        type: 'span',
        target: 'crossing',
        start: { node: 'west', connectorId: 'end' },
        end: { node: 'east', connectorId: 'end' }
      },
      {
        type: 'attachPoint',
        target: 'spur',
        pointIndex: 0,
        to: { node: 'west', connectorId: 'start' },
        offset: { along: 0, across: 0.9 }
      }
    ]
  }
  const site1 = compileSite(spanGraph, { terrain: () => 0 })
  try {
    const crossing = site1.nodes.get('crossing')
    assert.equal(crossing.recipe.points.length, 2)
    assert.ok(Math.abs(crossing.recipe.points[0].x - -4) < 1e-4)
    assert.ok(Math.abs(crossing.recipe.points[1].x - 4) < 1e-4)
    const spur = site1.nodes.get('spur')
    assert.ok(Math.abs(spur.recipe.points[0].x - -8) < 1e-4)
    assert.ok(Math.abs(spur.recipe.points[0].z - -0.9) < 1e-4 || Math.abs(spur.recipe.points[0].z - 0.9) < 1e-4)
  } finally {
    site1.dispose()
  }

  const roadGraph = {
    schemaVersion: '1.0.0',
    environment: { defaultDetail: 'low' },
    nodes: [
      {
        id: 'arch',
        type: 'structure',
        kind: 'archBridge',
        points: [{ x: -4, z: 0 }, { x: 4, z: 0 }],
        options: { profile: 'masonry', width: 3.4, clearSpan: 4.5, clearRise: 1.3, paving: false }
      },
      { id: 'bridgeRoad', type: 'structure', kind: 'road', options: { seed: 3 } },
      { id: 'eastRoad', type: 'structure', kind: 'road', options: { profile: 'country', shoulderWidth: 0.5 } },
      { id: 'gutter', type: 'structure', kind: 'drain', options: { width: 0.35, depth: 0.25, cover: 'grate' } },
      { id: 'curbRail', type: 'structure', kind: 'terraceRail', points: [{ x: 4.5, z: 2.2 }, { x: 9.5, z: 2.2 }] }
    ],
    edges: [
      { type: 'deckOverlay', from: 'arch', target: 'bridgeRoad' },
      { type: 'approach', target: 'eastRoad', to: { node: 'bridgeRoad', connectorId: 'end' }, run: 6 },
      { type: 'drainAlong', from: 'eastRoad', target: 'gutter', side: 'right' },
      { type: 'terrainCut', from: 'gutter', targets: ['curbRail'], mode: 'drainCut' }
    ]
  }
  const site2 = compileSite(roadGraph, { terrain: () => 0 })
  try {
    assert.equal(site2.nodes.get('bridgeRoad').recipe.options.profile, 'bridge')
    assert.ok(site2.nodes.get('gutter').model.plan.drain.sections.length >= 2)
    assert.ok(site2.order.indexOf('gutter') < site2.order.indexOf('curbRail'))
  } finally {
    site2.dispose()
  }
})

test('supports instanced nodes, wireRun with wireAnchor, rigs, waterOverlay, and frame transform', () => {
  const graph = {
    schemaVersion: '1.0.0',
    id: 'homestead-yard',
    frame: { origin: { x: 10, y: 0, z: -5 }, yawDeg: 90 },
    environment: { defaultDetail: 'low' },
    nodes: [
      {
        id: 'decks',
        type: 'instanced',
        kind: 'boardwalk',
        points: [{ x: 0, z: 0 }, { x: 3, z: 0 }],
        options: { width: 1.5, deckRise: 0.35 },
        placements: [
          { id: 'south', position: { x: 0, y: 0, z: 0 }, yawDeg: 0 },
          { id: 'north', position: { x: 0, y: 0, z: 6 }, yawDeg: 0 }
        ]
      },
      {
        id: 'northRamp',
        type: 'structure',
        kind: 'shoreRamp'
      },
      {
        id: 'house',
        type: 'structure',
        kind: 'greenhouse',
        points: [{ x: -4, z: -4 }, { x: 0, z: -4 }],
        options: { width: 2.6, door: 'leaf', roofVents: true },
        rig: { channels: { door: 40, 'vent-0': 25 } }
      },
      {
        id: 'portal',
        type: 'structure',
        kind: 'gardenPortal',
        points: [{ x: 5, z: -4 }, { x: 9, z: -4 }],
        options: { gate: 'single', door: 'green' },
        rig: { channels: { leaf0: 35 } }
      },
      {
        id: 'pool',
        type: 'structure',
        kind: 'pool',
        points: [{ x: -4, z: 4 }, { x: -4, z: 10 }],
        options: { width: 3.2, cover: 'slatted' },
        rig: { coverProgress: 0.5 }
      },
      {
        id: 'basin',
        type: 'structure',
        kind: 'basin',
        points: [{ x: 6, z: 4 }, { x: 8, z: 4 }],
        options: { width: 1.4, fill: 0.8 },
        flags: { waterOverlay: true }
      },
      {
        id: 'line',
        type: 'wireRun',
        anchors: [
          { id: 'a0', mount: 'pole', height: 3.2 },
          { id: 'a1', mount: 'pole', position: { x: 8, y: 0, z: 6 }, height: 3.2 }
        ],
        options: { strands: 2, sag: 0.25 }
      }
    ],
    edges: [
      {
        type: 'approach',
        target: 'northRamp',
        to: { node: 'decks', instanceId: 'north', connectorId: 'end' },
        run: 3.5
      },
      {
        type: 'wireAnchor',
        target: 'line',
        anchorId: 'a0',
        to: { node: 'decks', instanceId: 'south', connectorId: 'start' }
      }
    ]
  }

  const site = compileSite(graph, { terrain: () => 0 })
  try {
    assert.equal(site.nodes.get('decks').instances.size, 2)
    assert.equal(site.nodes.get('house').rig.type, 'motion')
    assert.equal(site.nodes.get('portal').rig.type, 'gate')
    assert.equal(site.nodes.get('pool').rig.type, 'cover')
    assert.ok(site.nodes.get('basin').water !== null)
    assert.equal(site.nodes.get('line').type, 'wireRun')
    // Frame translation applied to root group matrix
    assert.equal(site.group.matrix.elements[12], 10)
    assert.equal(site.group.matrix.elements[14], -5)
    // Instanced deck registered in WalkSurface and SnapIndex
    assert.equal(site.walk.sample(1.5, 6).source, 'structure')
    assert.ok(site.snap.nearest({ x: 3, z: 6 }, { radius: 0.3 }) !== null)
    // Refined mesh check fails when a blocking rock intersects bridge/deck headroom
    const blocker = new BoxGeometry(2, 2, 2)
    blocker.translate(1.5, 1.2, 6)
    const bad = site.verify([blocker])
    assert.equal(bad.headroom.blocked, true)
    assert.equal(bad.accepted, false)
    blocker.dispose()
  } finally {
    site.dispose()
  }

  assert.throws(() => site.verify(), /disposed/)
})
