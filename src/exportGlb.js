import { Matrix4, Quaternion, Vector3 } from 'three'
import { describePlacement } from './placement.js'
import { createRig, describeJoints } from './rigs.js'

const GLB_MAGIC = 0x46546c67 // "glTF"
const GLB_VERSION = 2
const CHUNK_JSON = 0x4e4f534a // "JSON"
const CHUNK_BIN = 0x004e4942 // "BIN\0"

const TARGET_ARRAY_BUFFER = 34962
const TARGET_ELEMENT_ARRAY_BUFFER = 34963
const COMP_UNSIGNED_SHORT = 5123
const COMP_UNSIGNED_INT = 5125
const COMP_FLOAT = 5126

// Precomputed CRC32 table for PNG chunks
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[i] = c >>> 0
}

function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes) {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function zlibStored(raw) {
  const maxBlock = 65535
  const blocks = Math.max(1, Math.ceil(raw.length / maxBlock))
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4)
  let pos = 0
  out[pos++] = 0x78
  out[pos++] = 0x01
  for (let i = 0; i < blocks; i++) {
    const start = i * maxBlock
    const end = Math.min(raw.length, start + maxBlock)
    const len = end - start
    const last = i === blocks - 1 ? 1 : 0
    out[pos++] = last
    out[pos++] = len & 0xff
    out[pos++] = (len >>> 8) & 0xff
    const nlen = (~len) & 0xffff
    out[pos++] = nlen & 0xff
    out[pos++] = (nlen >>> 8) & 0xff
    out.set(raw.subarray(start, end), pos)
    pos += len
  }
  const sum = adler32(raw)
  out[pos++] = (sum >>> 24) & 0xff
  out[pos++] = (sum >>> 16) & 0xff
  out[pos++] = (sum >>> 8) & 0xff
  out[pos++] = sum & 0xff
  return out
}

async function zlibDeflate(raw) {
  if (typeof CompressionStream === 'function') {
    const cs = new CompressionStream('deflate')
    const writer = cs.writable.getWriter()
    writer.write(raw)
    writer.close()
    const chunks = []
    const reader = cs.readable.getReader()
    let total = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.byteLength
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      merged.set(c, offset)
      offset += c.byteLength
    }
    return merged
  }
  return zlibStored(raw)
}

function makePngChunk(type, data) {
  const len = data.byteLength
  const chunk = new Uint8Array(12 + len)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, len, false)
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i)
  chunk.set(data, 8)
  const crc = crc32(chunk.subarray(4, 8 + len))
  view.setUint32(8 + len, crc, false)
  return chunk
}

async function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4
  const scanlines = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    scanlines[y * (stride + 1)] = 0 // Filter type 0 (None)
    scanlines.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }
  const compressed = await zlibDeflate(scanlines)

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const cIhdr = makePngChunk('IHDR', ihdr)
  const cIdat = makePngChunk('IDAT', compressed)
  const cIend = makePngChunk('IEND', new Uint8Array(0))

  const png = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length)
  let o = 0
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    png.set(part, o)
    o += part.length
  }
  return png
}

function linearToSrgbByte(b) {
  const v = b / 255
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(s * 255)))
}

function buildSrgbBaseRgba(data, width, height) {
  const out = new Uint8Array(width * height * 4)
  for (let i = 0; i < out.length; i += 4) {
    out[i] = linearToSrgbByte(data[i])
    out[i + 1] = linearToSrgbByte(data[i + 1])
    out[i + 2] = linearToSrgbByte(data[i + 2])
    out[i + 3] = data[i + 3] ?? 255
  }
  return out
}

function buildNormalRgba(data, width, height, bumpScale = 0.015) {
  const out = new Uint8Array(width * height * 4)
  const sample = (x, y) => {
    const wx = ((x % width) + width) % width
    const wy = ((y % height) + height) % height
    return data[(wy * width + wx) * 4] / 255
  }
  const strength = Math.max(0.5, Math.min(12, bumpScale * 180))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sample(x - 1, y - 1)
      const t = sample(x, y - 1)
      const tr = sample(x + 1, y - 1)
      const l = sample(x - 1, y)
      const r = sample(x + 1, y)
      const bl = sample(x - 1, y + 1)
      const b = sample(x, y + 1)
      const br = sample(x + 1, y + 1)
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength
      const nx = -dx
      const ny = -dy
      const nz = 1
      const inv = 1 / Math.hypot(nx, ny, nz)
      const i = (y * width + x) * 4
      out[i] = Math.round((nx * inv * 0.5 + 0.5) * 255)
      out[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255)
      out[i + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255)
      out[i + 3] = 255
    }
  }
  return out
}

