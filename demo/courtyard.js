import * as T from 'three'
import { views as terraceViews, terracePlan, walkRoute, beds as terraceBeds } from './elbe.js'
import { bakeAmbient } from './ambient.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { buildStructure, createFinishes, createGateRig } from '../src/index.js'
import { loadPlants, plantModels, random } from './garden.js'

const V=T.Vector3
const params=new URLSearchParams(location.search)
const plate=params.has('plate')
const terraces=params.get('site')==='terrace'
if(terraces) {
  document.title='Elbe terrace · KonstruktJS'
  document.querySelector('output').textContent='Planting the upper terrace…'
  document.querySelector('canvas').setAttribute('aria-label','A stepped garden from the lane to a columned pavilion. Drag to orbit and scroll to zoom.')
}
const scene=new T.Scene()
const camera=new T.PerspectiveCamera(43,1,.04,110)
const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true})
const controls=new OrbitControls(camera,renderer.domElement)
controls.minDistance=.35
controls.maxDistance=28
controls.maxPolarAngle=Math.PI*(terraces?.68:.499)
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFShadowMap
renderer.shadowMap.autoUpdate=false
renderer.shadowMap.needsUpdate=true
scene.background=new T.Color(0xe5edeb)
scene.fog=new T.FogExp2(0xfbead2,terraces?.016:.022)
const sun=new T.DirectionalLight(0xffe3b9,3.42)
sun.position.set(-7,10,7)
sun.castShadow=true
sun.shadow.mapSize.set(2048,2048)
Object.assign(sun.shadow.camera,{left:-10,right:10,bottom:-9,top:9,near:.2,far:36})
if(terraces) {
  sun.position.set(-11,18,12)
  sun.shadow.mapSize.setScalar(innerWidth<680?2048:Math.min(4096,renderer.capabilities.maxTextureSize))
  Object.assign(sun.shadow.camera,{left:-14,right:14,bottom:-14,top:14,near:.2,far:52})
}
sun.shadow.camera.updateProjectionMatrix()
sun.shadow.normalBias=.009
sun.shadow.bias=-.00015
sun.shadow.radius=3
scene.add(sun,new T.HemisphereLight(0xdfeaff,0xd4b586,1.42))
const rand=random(149)
function moss() {
  const size=512,pixels=new Uint8Array(size*size*4),noise=random(73)
  for(let i=0;i<size*size;i++) {
    const x=(i%size)*Math.PI*2/size,z=Math.floor(i/size)*Math.PI*2/size
    const base=154+9*Math.sin(x*3+2*Math.sin(z*4))+7*Math.sin(z*10+x*2)+
      9*Math.sin(z*38+6*Math.cos(x*17))+143*(noise()-.5)
    pixels.set([base,base,base*.86,255],i*4)
  }
  const map=new T.DataTexture(pixels,size,size)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.repeat.set(19,19)
  map.generateMipmaps=true
  map.minFilter=T.LinearMipmapLinearFilter
  map.magFilter=T.LinearFilter
  map.needsUpdate=true
  return map
}
const site=terraces?terracePlan():null
const lawn=new T.PlaneGeometry(90,90,160,terraces?900:160).rotateX(-Math.PI/2)
const greens=[]
for(let i=0;i<lawn.attributes.position.count;i++){
  const p=lawn.attributes.position,x=p.getX(i),z=p.getZ(i)
  if(terraces)p.setY(i,site.ground(x,z))
  const n=.78+.12*Math.sin(z*.84+Math.cos(x*1.6))+.10*Math.cos(x*.94+Math.sin(z*.58))
  greens.push(n,n,n*.96)
}
if(terraces)lawn.computeVertexNormals()
lawn.setAttribute('color',new T.Float32BufferAttribute(greens,3))
const ground=new T.Mesh(lawn,new T.MeshStandardMaterial({color:0x809747,roughness:1,map:moss(),vertexColors:true}))
ground.position.y=-.008
ground.receiveShadow=true
scene.add(ground)

