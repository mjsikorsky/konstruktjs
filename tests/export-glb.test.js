import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildStructure,
  compileSite,
  createFinishes,
  createRig,
  describeJoints,
  exportSiteGlb,
  exportSiteGltf,
  exportStructureGlb,
  exportStructureGltf
} from '../src/index.js'

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Parse and structurally validate a GLB 2.0 binary container. */
function parseAndValidateGlb(glb) {
  assert.ok(glb instanceof Uint8Array, 'GLB output must be a Uint8Array')
  assert.ok(glb.byteLength >= 28, 'GLB must have header + chunks')
  assert.equal(glb.byteLength % 4, 0, 'GLB byteLength must be 4-byte aligned')

  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'GLB magic must be glTF')
  assert.equal(dv.getUint32(4, true), 2, 'GLB version must be 2')
  assert.equal(dv.getUint32(8, true), glb.byteLength, 'GLB header length must match byteLength')

  const jsonLen = dv.getUint32(12, true)
  const jsonType = dv.getUint32(16, true)
  assert.equal(jsonType, 0x4e4f534a, 'First chunk must be JSON')
  assert.equal(jsonLen % 4, 0, 'JSON chunk length must be 4-byte aligned')
  const jsonStr = new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))
  const json = JSON.parse(jsonStr)

  const binOffset = 20 + jsonLen
  const binLen = dv.getUint32(binOffset, true)
  const binType = dv.getUint32(binOffset + 4, true)
  assert.equal(binType, 0x004e4942, 'Second chunk must be BIN')
  assert.equal(binLen % 4, 0, 'BIN chunk length must be 4-byte aligned')
  assert.equal(binOffset + 8 + binLen, glb.byteLength, 'Chunks must span entire GLB')
  const bin = glb.subarray(binOffset + 8, binOffset + 8 + binLen)

  // Validate glTF asset & bufferViews bounds
  assert.equal(json.asset?.version, '2.0')
  assert.equal(json.buffers?.length, 1)
  assert.ok(json.buffers[0].byteLength <= bin.byteLength)

  for (const [i, bv] of (json.bufferViews ?? []).entries()) {
    assert.equal(bv.buffer, 0, `bufferView[${i}] must reference buffer 0`)
    assert.ok(bv.byteOffset >= 0 && bv.byteLength >= 0)
    assert.ok(
      bv.byteOffset + bv.byteLength <= bin.byteLength,
      `bufferView[${i}] exceeds BIN chunk bounds`
    )
  }

  for (const [i, acc] of (json.accessors ?? []).entries()) {
    assert.ok(acc.bufferView >= 0 && acc.bufferView < json.bufferViews.length, `accessor[${i}] valid bufferView`)
    assert.ok(acc.count > 0, `accessor[${i}] count must be positive`)
  }

  // Validate every embedded PNG image starts with the PNG signature
  for (const [i, img] of (json.images ?? []).entries()) {
    assert.equal(img.mimeType, 'image/png', `image[${i}] must be image/png`)
    const bv = json.bufferViews[img.bufferView]
    const bytes = bin.subarray(bv.byteOffset, bv.byteOffset + bv.byteLength)
    for (let k = 0; k < PNG_SIG.length; k++) {
      assert.equal(bytes[k], PNG_SIG[k], `image[${i}] PNG signature byte ${k}`)
    }
  }

  // Per glTF 2.0 spec, animation target nodes must NOT define a `matrix` property
  for (const anim of json.animations ?? []) {
    for (const ch of anim.channels ?? []) {
      const targetNode = json.nodes[ch.target.node]
      assert.ok(targetNode, 'Animation target node must exist')
      assert.equal(targetNode.matrix, undefined, 'Animated node must use TRS, not matrix')
    }
  }

  return { json, bin }
}