function buildMetallicRoughnessRgba(data, width, height) {
  const out = new Uint8Array(width * height * 4)
  for (let i = 0; i < out.length; i += 4) {
    // glTF 2.0: G = roughness (multiplied by roughnessFactor), B = metallic (multiplied by metallicFactor)
    out[i] = 255
    out[i + 1] = data[i + 1]
    out[i + 2] = 255
    out[i + 3] = 255
  }
  return out
}

function align4(n) {
  return (n + 3) & ~3
}

function isNearIdentityVec(v, target) {
  return (
    Math.abs(v.x - target) < 1e-7 &&
    Math.abs(v.y - target) < 1e-7 &&
    Math.abs(v.z - target) < 1e-7
  )
}

function isNearIdentityQuat(q) {
  return (
    Math.abs(q.x) < 1e-7 &&
    Math.abs(q.y) < 1e-7 &&
    Math.abs(q.z) < 1e-7 &&
    Math.abs(Math.abs(q.w) - 1) < 1e-7
  )
}

function roundBox(box) {
  if (!box || box.isEmpty()) return null
  return {
    min: { x: +box.min.x.toFixed(5), y: +box.min.y.toFixed(5), z: +box.min.z.toFixed(5) },
    max: { x: +box.max.x.toFixed(5), y: +box.max.y.toFixed(5), z: +box.max.z.toFixed(5) }
  }
}

function compactPlanExtras(plan, { nodeId, recipe, stats, bounds, joints, includeParts = false } = {}) {
  const extras = {
    schemaVersion: '1.0.0',
    ...(nodeId ? { nodeId } : {}),
    kind: plan?.kind ?? 'unknown',
    ...(recipe ? { recipe } : {}),
    ...(stats ? { stats } : {}),
    ...(bounds ? { bounds: roundBox(bounds) } : {})
  }
  if (plan?.connectors?.length) extras.connectors = plan.connectors
  if (plan?.footings?.length) extras.footings = plan.footings
  if (plan?.endPlanes && (plan.endPlanes.start || plan.endPlanes.end)) extras.endPlanes = plan.endPlanes
  if (plan?.openings?.length) extras.openings = plan.openings
  if (plan?.passages?.length) extras.passages = plan.passages
  if (plan?.surfaces?.length) {
    extras.surfaceCount = plan.surfaces.length
    extras.surfaceRoles = [...new Set(plan.surfaces.map(s => s.role))]
  }
  if (joints?.length) extras.joints = joints
  if (includeParts && plan?.parts?.length) {
    extras.parts = plan.parts.map(p => ({
      id: p.id,
      role: p.role,
      material: p.material,
      ...(p.parent ? { parent: p.parent } : {}),
      ...(p.bounds ? { bounds: p.bounds } : {})
    }))
  }
  return extras
}