// Every route shares the same world coordinates. Change the run of one path
// and rebuild its group without reauthoring the rest of the garden.
const finishes=createFinishes()
const structures=site?.structures??[]
function place(kind,points,options) {
  const model=buildStructure(kind,points.map(([x,z])=>({x,z})),options)
  finishes.apply(model.group,{stone:0xf4e8d6})
  scene.add(model.group)
  structures.push(model)
  return model
}
let stones
if(terraces){
  for(const s of structures){
    finishes.apply(s.group,{stone:0xf8efdf})
    scene.add(s.group)
  }
} else {
place('pergola',[[-3.9,0],[3.9,0]],{width:2.8,spacing:.52,trellisHeight:1.2})
place('paving',[[-11,0],[15,0]],{width:1.95,slabLength:.76,rows:4,gap:.016})
place('wall',[[6.2,-6.5],[6.2,6.5]],{width:.48,height:3.25,openingWidth:2.2,courseHeight:.24,blockLength:.64})
place('picket',[[-5.7,-8],[-5.7,8]],{height:1.08,bay:2,openings:[{atM:8,widthM:2.25}]})
place('edging',[[-5.5,2.1],[-3,2.4],[.4,2.25],[3.4,2.7],[5.85,2.85]],{width:.14,height:.14,blockLength:.54})
place('post-rail',[[-5.5,-5.7],[5.5,-5.7]],{height:1.2,rows:3,bay:2.2})
stones=place('stepping',[[-4,3.65],[-1.3,3.35],[1,3.9],[4.9,4.1]],{spacing:.8,width:1.05,seed:4})
for (const sign of [-1,1]) {
  place('hedge',[[7,sign*2.7],[10,sign*1.95],[13,sign*2.4]],{height:.93,width:.85,species:'yew'})
}

}
const plants=new Map()
const dummy=new T.Object3D()
function plant(name,x,z,scale,rotation=rand()*6.283,base=0) {
  if(!plants.has(name))plants.set(name,[])
  dummy.position.set(x,base-.01,z)
  dummy.rotation.y=rotation
  dummy.scale.setScalar(scale)
  dummy.updateMatrix()
  plants.get(name).push(dummy.matrix.clone())
}
function beds(){
  for(let i=0;i<8700;i++){
    const x=rand()*17-9,z=rand()*12-6,side=Math.abs(z)
    if(side<1 || Math.abs(x-6.2)<.29 || (z>2.8&&z<4.6))continue
    const inside=x>-5.55&&x<5.9
    const size=.75+.35*Math.sin(x*3+z)+rand()*.65
    plant('lawn',x,z,size*1.65)
    const bed=side<2.1&&inside
    if(i%3===0 && (side>1.17&&bed||side>4.65||!inside))plant('meadow',x,z,size*.92)
    if(bed&&i%13===0&&side>1.4)plant(i%2?'poppy':'oxeyeDaisy',x,z,.77+rand()*.55)
    if(bed&&i%5===0&&side>1.13)plant(i%2?'cornflower':'oxeyeDaisy',x,z,.55+rand()*.62)
    if(bed&&i%30===0&&side>1.26)plant('lavender',x,z,.85+rand()*.52)
    if(z< -4.6&&i%151===0)plant('bracken',x,z,.7+rand()*.64)
  }
  for(let i=0;i<4600;i++){
    const x=rand()*14-7,z=rand()*4.1+2.55
    if(stones.plan.parts.some(p=>x>=p.bounds.min.x&&x<=p.bounds.max.x&&z>=p.bounds.min.z&&z<=p.bounds.max.z))continue
    plant('lawn',x,z,.44+rand()*.63)
  }
  for(const x of [-3.9,-1.3,1.3,3.9]) {
    plant('shrubRose',x+.16,1.81,1.17)
    plant('shrubRose',x-.15,-1.95,1.32)
    plant('climbingRose',x,-1.22,.96,0)
    if(x> -3)plant('climbingRose',x+.05,1.275,x===1.3?.83:.92,Math.PI)
    if(x===-3.9||x===1.3)plant('climbingRose',x-.025,1.508,x===1.3?.96:.89,0)
  }
  for(const z of [-4.6,-2.62,1.5,3.25,4.68]){
    plant('climbingRose',5.87,z,1.1,-Math.PI/2)
    plant('shrubRose',5.53,z,1.31)
  }
  for(const x of [-4.85,-2.55,-.25,2.53,4.62]){
    plant('lavender',x,1.4,1.36)
    plant('lavender',x,-1.13,1.24)
  }
  for(let i=0;i<42;i++){
    const x=6.85+rand()*6.45,z=(i%2?1:-1)*(1.2+rand()*.36)
    plant(i%5?'lavender':'shrubRose',x,z,.8+rand()*.56)
  }
}

