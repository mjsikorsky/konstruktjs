import { exportStructureGlb } from '../src/exportGlb.js'

export async function exportGlb(build, options = {}) {
  const data = await exportStructureGlb(build, options)
  const url = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'konstrukt-' + (build.plan?.kind ?? build.group.name ?? 'structure') + '.glb'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