function createGltfBuilder() {
  const chunks = []
  let byteLength = 0

  const bufferViews = []
  const accessors = []
  const images = []
  const textures = []
  const samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }]
  const materials = []
  const meshes = []
  const nodes = []
  const animations = []

  const textureCache = new Map()
  const materialCache = new Map()
  const meshCache = new Map()
  const pendingTextures = []

  function appendBytes(uint8, target) {
    const offset = align4(byteLength)
    if (offset > byteLength) {
      chunks.push(new Uint8Array(offset - byteLength))
      byteLength = offset
    }
    chunks.push(uint8)
    byteLength += uint8.byteLength
    const bv = { buffer: 0, byteOffset: offset, byteLength: uint8.byteLength }
    if (target !== undefined) bv.target = target
    const idx = bufferViews.length
    bufferViews.push(bv)
    return idx
  }

  function addAccessor(typedArray, componentType, type, target, computeMinMax = false) {
    const bytes = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength)
    const bufferView = appendBytes(bytes, target)
    const components =
      type === 'SCALAR' ? 1 : type === 'VEC2' ? 2 : type === 'VEC3' ? 3 : type === 'VEC4' ? 4 : 16
    const count = typedArray.length / components
    const acc = { bufferView, componentType, count, type }
    if (computeMinMax && count > 0) {
      const min = new Array(components).fill(Infinity)
      const max = new Array(components).fill(-Infinity)
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < components; c++) {
          const v = typedArray[i * components + c]
          if (v < min[c]) min[c] = v
          if (v > max[c]) max[c] = v
        }
      }
      acc.min = min
      acc.max = max
    }
    const idx = accessors.length
    accessors.push(acc)
    return idx
  }

  function queueTexture(sourceTex, kind, extraKey = '') {
    if (!sourceTex?.image?.data || !sourceTex.image.width || !sourceTex.image.height) return null
    const key = `${sourceTex.uuid}:${kind}:${extraKey}`
    if (textureCache.has(key)) return textureCache.get(key)

    const texIndex = textures.length
    const imgIndex = images.length
    images.push({ mimeType: 'image/png', bufferView: -1 })
    textures.push({ sampler: 0, source: imgIndex })
    textureCache.set(key, texIndex)
    pendingTextures.push({ sourceTex, kind, imgIndex, extraKey })
    return texIndex
  }

  function addMaterial(mat) {
    if (!mat) return undefined
    if (materialCache.has(mat)) return materialCache.get(mat)

    const clamp01 = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1))
    const color = mat.color ?? { r: 1, g: 1, b: 1 }
    const opacity = clamp01(mat.opacity)
    const pbr = {
      baseColorFactor: [clamp01(color.r), clamp01(color.g), clamp01(color.b), opacity],
      metallicFactor: clamp01(Number.isFinite(mat.metalness) ? mat.metalness : 0),
      roughnessFactor: clamp01(Number.isFinite(mat.roughness) ? mat.roughness : 1)
    }

    const gltfMat = {
      ...(mat.name ? { name: mat.name } : {}),
      pbrMetallicRoughness: pbr,
      ...(mat.side === 2 ? { doubleSided: true } : {}),
      ...(mat.transparent || opacity < 0.999 ? { alphaMode: 'BLEND' } : {})
    }

    if (mat.map?.image?.data) {
      const idx = queueTexture(mat.map, 'srgb')
      if (idx !== null) pbr.baseColorTexture = { index: idx }
    }
    const reliefSource = mat.bumpMap?.image?.data ? mat.bumpMap : mat.normalMap?.image?.data ? mat.normalMap : null
    if (reliefSource) {
      const scale = Number.isFinite(mat.bumpScale) ? mat.bumpScale : 0.015
      const idx = queueTexture(reliefSource, 'normal', scale.toFixed(4))
      if (idx !== null) gltfMat.normalTexture = { index: idx, scale: 1 }
    }
    if (mat.roughnessMap?.image?.data) {
      const idx = queueTexture(mat.roughnessMap, 'mr')
      if (idx !== null) pbr.metallicRoughnessTexture = { index: idx }
    }

    const index = materials.length
    materials.push(gltfMat)
    materialCache.set(mat, index)
    return index
  }

  function addWalkSurfaceMaterial() {
    const key = '__konstrukt_walk_surface__'
    if (materialCache.has(key)) return materialCache.get(key)
    const index = materials.length
    materials.push({
      name: 'konstrukt:walkSurface',
      pbrMetallicRoughness: {
        baseColorFactor: [0.18, 0.72, 0.48, 0.35],
        metallicFactor: 0,
        roughnessFactor: 1
      },
      alphaMode: 'BLEND',
      doubleSided: true
    })
    materialCache.set(key, index)
    return index
  }

  function addBufferGeometryMesh(geo, mat, name) {
    const uvScaleX = mat?.map?.repeat?.x ?? 1
    const uvScaleY = mat?.map?.repeat?.y ?? 1
    const uvOffX = mat?.map?.offset?.x ?? 0
    const uvOffY = mat?.map?.offset?.y ?? 0
    const useColor = Boolean(geo.attributes?.color && mat?.vertexColors !== false)
    const matIdx = addMaterial(mat)
    const cacheKey = `${geo.uuid}:${matIdx}:${uvScaleX}:${uvScaleY}:${uvOffX}:${uvOffY}:${useColor}:${geo.drawRange?.start ?? 0}:${geo.drawRange?.count ?? -1}`
    if (meshCache.has(cacheKey)) return meshCache.get(cacheKey)

    const posAttr = geo.attributes?.position
    if (!posAttr || posAttr.count === 0) return null

    const attributes = {}
    const posArr = new Float32Array(posAttr.count * 3)
    for (let i = 0; i < posAttr.count; i++) {
      posArr[i * 3] = posAttr.getX(i)
      posArr[i * 3 + 1] = posAttr.getY(i)
      posArr[i * 3 + 2] = posAttr.getZ(i)
    }
    attributes.POSITION = addAccessor(posArr, COMP_FLOAT, 'VEC3', TARGET_ARRAY_BUFFER, true)

    const normAttr = geo.attributes?.normal
    if (normAttr && normAttr.count === posAttr.count) {
      const normArr = new Float32Array(normAttr.count * 3)
      for (let i = 0; i < normAttr.count; i++) {
        normArr[i * 3] = normAttr.getX(i)
        normArr[i * 3 + 1] = normAttr.getY(i)
        normArr[i * 3 + 2] = normAttr.getZ(i)
      }
      attributes.NORMAL = addAccessor(normArr, COMP_FLOAT, 'VEC3', TARGET_ARRAY_BUFFER)
    }

    const uvAttr = geo.attributes?.uv
    if (uvAttr && uvAttr.count === posAttr.count) {
      const uvArr = new Float32Array(uvAttr.count * 2)
      for (let i = 0; i < uvAttr.count; i++) {
        uvArr[i * 2] = uvAttr.getX(i) * uvScaleX + uvOffX
        uvArr[i * 2 + 1] = uvAttr.getY(i) * uvScaleY + uvOffY
      }
      attributes.TEXCOORD_0 = addAccessor(uvArr, COMP_FLOAT, 'VEC2', TARGET_ARRAY_BUFFER)
    }

    if (useColor) {
      const colAttr = geo.attributes.color
      const colArr = new Float32Array(colAttr.count * 3)
      for (let i = 0; i < colAttr.count; i++) {
        colArr[i * 3] = Math.max(0, Math.min(1, colAttr.getX(i)))
        colArr[i * 3 + 1] = Math.max(0, Math.min(1, colAttr.getY(i)))
        colArr[i * 3 + 2] = Math.max(0, Math.min(1, colAttr.getZ(i)))
      }
      attributes.COLOR_0 = addAccessor(colArr, COMP_FLOAT, 'VEC3', TARGET_ARRAY_BUFFER)
    }

    const primitive = { attributes, ...(matIdx !== undefined ? { material: matIdx } : {}) }
    const idxAttr = geo.index
    if (idxAttr && idxAttr.count > 0) {
      const start = Math.max(0, geo.drawRange?.start ?? 0)
      const count = Math.min(idxAttr.count - start, geo.drawRange?.count ?? idxAttr.count)
      if (count <= 0) return null
      let maxIdx = 0
      for (let i = 0; i < count; i++) {
        const v = idxAttr.getX(start + i)
        if (v > maxIdx) maxIdx = v
      }
      const useUint32 = maxIdx > 65535
      const idxArr = useUint32 ? new Uint32Array(count) : new Uint16Array(count)
      for (let i = 0; i < count; i++) idxArr[i] = idxAttr.getX(start + i)
      primitive.indices = addAccessor(
        idxArr,
        useUint32 ? COMP_UNSIGNED_INT : COMP_UNSIGNED_SHORT,
        'SCALAR',
        TARGET_ELEMENT_ARRAY_BUFFER
      )
    }

    const meshIdx = meshes.length
    meshes.push({ ...(name ? { name } : {}), primitives: [primitive] })
    meshCache.set(cacheKey, meshIdx)
    return meshIdx
  }

  function addWalkSurfacesMesh(surfaces, name) {
    if (!surfaces?.length) return null
    const positions = []
    const normals = []
    const indices = []

    const ab = new Vector3()
    const ac = new Vector3()
    const cross = new Vector3()

    for (const s of surfaces) {
      const pts = s.points
      if (!pts || pts.length < 3) continue
      const base = positions.length / 3
      ab.set(pts[1].x - pts[0].x, pts[1].y - pts[0].y, pts[1].z - pts[0].z)
      ac.set(pts[2].x - pts[0].x, pts[2].y - pts[0].y, pts[2].z - pts[0].z)
      cross.crossVectors(ab, ac)
      const flip = cross.y < 0
      if (flip) cross.negate()
      if (cross.lengthSq() < 1e-12) cross.set(0, 1, 0)
      else cross.normalize()

      for (const p of pts) {
        positions.push(p.x, p.y, p.z)
        normals.push(cross.x, cross.y, cross.z)
      }
      for (let i = 1; i < pts.length - 1; i++) {
        if (flip) indices.push(base, base + i + 1, base + i)
        else indices.push(base, base + i, base + i + 1)
      }
    }
    if (!indices.length) return null

    const posArr = new Float32Array(positions)
    const normArr = new Float32Array(normals)
    const useUint32 = positions.length / 3 > 65535
    const idxArr = useUint32 ? new Uint32Array(indices) : new Uint16Array(indices)
    const primitive = {
      attributes: {
        POSITION: addAccessor(posArr, COMP_FLOAT, 'VEC3', TARGET_ARRAY_BUFFER, true),
        NORMAL: addAccessor(normArr, COMP_FLOAT, 'VEC3', TARGET_ARRAY_BUFFER)
      },
      indices: addAccessor(
        idxArr,
        useUint32 ? COMP_UNSIGNED_INT : COMP_UNSIGNED_SHORT,
        'SCALAR',
        TARGET_ELEMENT_ARRAY_BUFFER
      ),
      material: addWalkSurfaceMaterial()
    }
    const idx = meshes.length
    meshes.push({ name, primitives: [primitive] })
    return idx
  }

  function createNode(def = {}) {
    const idx = nodes.length
    nodes.push(def)
    return idx
  }

  function applyLocalTransform(nodeDef, obj) {
    obj.updateMatrix()
    const pos = new Vector3()
    const quat = new Quaternion()
    const scale = new Vector3()
    obj.matrix.decompose(pos, quat, scale)
    if (!isNearIdentityVec(pos, 0)) nodeDef.translation = [pos.x, pos.y, pos.z]
    if (!isNearIdentityQuat(quat)) nodeDef.rotation = [quat.x, quat.y, quat.z, quat.w]
    if (!isNearIdentityVec(scale, 1)) nodeDef.scale = [scale.x, scale.y, scale.z]
  }

  function serializeObject(obj, namedNodeMap) {
    const nodeDef = {}
    if (obj.name) nodeDef.name = obj.name
    applyLocalTransform(nodeDef, obj)

    const children = []

    if (obj.isInstancedMesh) {
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material
      const meshIdx = addBufferGeometryMesh(obj.geometry, mat, obj.name || 'instanced')
      if (meshIdx !== null) {
        const instMat = new Matrix4()
        const pos = new Vector3()
        const quat = new Quaternion()
        const scale = new Vector3()
        for (let i = 0; i < obj.count; i++) {
          obj.getMatrixAt(i, instMat)
          instMat.decompose(pos, quat, scale)
          const childDef = {
            name: `${obj.name || 'inst'}-${i}`,
            mesh: meshIdx
          }
          if (!isNearIdentityVec(pos, 0)) childDef.translation = [pos.x, pos.y, pos.z]
          if (!isNearIdentityQuat(quat)) childDef.rotation = [quat.x, quat.y, quat.z, quat.w]
          if (!isNearIdentityVec(scale, 1)) childDef.scale = [scale.x, scale.y, scale.z]
          children.push(createNode(childDef))
        }
      }
    } else if (obj.isMesh) {
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material
      const meshIdx = addBufferGeometryMesh(obj.geometry, mat, obj.name || undefined)
      if (meshIdx !== null) nodeDef.mesh = meshIdx
    }

    for (const child of obj.children ?? []) {
      if (!child.visible) continue
      children.push(serializeObject(child, namedNodeMap))
    }
    if (children.length) nodeDef.children = children

    const idx = createNode(nodeDef)
    if (namedNodeMap && obj.name) namedNodeMap.set(obj.name, idx)
    return idx
  }

  function addSocketNodes(parentIdx, connectors) {
    if (!connectors?.length) return
    const forward = new Vector3(0, 0, 1)
    const dir = new Vector3()
    const quat = new Quaternion()
    const socketChildren = []
    for (const c of connectors) {
      dir.set(c.direction.x, c.direction.y, c.direction.z)
      if (dir.lengthSq() > 1e-8) dir.normalize()
      else dir.set(0, 0, 1)
      quat.setFromUnitVectors(forward, dir)
      const def = {
        name: `socket:${c.id}`,
        translation: [c.position.x, c.position.y, c.position.z],
        ...(isNearIdentityQuat(quat) ? {} : { rotation: [quat.x, quat.y, quat.z, quat.w] }),
        extras: { konstrukt: { role: 'connector', connector: c } }
      }
      socketChildren.push(createNode(def))
    }
    const socketsGroup = createNode({
      name: 'CONNECTORS',
      children: socketChildren,
      extras: { konstrukt: { role: 'connectors', count: connectors.length } }
    })
    nodes[parentIdx].children = [...(nodes[parentIdx].children ?? []), socketsGroup]
  }

  function addWalkSurfaceNode(parentIdx, surfaces, label) {
    const meshIdx = addWalkSurfacesMesh(surfaces, `${label}:walkSurface`)
    if (meshIdx === null) return
    const walkNode = createNode({
      name: 'WALK_SURFACES',
      mesh: meshIdx,
      extras: {
        konstrukt: {
          role: 'walkSurface',
          surfaceCount: surfaces.length,
          roles: [...new Set(surfaces.map(s => s.role))]
        }
      }
    })
    nodes[parentIdx].children = [...(nodes[parentIdx].children ?? []), walkNode]
  }

  function addJointAnimations(name, joints, namedNodeMap) {
    if (!joints?.length) return
    const channels = []
    const samplers = []
    const times = new Float32Array([0, 1.5, 3.0])
    const timeAccessor = addAccessor(times, COMP_FLOAT, 'SCALAR', undefined, true)

    for (const joint of joints) {
      if (joint.kind !== 'hinge' && joint.kind !== 'slide') continue
      const nodeIdx = namedNodeMap.get(joint.id)
      if (nodeIdx === undefined) continue
      const nodeDef = nodes[nodeIdx]

      if (joint.kind === 'hinge' && joint.axis) {
        const cur = joint.value ?? joint.initial
        const target =
          Math.abs(joint.max - cur) >= Math.abs(joint.min - cur)
            ? joint.max
            : joint.min
        const deltaRad = ((target - cur) * Math.PI) / 180
        if (Math.abs(deltaRad) < 1e-5) continue
        const q0 = nodeDef.rotation
          ? new Quaternion(...nodeDef.rotation)
          : new Quaternion()
        const axis = new Vector3(joint.axis.x, joint.axis.y, joint.axis.z).normalize()
        const qDelta = new Quaternion().setFromAxisAngle(axis, deltaRad)
        const q1 = q0.clone().multiply(qDelta)
        const values = new Float32Array([
          q0.x, q0.y, q0.z, q0.w,
          q1.x, q1.y, q1.z, q1.w,
          q0.x, q0.y, q0.z, q0.w
        ])
        const outAcc = addAccessor(values, COMP_FLOAT, 'VEC4')
        const samplerIdx = samplers.length
        samplers.push({ input: timeAccessor, interpolation: 'LINEAR', output: outAcc })
        channels.push({ sampler: samplerIdx, target: { node: nodeIdx, path: 'rotation' } })
      } else if (joint.kind === 'slide' && joint.axis) {
        const cur = joint.value ?? joint.initial
        const target = cur < (joint.min + joint.max) * 0.5 ? joint.max : joint.min
        const delta = target - cur
        if (Math.abs(delta) < 1e-5) continue
        const t0 = nodeDef.translation ? [...nodeDef.translation] : [0, 0, 0]
        const t1 = [
          t0[0] + joint.axis.x * delta,
          t0[1] + joint.axis.y * delta,
          t0[2] + joint.axis.z * delta
        ]
        const values = new Float32Array([...t0, ...t1, ...t0])
        const outAcc = addAccessor(values, COMP_FLOAT, 'VEC3')
        const samplerIdx = samplers.length
        samplers.push({ input: timeAccessor, interpolation: 'LINEAR', output: outAcc })
        channels.push({ sampler: samplerIdx, target: { node: nodeIdx, path: 'translation' } })
      }
    }

    if (channels.length) {
      animations.push({ name, channels, samplers })
    }
  }

  async function finalize(sceneNodes, rootExtras) {
    // Encode queued PNGs and append to BIN chunk
    for (const item of pendingTextures) {
      const { width, height, data } = item.sourceTex.image
      let rgba
      if (item.kind === 'srgb') rgba = buildSrgbBaseRgba(data, width, height)
      else if (item.kind === 'normal')
        rgba = buildNormalRgba(data, width, height, Number(item.extraKey) || 0.015)
      else rgba = buildMetallicRoughnessRgba(data, width, height)
      const png = await encodeRgbaPng(width, height, rgba)
      const bvIdx = appendBytes(png)
      images[item.imgIndex].bufferView = bvIdx
    }

    const paddedBinLen = align4(byteLength)
    const bin = new Uint8Array(paddedBinLen)
    let cursor = 0
    for (const c of chunks) {
      bin.set(c, cursor)
      cursor += c.byteLength
    }

    const gltf = {
      asset: {
        version: '2.0',
        generator: 'KonstruktJS'
      },
      scene: 0,
      scenes: [{ name: 'site', nodes: sceneNodes, ...(rootExtras ? { extras: { konstrukt: rootExtras } } : {}) }],
      nodes,
      ...(meshes.length ? { meshes } : {}),
      ...(materials.length ? { materials } : {}),
      ...(textures.length ? { textures, images, samplers } : {}),
      ...(animations.length ? { animations } : {}),
      ...(accessors.length ? { accessors } : {}),
      ...(bufferViews.length ? { bufferViews } : {}),
      ...(paddedBinLen ? { buffers: [{ byteLength: paddedBinLen }] } : {})
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf))
    const paddedJsonLen = align4(jsonBytes.byteLength)
    const totalLen = 12 + 8 + paddedJsonLen + (paddedBinLen ? 8 + paddedBinLen : 0)
    const glb = new Uint8Array(totalLen)
    const view = new DataView(glb.buffer)

    view.setUint32(0, GLB_MAGIC, true)
    view.setUint32(4, GLB_VERSION, true)
    view.setUint32(8, totalLen, true)

    view.setUint32(12, paddedJsonLen, true)
    view.setUint32(16, CHUNK_JSON, true)
    glb.set(jsonBytes, 20)
    for (let i = jsonBytes.byteLength; i < paddedJsonLen; i++) glb[20 + i] = 0x20

    if (paddedBinLen) {
      const binHeader = 20 + paddedJsonLen
      view.setUint32(binHeader, paddedBinLen, true)
      view.setUint32(binHeader + 4, CHUNK_BIN, true)
      glb.set(bin, binHeader + 8)
    }

    return { gltf, binary: bin, glb }
  }

  return {
    createNode,
    serializeObject,
    addSocketNodes,
    addWalkSurfaceNode,
    addJointAnimations,
    nodes,
    finalize
  }
}