function placeBeds(){
  if(terraces)terraceBeds(site,plant,rand)
  else beds()
  const material=new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.92,vertexColors:true})
  for(const [name,poses] of plants){
    const m=new T.InstancedMesh(plantModels.get(name),material,poses.length)
    poses.forEach((p,i)=>m.setMatrixAt(i,p))
    m.castShadow=name!=='lawn'
    m.receiveShadow=true
    scene.add(m)
  }
}

// A distant windbreak. Each tree forks into primary boughs and sprays of leaf clusters.
function leavesMap(){
  const c=document.createElement('canvas')
  c.width=c.height=256
  const p=c.getContext('2d')
  for(let k=0;k<110;k++){
    const theta=rand()*6.28,r=Math.sqrt(rand())*94
    const x=128+r*Math.cos(theta),y=128+r*Math.sin(theta)
    const value=55+rand()*75+(210-y)*.38
    for(let i=0;i<24;i++){
      const delta=rand()*6.28,d=rand()*24
      const light=Math.min(255,value+rand()*66)
      p.fillStyle='rgb('+light+','+light+','+light+')'
      p.beginPath()
      p.ellipse(x+d*Math.cos(delta),y+d*Math.sin(delta),rand()*4+2,rand()*1.7+1,delta,0,6.29)
      p.fill()
    }
  }
  const map=new T.CanvasTexture(c)
  map.colorSpace=T.SRGBColorSpace
  return map
}
function windbreak(){
  const branches=[], leaves=[]
  const up=new V(0,1,0)
  function grow(base,axis,radius,level) {
    const end=base.clone().add(axis)
    dummy.position.lerpVectors(base,end,.5)
    dummy.quaternion.setFromUnitVectors(up,axis.clone().normalize())
    dummy.scale.set(radius,axis.length(),radius)
    dummy.updateMatrix()
    branches.push(dummy.matrix.clone())
    if(level>0) {
      const start=rand()*6.28
      for(let j=0;j<4;j++) {
        const a=start+1.57*j+rand()*.57
        const reach=axis.length()*(.32+.25*rand())
        const shoot=new V(Math.cos(a)*reach,axis.length()*(.27+.54*rand()),Math.sin(a)*reach)
        shoot.addScaledVector(axis,.23)
        grow(base.clone().lerp(end,.58+rand()*.42),shoot,radius*.48,level-1)
      }
    } else {
      for(let j=0;j<9;j++){
        const s=.6+rand()*.84
        dummy.position.copy(end).add(new V(rand()-.5,rand()-.5,rand()-.5).multiplyScalar(2.15))
        dummy.scale.set(s*2.22,s*(1.15+.95*rand()),1)
        dummy.rotation.set(rand()*.9-.45,rand()*6.28,rand()*.48-.24)
        dummy.updateMatrix()
        leaves.push([dummy.matrix.clone(),new T.Color(0x3e581d).lerp(new T.Color(0xb7bd54),rand())])
      }
    }
  }
  for(let i=0;i<36;i++) {
    const a=6.28*i/36,r=17+rand()*6
    grow(new V(Math.cos(a+.05)*r,-.15,Math.sin(a+.05)*r*.87),new V(rand()-.5,2.7+rand()*3.1,rand()-.5),.18+rand()*.22,2)
  }
  for(let i=0;i<500;i++){
    const a=rand()*6.28,r=16.8+rand()*10, h=rand()*4.56
    dummy.position.set(Math.sin(a)*r,h*.52,Math.cos(a)*r*.8)
    dummy.rotation.set(0,a,0)
    dummy.scale.set(3.2+rand()*4,h+2.4,1)
    dummy.updateMatrix()
    leaves.push([dummy.matrix.clone(),new T.Color(0x324619).lerp(new T.Color(0x94a544),rand())])
  }
  const trunk=new T.InstancedMesh(new T.CylinderGeometry(.54,1,1,7),new T.MeshStandardMaterial({color:0x604731}),branches.length)
  const crown=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:leavesMap(),side:T.DoubleSide,alphaTest:.36}),leaves.length)
  branches.forEach((m,i)=>trunk.setMatrixAt(i,m))
  leaves.forEach(([m,c],i)=>{crown.setMatrixAt(i,m);crown.setColorAt(i,c)})
  scene.add(trunk,crown)
}