test('describeJoints and createRig unify motion, gate, cover, and rainBarrel rigs', () => {
  const path = [{ x: 0, z: 0 }, { x: 6, z: 0 }]

  // 1. Motion rig — greenhouse (hinge door + roof vents)
  const gh = buildStructure('greenhouse', path, { profile: 'gable', width: 4.5, roofVents: true, door: 'leaf' })
  const ghJoints = describeJoints(gh)
  assert.ok(ghJoints.length >= 2, 'Greenhouse should expose door + vents')
  assert.ok(ghJoints.some(j => j.id === 'door' && j.kind === 'hinge' && j.rigType === 'motion'))
  const ghRig = createRig(gh)
  assert.equal(ghRig.type, 'motion')
  ghRig.set({ door: 60 })
  assert.equal(ghRig.joints.find(j => j.id === 'door').value, 60)
  ghRig.reset()
  assert.equal(ghRig.joints.find(j => j.id === 'door').value, ghRig.joints.find(j => j.id === 'door').initial)
  ghRig.dispose()
  gh.dispose()

  // 2. Motion rig — vault sluice (slide joint)
  const vault = buildStructure('vault', path, { mode: 'sluice' })
  const vaultJoints = describeJoints(vault)
  assert.ok(vaultJoints.some(j => j.kind === 'slide' && j.unit === 'm'))
  const vaultRig = createRig(vault)
  assert.equal(vaultRig.type, 'motion')
  const firstSlide = vaultJoints.find(j => j.kind === 'slide')
  vaultRig.set({ [firstSlide.id]: firstSlide.max * 0.5 })
  assert.ok(Math.abs(vaultRig.joints.find(j => j.id === firstSlide.id).value - firstSlide.max * 0.5) < 1e-6)
  vaultRig.dispose()
  vault.dispose()

  // 3. Gate rig — gardenPortal double gate (2 hinge leaves)
  const portal = buildStructure('gardenPortal', path, { gate: 'double' })
  const portalJoints = describeJoints(portal)
  assert.equal(portalJoints.length, 2)
  assert.ok(portalJoints.every(j => j.rigType === 'gate' && j.kind === 'hinge'))
  const portalRig = createRig(portal)
  assert.equal(portalRig.type, 'gate')
  portalRig.set({ [portalJoints[0].id]: 55, [portalJoints[1].id]: 35 })
  assert.equal(portalRig.joints[0].value, 55)
  assert.equal(portalRig.joints[1].value, 35)
  portalRig.reset()
  assert.equal(portalRig.joints[0].value, 0)
  portalRig.dispose()
  portal.dispose()

  // 4. Cover rig — pool
  const pool = buildStructure('pool', [{ x: 0, z: 0 }, { x: 8, z: 0 }], { cover: 'slatted' })
  const poolJoints = describeJoints(pool)
  assert.equal(poolJoints.length, 1)
  assert.equal(poolJoints[0].rigType, 'cover')
  assert.equal(poolJoints[0].id, 'cover')
  const poolRig = createRig(pool)
  assert.equal(poolRig.type, 'cover')
  poolRig.set({ cover: 0.65 })
  assert.ok(Math.abs(poolRig.joints[0].value - 0.65) < 1e-6)
  poolRig.dispose()
  pool.dispose()

  // 5. Rain barrel rig
  const barrel = buildStructure('rainBarrel', [{ x: 0, z: 0 }, { x: 0.74, z: 0 }], { pipe: true })
  const barrelJoints = describeJoints(barrel)
  assert.equal(barrelJoints.length, 1)
  assert.equal(barrelJoints[0].rigType, 'rainBarrel')
  const barrelRig = createRig(barrel)
  assert.equal(barrelRig.type, 'rainBarrel')
  barrelRig.set({ fill: 0.8 })
  assert.ok(Math.abs(barrelRig.joints[0].value - 0.8) < 1e-6)
  barrelRig.dispose()
  barrel.dispose()

  // 6. Non-kinematic structure throws clear error
  const bw = buildStructure('boardwalk', path, { detail: 'low' })
  assert.deepEqual(describeJoints(bw), [])
  assert.throws(() => createRig(bw), /no controllable joints/i)
  bw.dispose()
})