/**
 * Export a single built KonstruktJS Structure (or WireRun) to a glTF 2.0 binary
 * (GLB) preserving PBR normal/roughness maps, `extras.konstrukt` metadata,
 * `CONNECTORS` socket nodes, `WALK_SURFACES` geometry, and joint animations.
 */
function safeDescribePlacement(plan) {
  if (!plan || !plan.kind || !Array.isArray(plan.parts)) return plan
  try {
    return { ...plan, ...describePlacement(plan) }
  } catch {
    return plan
  }
}

export async function exportStructureGltf(model, options = {}) {
  if (!model?.group?.isGroup || !model?.plan) {
    throw new TypeError('Supply a built Structure or WireRun from buildStructure/buildWireRun.')
  }
  const {
    includeWalkSurfaces = true,
    includeSockets = true,
    includeAnimations = true,
    includeParts = false,
    recipe
  } = options

  const builder = createGltfBuilder()
  const joints = describeJoints(model)
  const animatable = includeAnimations && joints.some(j => j.kind === 'hinge' || j.kind === 'slide')
  const planData = safeDescribePlacement(model.plan)

  let tempRig = null
  const namedNodeMap = new Map()
  try {
    const sourceGroup = animatable ? (tempRig = createRig(model)).group : model.group
    const rootIdx = builder.serializeObject(sourceGroup, namedNodeMap)
    builder.nodes[rootIdx].extras = {
      konstrukt: compactPlanExtras(planData, {
        recipe,
        stats: model.stats,
        bounds: model.bounds,
        joints,
        includeParts
      })
    }
    if (includeSockets) builder.addSocketNodes(rootIdx, planData.connectors)
    if (includeWalkSurfaces && planData.surfaces?.length) {
      builder.addWalkSurfaceNode(rootIdx, planData.surfaces, model.plan.kind)
    }
    if (animatable) {
      builder.addJointAnimations(`${model.plan.kind}:joints`, joints, namedNodeMap)
    }
    return await builder.finalize([rootIdx], {
      schemaVersion: '1.0.0',
      type: 'structure',
      kind: model.plan.kind
    })
  } finally {
    tempRig?.dispose()
  }
}