const shots=terraces?terraceViews:{
  walk:['Rose walk',[-5.42,1.05,.14],[.6,1.53,0],58],
  arbor:['Pergola',[-4.15,2.1,6.54],[.02,1.33,.1],44],
  arch:['Arch',[2.1,1.22,.19],[6.2,1.46,0],51],
  joint:['Joinery',[-5.32,3.75,-2.61],[-3.71,2.35,-1.23],42],
  site:['Site',[-6.3,10.2,7.86],[0,.65,0],53]
}
let pending=false,last=-Infinity,frames=0
const route=site&&walkRoute(site)
let tour,time=0,walking=false
function pause(reset=false) {
  if(!tour)return
  walking=false
  if(reset)time=0
  tour.setAttribute('aria-pressed','false')
  tour.textContent=time?'▶ Resume':'▶ Walk'
}
let portalRig
function swing(progress) {
  if(!portalRig)return
  const angle=90*progress
  if(portalRig.leaves[0].angle===angle)return
  portalRig.setAngles(angle)
  renderer.shadowMap.needsUpdate=true
}
function follow(dt){
  time=Math.min(route.duration,time+dt)
  const {eye,look,gate}=route.pose(time)
  swing(gate)
  camera.position.fromArray(eye)
  controls.target.fromArray(look)
  camera.lookAt(controls.target)
  linkModel(eye[2]>2.5?'gardenPortal':eye[2]>-3.1?'terraceStairs':'rotunda')
  if(time===route.duration)pause(true)
}
function draw(now) {
  if(now-last<33)return requestAnimationFrame(draw)
  if(walking)follow(Math.min(.08,(now-last)/1000))
  last=now;pending=false
  renderer.render(scene,camera)
  if(walking)invalidate()
  document.body.dataset.frames=++frames
}
function invalidate(){if(!pending)requestAnimationFrame(draw);pending=true}
function linkModel(kind) {
  const link=document.querySelector('#openModel')
  if(link&&kind&&link.dataset.kind!==kind) {
    link.dataset.kind=kind
    link.href='./index.html?kind='+kind+'&recipe='+encodeURIComponent(JSON.stringify(site.recipes[kind]))
    link.textContent='Edit '+({terraceStairs:'stairs',gardenPortal:'portal',rotunda:'rotunda',arcade:'arcade',balustrade:'balustrade',vineyardWall:'wall'}[kind])+' ↗'
  }
}