test('exportStructureGltf preserves PBR maps, metadata, walk surfaces, sockets, and animations', async () => {
  const finishes = createFinishes()
  const model = buildStructure(
    'greenhouse',
    [{ x: 0, z: 0 }, { x: 6, z: 0 }],
    { profile: 'gable', width: 4.5, roofVents: true, door: 'leaf', detail: 'low' }
  )
  finishes.apply(model.group)

  const bundle = await exportStructureGltf(model, {
    includeWalkSurfaces: true,
    includeSockets: true,
    includeAnimations: true,
    includeParts: true
  })

  const { json } = parseAndValidateGlb(bundle.glb)

  // PBR textures: baseColorTexture, normalTexture, and metallicRoughnessTexture should all be emitted
  assert.ok((json.images?.length ?? 0) >= 3, 'Should embed PNG textures for PBR maps')
  const hasBaseColor = json.materials.some(m => m.pbrMetallicRoughness?.baseColorTexture)
  const hasNormal = json.materials.some(m => m.normalTexture)
  const hasMetalRough = json.materials.some(m => m.pbrMetallicRoughness?.metallicRoughnessTexture)
  assert.ok(hasBaseColor, 'Should preserve baseColorTexture from finishes')
  assert.ok(hasNormal, 'Should bake tangent-space normalTexture from bumpMap')
  assert.ok(hasMetalRough, 'Should pack metallicRoughnessTexture from roughnessMap')

  // Semantic metadata in extras.konstrukt
  const rootNode = json.nodes[json.scenes[0].nodes[0]]
  const rootMeta = rootNode.extras?.konstrukt
  assert.ok(rootMeta, 'Root node should include extras.konstrukt')
  assert.equal(rootMeta.kind, 'greenhouse')
  assert.ok(Array.isArray(rootMeta.joints) && rootMeta.joints.length >= 2)
  assert.ok(rootMeta.surfaceCount > 0, 'Should summarize walk surfaces count')
  assert.ok(Array.isArray(rootMeta.parts) && rootMeta.parts.length > 0)

  // WALK_SURFACES node present
  const walkNode = json.nodes.find(n => n.name === 'WALK_SURFACES')
  assert.ok(walkNode && typeof walkNode.mesh === 'number', 'Should emit WALK_SURFACES collider mesh')

  // Animations for door + roof vents
  assert.ok(Array.isArray(json.animations) && json.animations.length === 1)
  assert.ok(json.animations[0].channels.length >= 2, 'Should animate greenhouse door and vents')
  assert.ok(json.animations[0].channels.every(c => c.target.path === 'rotation'))

  model.dispose()
  finishes.dispose()
})

test('exportStructureGlb emits CONNECTORS socket nodes and gate/sluice animations', async () => {
  // Boardwalk with connectors (start/end)
  const bw = buildStructure('boardwalk', [{ x: 0, z: 0 }, { x: 5, z: 0 }], { detail: 'low' })
  const bwGlb = await exportStructureGlb(bw, { includeSockets: true, includeWalkSurfaces: true })
  const { json: bwJson } = parseAndValidateGlb(bwGlb)
  const socketsGroup = bwJson.nodes.find(n => n.name === 'CONNECTORS')
  assert.ok(socketsGroup && socketsGroup.children?.length === 2, 'Should emit CONNECTORS empty nodes')
  bw.dispose()

  // Garden portal with double gates
  const portal = buildStructure(
    'gardenPortal',
    [{ x: 0, z: 0 }, { x: 5, z: 0 }],
    { gate: 'double', detail: 'low' }
  )
  const portalGlb = await exportStructureGlb(portal, {
    includeSockets: true,
    includeAnimations: true
  })
  const { json: portalJson } = parseAndValidateGlb(portalGlb)
  assert.equal(portalJson.animations?.length, 1)
  assert.equal(portalJson.animations[0].channels.length, 2, 'Should animate both gate leaves')
  portal.dispose()

  // Vault sluice slide animation
  const vault = buildStructure('vault', [{ x: 0, z: 0 }, { x: 6, z: 0 }], { mode: 'sluice', detail: 'low' })
  const vaultGlb = await exportStructureGlb(vault, {
    includeAnimations: true,
    includeWalkSurfaces: false,
    includeSockets: false
  })
  const { json: vaultJson } = parseAndValidateGlb(vaultGlb)
  assert.equal(vaultJson.nodes.find(n => n.name === 'WALK_SURFACES'), undefined)
  assert.equal(vaultJson.nodes.find(n => n.name === 'CONNECTORS'), undefined)
  assert.equal(vaultJson.animations?.length, 1)
  assert.ok(vaultJson.animations[0].channels.some(c => c.target.path === 'translation'))
  vault.dispose()
})