export async function exportStructureGlb(model, options = {}) {
  const { glb } = await exportStructureGltf(model, options)
  return glb
}

/**
 * Export an entire CompiledSite (from `compileSite`) to glTF 2.0 / GLB with
 * full node hierarchy, per-node `extras.konstrukt` metadata, instanced mesh
 * deduplication, sockets, walk surfaces, and joint animations.
 */
export async function exportSiteGltf(site, options = {}) {
  if (!site?.group?.isGroup || !(site?.nodes instanceof Map)) {
    throw new TypeError('Supply a CompiledSite returned by compileSite().')
  }
  const {
    includeWalkSurfaces = true,
    includeSockets = true,
    includeAnimations = true,
    includeParts = false,
    includeGraph = true
  } = options

  const builder = createGltfBuilder()
  const graph = site.graph
  const rootChildren = []
  const tempRigs = []

  try {
    for (const id of site.order) {
      const entry = site.nodes.get(id)
      if (!entry || !entry.group.visible) continue

      const namedNodeMap = new Map()
      if (entry.type === 'structure') {
        const joints = entry.rig?.rig?.joints ?? describeJoints(entry.model)
        const hasExistingAnimRig = entry.rig && (entry.rig.type === 'motion' || entry.rig.type === 'gate')
        const animatable = includeAnimations && joints.some(j => j.kind === 'hinge' || j.kind === 'slide')
        let exportGroup = entry.group
        if (animatable && !hasExistingAnimRig) {
          const rig = createRig(entry.model)
          tempRigs.push(rig)
          exportGroup = rig.group
        }
        const nodeIdx = builder.serializeObject(exportGroup, namedNodeMap)
        builder.nodes[nodeIdx].name = `node:${id}`
        const plan = entry.siteData ?? entry.model.plan
        builder.nodes[nodeIdx].extras = {
          konstrukt: compactPlanExtras(plan, {
            nodeId: id,
            recipe: entry.recipe,
            stats: entry.stats,
            bounds: entry.bounds,
            joints,
            includeParts
          })
        }
        if (includeSockets) builder.addSocketNodes(nodeIdx, plan.connectors)
        if (includeWalkSurfaces && plan.surfaces?.length) {
          builder.addWalkSurfaceNode(nodeIdx, plan.surfaces, id)
        }
        if (animatable) {
          builder.addJointAnimations(`${id}:joints`, joints, namedNodeMap)
        }
        rootChildren.push(nodeIdx)
      } else if (entry.type === 'instanced') {
        const nodeIdx = builder.serializeObject(entry.group, namedNodeMap)
        builder.nodes[nodeIdx].name = `node:${id}`
        builder.nodes[nodeIdx].extras = {
          konstrukt: {
            schemaVersion: '1.0.0',
            nodeId: id,
            type: 'instanced',
            kind: entry.kind,
            stats: entry.stats,
            bounds: roundBox(entry.bounds),
            instanceIds: [...entry.instances.keys()]
          }
        }
        for (const [instId, siteData] of entry.instances) {
          if (includeSockets && siteData.connectors?.length) {
            builder.addSocketNodes(nodeIdx, siteData.connectors.map(c => ({ ...c, id: `${instId}:${c.id}` })))
          }
          if (includeWalkSurfaces && siteData.surfaces?.length) {
            builder.addWalkSurfaceNode(nodeIdx, siteData.surfaces, `${id}:${instId}`)
          }
        }
        rootChildren.push(nodeIdx)
      } else if (entry.type === 'wireRun') {
        const nodeIdx = builder.serializeObject(entry.group, namedNodeMap)
        builder.nodes[nodeIdx].name = `node:${id}`
        builder.nodes[nodeIdx].extras = {
          konstrukt: {
            schemaVersion: '1.0.0',
            nodeId: id,
            kind: 'wireRun',
            stats: entry.stats,
            bounds: roundBox(entry.bounds),
            spans: entry.model.plan.spans?.length ?? 0
          }
        }
        rootChildren.push(nodeIdx)
      }
    }

    const rootDef = {
      name: site.group.name || 'site',
      children: rootChildren,
      extras: {
        konstrukt: {
          schemaVersion: '1.0.0',
          type: 'site',
          id: graph?.id ?? null,
          order: [...site.order],
          stats: site.diagnostics.stats,
          ...(includeGraph ? { graph } : {})
        }
      }
    }
    const pos = new Vector3()
    const quat = new Quaternion()
    const scale = new Vector3()
    site.group.matrix.decompose(pos, quat, scale)
    if (!isNearIdentityVec(pos, 0)) rootDef.translation = [pos.x, pos.y, pos.z]
    if (!isNearIdentityQuat(quat)) rootDef.rotation = [quat.x, quat.y, quat.z, quat.w]
    if (!isNearIdentityVec(scale, 1)) rootDef.scale = [scale.x, scale.y, scale.z]

    const rootIdx = builder.createNode(rootDef)
    return await builder.finalize([rootIdx], {
      schemaVersion: '1.0.0',
      type: 'site',
      id: graph?.id ?? null
    })
  } finally {
    for (const r of tempRigs) r.dispose()
  }
}

export async function exportSiteGlb(site, options = {}) {
  const { glb } = await exportSiteGltf(site, options)
  return glb
}