function view(id) {
  pause(true)
  swing(1)
  const [,eye,look,fov,kind]=shots[id]
  linkModel(kind)
  controls.target.fromArray(look)
  camera.position.fromArray(eye)
  if(terraces&&camera.aspect<.82) {
    if(id==='walk') {
      camera.position.set(1.2,1.67,4.18)
      controls.target.set(0,2.4,-3.3)
    }
    if(id==='temple')camera.position.set(5.5,3.3,-1.05)
    if(id==='lane')camera.position.set(-2.2,1.48,10.38)
    if(id==='site')camera.position.set(2.1,14.4,16)
  }
  camera.fov=Math.min(77,fov*Math.max(1,Math.min(1.7,.92/camera.aspect)))
  camera.updateProjectionMatrix()
  controls.update()
  for (const btn of document.querySelectorAll('button[data-id]'))btn.setAttribute('aria-pressed',String(btn.dataset.id===id))
  invalidate()
}
async function init(){
  await loadPlants()
  placeBeds()
  if(terraces) {
    const {grove}=await import('./grove.js')
    grove(scene,site.ground,[[-5.9,1.24,.82],[7.75,-.38,.79],[-11.75,11.44,.95],[11.52,10.92,.86],[-6.6,-14.5,.87],[6.4,-13.65,.91]])
    if(!plate) {
      const link=document.createElement('a')
      link.id='openModel'
      document.body.append(link)
    }
  } else windbreak()
  if(!params.has('flat'))bakeAmbient(scene,structures,site?.ground)
  if(terraces&&(!plate||params.has('movie'))) {
    portalRig=createGateRig(site.gate)
    site.gate.group.removeFromParent()
    scene.add(portalRig.group)
  }
  const nav=document.querySelector('nav')
  if(route&&!plate){
    nav.className='terrace'
    tour=document.createElement('button')
    nav.append(tour)
    tour.id='walkPath'
    pause(true)
    tour.onclick=()=>{
      if(walking)return pause()
      for(const b of nav.querySelectorAll('[data-id]'))b.setAttribute('aria-pressed','false')
      walking=true
      tour.setAttribute('aria-pressed','true')
      tour.textContent='Ⅱ Pause'
      camera.fov=camera.aspect<.86?76:62
      camera.updateProjectionMatrix()
      last=performance.now()
      invalidate()
    }
    controls.addEventListener('start',()=>pause(true))
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&walking)pause()})
  }
  for(const [id,[label]] of Object.entries(shots)){
    const btn=document.createElement('button')
    btn.textContent=label
    btn.dataset.id=id
    btn.onclick=()=>{
      view(id)
      if(!plate){
        params.set('view',id)
        try{history.replaceState(null,'','?'+params)}catch{}
        btn.scrollIntoView({block:'nearest',inline:'nearest'})
      }
    }
    nav.append(btn)
  }
  document.querySelector('output').remove()
  if(plate){
    if(terraces&&params.has('movie'))window.takeGarden=({eye,focus,fov,gate=1})=>{
      swing(gate)
      camera.position.fromArray(eye)
      camera.lookAt(...focus)
      camera.fov=fov
      camera.updateProjectionMatrix()
      renderer.render(scene,camera)
      return renderer.domElement
    }
    // Off-axis lens samples for reproducible stills, only requested by tools/gallery.
    window.still=async(id,samples)=>{
      const [,eye,look]=shots[id]
      const original=new V(...eye), light=sun.position.clone()
      const focus=original.distanceTo(new V(...look))*(id==='walk'?.57:.94)
      const width=renderer.domElement.width,height=renderer.domElement.height
      const result=document.createElement('canvas')
      result.width=width;result.height=height
      const ctx=result.getContext('2d',{alpha:false})
      const axis=new V(1,0,0).applyQuaternion(camera.quaternion)
      const up=new V(0,1,0).applyQuaternion(camera.quaternion)
      const pixels=height/(2*focus*Math.tan(camera.fov*Math.PI/360))
      const jitter=random(1201)
      for(let i=0;i<samples;i++){
        const a=i*2.39996323,r=Math.sqrt((i+.5)/samples)*(id==='site'?.045:id==='joint'?.011:id==='walk'?.011:.022)
        const x=Math.cos(a)*r, y=Math.sin(a)*r
        camera.position.copy(original).addScaledVector(axis,x).addScaledVector(up,y)
        camera.setViewOffset(width,height,jitter()-.5-x*pixels,jitter()-.5+y*pixels,width,height)
        sun.position.copy(light).add(new V(jitter()-.5,jitter()-.5,jitter()-.5).multiplyScalar(.29))
        renderer.shadowMap.needsUpdate=true
        renderer.render(scene,camera)
        ctx.globalAlpha=1/(i+1)
        ctx.drawImage(renderer.domElement,0,0)
        await new Promise(resolve=>setTimeout(resolve,34))
      }
      camera.position.copy(original)
      camera.clearViewOffset()
      sun.position.copy(light)
      renderer.shadowMap.needsUpdate=true
      return result.toDataURL('image/png').split(',')[1]
    }
    nav.remove()
    document.querySelector('a').remove()
    window.shot=view
  }
  controls.addEventListener('change',invalidate)
  function resize(){
    renderer.setPixelRatio(Math.min(1.5,devicePixelRatio))
    renderer.setSize(innerWidth,innerHeight,false)
    camera.aspect=innerWidth/innerHeight
    if(walking||time){camera.updateProjectionMatrix();invalidate();return}
    const id=document.querySelector('[aria-pressed=true]')?.dataset.id??params.get('view')
    view(Object.hasOwn(shots,id)?id:'walk')
  }
  window.addEventListener('resize',resize)
  resize()
}
init().catch(error=>{document.querySelector('output').textContent=error.message;console.error(error)})