test('exportSiteGltf / exportSiteGlb exports full compiled site with instancing, wireRun, finishes, and rigs without mutating live site', async () => {
  const graph = {
    schemaVersion: '1.0.0',
    id: 'harbor-export-test',
    environment: { waterLevel: 0, defaultDetail: 'low' },
    finishes: { enabled: true },
    nodes: [
      {
        id: 'pier',
        type: 'structure',
        kind: 'boardwalk',
        points: [{ x: 0, z: 0 }, { x: 6, z: 0 }],
        options: { width: 1.6 }
      },
      {
        id: 'ramp',
        type: 'structure',
        kind: 'shoreRamp',
        options: { width: 1.6 }
      },
      {
        id: 'house',
        type: 'structure',
        kind: 'greenhouse',
        points: [{ x: 2, z: 5 }, { x: 7, z: 5 }],
        options: { profile: 'gable', width: 3.8, roofVents: true, door: 'leaf' },
        rig: { channels: { door: 35 } }
      },
      {
        id: 'bollards',
        type: 'instanced',
        kind: 'post-rail',
        points: [{ x: 0, z: 0 }, { x: 2.6, z: 0 }],
        options: { height: 1.1 },
        placements: [
          { id: 'b0', position: { x: 0, y: 0, z: -2 } },
          { id: 'b1', position: { x: 3, y: 0, z: -2 }, rotationY: 0.5 },
          { id: 'b2', position: { x: 6, y: 0, z: -2 }, rotationY: 1.0 }
        ]
      },
      {
        id: 'power',
        type: 'wireRun',
        anchors: [
          { id: 'a', mount: 'pole', position: { x: 0, y: 0, z: 4 }, height: 3.5 },
          { id: 'b', mount: 'pole', position: { x: 6, y: 0, z: 4 }, height: 3.5 }
        ],
        options: { strands: 2 }
      }
    ],
    edges: [
      { type: 'approach', target: 'ramp', to: { node: 'pier', connectorId: 'end' }, run: 4.5 }
    ]
  }

  const site = compileSite(graph, { terrain: () => 0 })
  const childCountBefore = site.group.children.length

  const bundle = await exportSiteGltf(site, {
    includeGraph: true,
    includeAnimations: true,
    includeSockets: true,
    includeWalkSurfaces: true
  })
  const glbBytes = await exportSiteGlb(site)

  assert.equal(site.group.children.length, childCountBefore, 'Export must not mutate live site hierarchy')
  const { json } = parseAndValidateGlb(bundle.glb)
  parseAndValidateGlb(glbBytes)

  // Site root extras carry full graph + schema
  const rootMeta = json.nodes[json.scenes[0].nodes[0]].extras?.konstrukt
  assert.equal(rootMeta.type, 'site')
  assert.equal(rootMeta.id, 'harbor-export-test')
  assert.equal(rootMeta.graph?.id, 'harbor-export-test')

  // All 5 site graph nodes appear as named child nodes
  const nodeNames = new Set(json.nodes.map(n => n.name))
  for (const id of ['pier', 'ramp', 'house', 'bollards', 'power']) {
    assert.ok(nodeNames.has(`node:${id}`), `Exported glTF should contain node:${id}`)
  }

  // Instanced batch should deduplicate meshes across instances b0, b1, b2
  const instNode = json.nodes.find(n => n.name === 'node:bollards')
  assert.ok(instNode && instNode.children?.length >= 1)
  const instMeshIndices = []
  function collectInstanceMeshes(node) {
    if (node.name === 'WALK_SURFACES' || node.name === 'CONNECTORS') return
    if (typeof node.mesh === 'number') instMeshIndices.push(node.mesh)
    for (const c of node.children ?? []) collectInstanceMeshes(json.nodes[c])
  }
  collectInstanceMeshes(instNode)
  assert.ok(instMeshIndices.length >= 3, 'Should export all 3 instance mesh references')
  assert.ok(
    new Set(instMeshIndices).size < instMeshIndices.length,
    'Instanced meshes must share deduplicated glTF mesh indices'
  )

  // Greenhouse animations should be exported inside the site GLB
  assert.ok((json.animations?.length ?? 0) >= 1, 'Should include greenhouse animations in site GLB')

  // PBR textures from finishes enabled on site
  assert.ok((json.images?.length ?? 0) >= 3, 'Should include PBR textures from site finishes')

  site.dispose()
})
