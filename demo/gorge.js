import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createFinishes, createWetness } from '../src/index.js'
import { bankGeometry, crossing, checkDetail } from './gorge-site.js'
import { bed, createRiver } from './gorge-river.js'
import { landscape, woodland } from './gorge-land.js'
import { bakeAmbient } from './ambient.js'
import { pierMotion } from './refit.js'

const V=T.Vector3, $=id=>document.getElementById(id)
const {clamp,lerp}=T.MathUtils
const params=new URLSearchParams(location.search), canvas=document.querySelector('canvas')
const seed=Number(params.get('seed'))>>>0||7
if(params.has('plate'))document.body.classList.add('plate')
const setPressed=(e,v)=>e.setAttribute('aria-pressed',String(v))

function cliffs() {
  try {
    const worker=new Worker(new URL('./gorge-worker.js',import.meta.url),{type:'module'})
    const load=quality=>new Promise((resolve,reject)=>{
      worker.onmessage=({data})=>data.error?reject(new Error(data.error)):resolve(data.banks)
      worker.onerror=e=>reject(new Error(e.message||'Cannot load the cliff worker.'))
      worker.postMessage({seed,quality})
    })
    return {load,dispose:()=>worker.terminate()}
  } catch {
    const mod=import('./gorge-worker.js')
    const load=async quality=>(await mod).compileBanks(seed,quality)
    return {load,dispose:()=>{}}
  }
}

function survey(site) {
  const group=new T.Group()
  group.visible=false
  const meshOf=({positions,indices},color,wireframe,opacity)=>{
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.BufferAttribute(positions,3))
    g.setIndex(new T.BufferAttribute(indices,1))
    const m=new T.Mesh(g,new T.MeshBasicMaterial({color,transparent:true,opacity,wireframe,
      depthWrite:false,depthTest:wireframe,side:T.DoubleSide,forceSinglePass:true}))
    m.renderOrder=wireframe?1:3
    m.position.y=wireframe?.045:.03
    group.add(m)
    return m
  }
  for(const collider of site.meshes)meshOf(collider,0xa5dbff,true,.47)
  for(const [id,collider] of site.colliders){
    const m=meshOf(collider,0x24f0bd,false,.69)
    if(id==='bridge') {
      const underside=site.walk.sample(0,-4.4).floorY-.1
      m.onBeforeRender=(_renderer,_scene,camera)=>{m.material.opacity=camera.position.y<underside?.23:.69}
    }
  }
  const feet=site.builds.filter(b=>site.colliders.has('pier')||b!==site.pier&&b!==site.shelter)
    .flatMap(b=>b.plan.footings??[])
  $('contacts').textContent=feet.length+' footing contacts'
  const points=new T.InstancedMesh(new T.SphereGeometry(.082,10,7),new T.MeshBasicMaterial({
    color:0xffbd3d,transparent:true,opacity:1,depthTest:false,depthWrite:false}),feet.length)
  for(const [i,{position:{x,y,z}}] of feet.entries())points.setMatrixAt(i,new T.Matrix4().makeTranslation(x,y,z))
  points.renderOrder=5
  group.add(points)
  return group
}

function trails({pier}) {
  const middle=(a,b)=>new V((a.x+b.x)*.5,0,(a.z+b.z)*.5)
  const walk=pier.plan.surfaces.map(({points:p})=>middle(p[0],p[3]))
  walk.push(new V(-1.38,0,2.91),new V(.83,0,2.91))
  const line=points=>new T.CatmullRomCurve3(points,false,'centripetal')
  return {
    bridge:line([new V(-9.85,0,-4.4),new V(0,0,-4.4),new V(9.54,0,-4.4)]),
    pier:line(walk),
    river:line([new V(9.14,0,4.42),new V(6.6,0,4.75),new V(4.44,0,4.96),new V(3.21,0,3.28),
      new V(2.84,0,.4),new V(1.15,0,-2.07),new V(0,0,-4.4),new V(-.84,0,-7.3),new V(-.89,0,-9.6)])
  }
}

async function start(){
  const job=cliffs()
  const first=job.load('preview')
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(42,1,.04,110)
  const renderer=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'})
  renderer.toneMapping=T.NeutralToneMapping
  renderer.toneMappingExposure=1.02
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
  renderer.info.autoReset=false
  scene.background=new T.Color(0xdff0fa)
  scene.fog=new T.Fog(0xd4e1dd,15.5,50)
  const sun=new T.DirectionalLight(0xffebcc,3.64)
  sun.position.set(-6,21,15)
  sun.castShadow=true
  sun.shadow.mapSize.setScalar(Math.min(renderer.capabilities.maxTextureSize,innerWidth<740?2048:4096))
  Object.assign(sun.shadow.camera,{left:-16,right:16,bottom:-14,top:14,near:.25,far:58})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias=.016
  sun.shadow.bias=-.00015
  sun.shadow.radius=3
  scene.add(sun,new T.HemisphereLight(0xdcecff,0xe4c49e,1.82))
  const controls=new OrbitControls(camera,canvas)
  controls.minDistance=.7;controls.maxDistance=32
  controls.maxPolarAngle=Math.PI*.499
  controls.enablePan=false
  const preview=await first
  const base=preview.map(bankGeometry)
  const datum=n=>clamp(Math.round((Number(n)||0)*100)/100,-1.7,1.85)
  const site=crossing(base,datum(params.get('design')))
  const {world,rocks}=landscape(scene,base)
  const finishes=createFinishes()
  const built=new T.Group()
  const spanModels=site.builds.filter(s=>s!==site.pier&&s!==site.shelter)
  for(const s of spanModels)built.add(finishes.apply(s.group,{wood:0xf9e1c4}))
  world.add(built)
  const ao=params.has('flat')?null:bakeAmbient(built,spanModels,bed)
  const damp=createWetness(world,0,{band:.32})
  function dressPier({pier,shelter}){
    const lower=[pier,shelter], group=new T.Group()
    for(const s of lower)group.add(finishes.apply(s.group,{wood:0xf9e1c4}))
    const ao=params.has('flat')?null:bakeAmbient(group,lower,bed,{size:new V(120,72,64),origin:new V(-13,-3.6,-.6)})
    const coating=createWetness(group,site.level,{band:.32})
    return {group,coating,dispose(){
      group.removeFromParent()
      coating.dispose()
      ao?.dispose()
    }}
  }
  let shore=dressPier(site),overlay=survey(site),work=null
  scene.add(shore.group,overlay)
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  $('status').querySelector('span').textContent='Planting the banks…'
  await woodland(scene,site)
  const water=createRiver(renderer,scene,camera,sun,params.get('debug'))
  const routes=trails(site)
  const views={
    gorge:['Sandstone Gorge',[-6,5.3,15.2],[1,1.94,-1.7],48],
    bridge:['The high crossing',[-6.93,6.57,-4.12],[2.5,5.39,-4.51],58],
    pier:['The river pavilion',[-7.45,3.18,6.68],[-1.96,1.65,2.51],53],
    river:['At the waterline',[3.6,.89,6.82],[-1.46,1.71,1.88],57],
    above:['Two river paths',[1.1,22.94,3.26],[0,1.05,-1.47],48]
  }
  const portrait={
    gorge:[[-4.7,6.85,18.75],[.56,1.05,-.95],65],
    pier:[[-6.66,3.25,5.9],[-.92,1.73,2.62],73],
    river:[[3.26,1.13,7.78],[-.52,1.73,1.95],73],
    above:[[1.1,30.2,2.86],[0,1.05,-1.45],72]
  }
  const buttons=[...document.querySelectorAll('[data-view]')]
  let view='gorge',route='bridge',layer='',pose=false,playing=false,flow=false,fine,quality='preview'
  let dirty=true,queued=false,stopped=false,frames=0,seconds=1.8,before=-Infinity,previous=null
  let feet,eye,selected,travel=0,manual=0,inspect=false
  const snap=new V(),aim=new V()
  const caption=$('walk').querySelector('span')
  const diag={seed,preview:preview.map(b=>b.metrics),site,renderer,water,
    stats:()=>({frames,quality,seconds,travel,view,layer,playing,flow,selected,...water.stats(),
      assembly:work&&{phase:work.motion.phase,placed:work.motion.placed,total:work.motion.total}})}
  const actions={bridge:'Walk the bridge',pier:'Walk the pier',river:'Enter the river'}
  if(params.has('qa'))window.gorge=Object.assign(diag,{camera,controls,scene,schedule,sun,rocks,views})
  const labels={walk:'Walking',wade:'Wading',swim:'Swimming'}
  function schedule(full=true) {
    dirty||=full
    if(!queued&&!stopped&&!document.hidden){queued=true;requestAnimationFrame(frame)}
  }
  function report(probe) {
    selected=probe
    const here=pose||layer?labels[probe.mode]:view==='river'?'Riverbed':view==='bridge'?'Bridge':'Pier deck'
    $('state').textContent=here
    $('state').dataset.mode=probe.mode
    const dy=probe.floorY-site.level
    $('reading').textContent=Math.abs(dy).toFixed(2)+' m '+(dy<0?(pose||layer?'deep':'under'):'clear')
  }
  function readStation(){
    if(pose)return
    if(view==='river')report(site.walk.sample(3.6,6.82))
    else if(view==='bridge')report(site.walk.sample(0,-4.4,layer==='under'?site.level:undefined))
    else if(work){
      selected=site.walk.sample(-1.47,2.91)
      $('state').textContent='Pier closed'
      $('state').dataset.mode='wade'
      $('reading').textContent='Refitting'
    }else report(site.walk.sample(-1.47,2.91))
  }
  function move(dt=0,cut=false){
    const curve=routes[route],length=curve.getLength()
    const from=travel
    const speed=selected?.mode==='swim'?1.38:1.55
    travel=clamp(travel+dt*(manual||Number(playing))*speed,0,length)
    const t=travel/length
    curve.getPointAt(t,snap)
    const result=site.walk.sample(snap.x,snap.z,feet)
    if(result.blocked&&!cut) {
      travel=from
      manual=0
      play(false)
      $('state').textContent='Path blocked'
      return
    }
    feet=result.floorY
    report(result)
    const standing=Math.max(feet+1.52,site.level+.28)
    eye=cut||eye===undefined?standing:lerp(eye,standing,1-Math.exp(-dt*12))
    snap.y=Math.max(eye,site.level+.19)
    const ahead=curve.getPointAt(Math.min(1,t+2.6/length),aim)
    const along=curve.getTangentAt(t)
    if(travel>length-2.6)ahead.addScaledVector(along,travel-length+2.6)
    if(route==='river') {
      const under=T.MathUtils.smoothstep(-snap.z,-1.7,8)
      aim.set(-.42,site.level+1.22+under*2.35,2.54-under*3.04)
    } else {
      const next=site.walk.sample(ahead.x,ahead.z)
      const y=lerp(standing,Math.max(next.floorY+1.52,site.level+.28),clamp((length-travel)/2.6,0,1))
      aim.y=clamp(y,eye-.55,eye+.5)-.39
    }
    camera.position.copy(snap)
    camera.lookAt(aim)
    controls.target.copy(aim)
    dirty=true
    if(travel===length&&playing)play(false)
  }
  function follow(){
    if(work&&route==='pier')finishRefit()
    if(pose)return
    if(layer){layer='';$('layer').textContent='Below the bridge ↓';locationBar()}
    pose=true;feet=eye=undefined
    camera.fov=innerWidth<660?72:62;camera.updateProjectionMatrix()
    controls.enabled=false
    $('title').textContent=route==='bridge'?'Across the span':route==='pier'?'Down the pier':'Into the current'
    move(0,true)
  }
  function play(value) {
    playing=value
    if(value) {
      if(travel>=routes[route].getLength()-1e-5){travel=0;pose=false}
      follow()
    }
    setPressed($('walk'),value)
    caption.textContent=value?'Pause':pose&&travel<routes[route].getLength()?'Continue':actions[route]
    if(pose&&!value)controls.enabled=true
    else if(value)controls.enabled=false
    schedule()
  }
  function bookmark(){
    const lower=camera.aspect<.82?[4,site.level+3.1,-3.23]:[3.6,site.level+2.95,-1.34]
    const paired=layer==='under'?[[0,site.level+.31,-4.4],lower,88]:
      layer==='deck'?[[0,site.walk.sample(0,-4.4).floorY+1.55,-4.4],[7,6.17,-4.4],59]:null
    const [eye0,target,fov]=paired??(camera.aspect<.82&&portrait[view]?portrait[view]:views[view].slice(1))
    camera.position.fromArray(eye0)
    if(view==='river')camera.position.y+=site.level
    controls.target.fromArray(target)
    controls.maxPolarAngle=layer==='under'||view==='river'?Math.PI*.77:Math.PI*.499
    controls.enabled=true
    camera.fov=fov;camera.updateProjectionMatrix()
    camera.lookAt(controls.target)
    controls.update()
    if(paired){
      camera.position.fromArray(eye0)
      camera.lookAt(controls.target)
    }
    readStation()
    schedule()
  }
  function locationBar(){
    params.set('view',view)
    if(layer)params.set('layer',layer)
    else params.delete('layer')
    if(site.level)params.set('level',site.level)
    else params.delete('level')
    if(site.design)params.set('design',site.design)
    else params.delete('design')
    if(inspect)params.set('survey','')
    else params.delete('survey')
    try{history.replaceState(null,'','?'+params)}catch{}
  }
  function select(id,side=''){
    view=id
    refitButton()
    layer=id==='bridge'&&['deck','under'].includes(side)?side:''
    $('layer').textContent=layer==='under'?'On the bridge ↑':'Below the bridge ↓'
    route=layer==='under'?'river':id==='pier'||id==='river'?id:'bridge'
    pose=false;travel=0;manual=0
    play(false)
    $('title').textContent=layer==='under'?'Under the span':layer==='deck'?'On the bridge':views[view][0]
    buttons.forEach((b,i)=>{
      const active=b.dataset.view===view
      setPressed(b,active)
      if(active)$('count').textContent='0'+(i+1)+' / 05'
    })
    bookmark()
    locationBar()
  }
  function level(y) {
    site.setLevel(y)
    damp.update(y)
    shore.coating.update(y)
    if(work&&work.appearance!==shore)work.appearance.coating.update(y)
    refitButton()
    $('stage').value=y
    $('stage').style.setProperty('--fraction',(y+1.7)/3.55*100+'%')
    $('value').textContent=(y>0?'+':'')+y.toFixed(2)+' m'
    if(pose)move(0,true)
    else if(view==='river'||layer)bookmark()
    else readStation()
    schedule()
  }
  function refitButton(){
    const changed=site.design!==site.level
    $('refit').hidden=!!work||(!changed&&(reduced.matches||view==='bridge'))
    $('refit').querySelector('span').textContent=changed?'Refit pier':'Rebuild pier'
    $('refit').title=changed?'Rebuild at this river level':'Replay the pier and pavilion assembly'
    $('construction').hidden=!work
  }
  function refreshSurvey(){
    overlay.removeFromParent()
    overlay.children.forEach(m=>{m.geometry.dispose();m.material.dispose();if(m.isInstancedMesh)m.dispose()})
    overlay=survey(site)
    scene.add(overlay)
    overlay.visible=inspect
  }
  function finishRefit(){
    const {motion,next,appearance}=work
    const focus=document.activeElement===$('skip')
    work=null
    motion?.dispose()
    if(shore!==appearance){
      shore.dispose()
      shore=appearance
      scene.add(shore.group)
    }
    site.installPier(next)
    shore.group.visible=true
    refreshSurvey()
    routes.pier=trails(site).pier
    renderer.shadowMap.needsUpdate=true
    if(route==='pier')feet=undefined
    level(site.level)
    locationBar()
    if(focus)($('refit').hidden?$('walk'):$('refit')).focus({preventScroll:true})
  }
  function advanceRefit(dt){
    const {motion}=work
    if(motion.advance(dt)){finishRefit();return}
    if($('phase').textContent!==motion.phase)$('phase').textContent=motion.phase
    const text=motion.placed+' / '+motion.total
    if($('members').textContent!==text)$('members').textContent=text
    $('construction').style.setProperty('--placed',motion.placed/motion.total)
    renderer.shadowMap.needsUpdate=true
    dirty=true
  }
  function refit(instant=false) {
    if(work||(instant&&site.design===site.level))return
    if(!instant&&(pose||view==='bridge'))select('gorge')
    // Keep the requested design elevation even if the user moves the water
    // slider mid-build. Only the two finished decks enter the walk surface.
    const next=site.design===site.level?site:site.planPier()
    const appearance=next===site?shore:dressPier(next)
    const motion=instant||reduced.matches?null:pierMotion(site,next)
    work={next,appearance,motion}
    if(!motion){finishRefit();return}
    site.closePier()
    refreshSurvey()
    shore.group.visible=false
    scene.add(motion.group)
    const focus=document.activeElement===$('refit')
    refitButton()
    if(focus)$('skip').focus({preventScroll:true})
    advanceRefit(0)
    readStation()
    schedule()
  }
  function surveyMode(on){
    inspect=on
    overlay.visible=on
    $('legend').hidden=!on
    setPressed($('survey'),on)
    schedule()
  }
  function detail(key){
    if(key==='fine'&&!fine)return
    quality=key
    const high=quality==='fine'
    rocks.forEach((rock,i)=>{rock.geometry=(high?fine:base)[i]})
    $('detail').querySelector('b').textContent=high?'Fine':'Preview'
    setPressed($('detail'),high)
    renderer.shadowMap.needsUpdate=true
    document.body.dataset.quality=quality
    schedule()
  }
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight
    camera.aspect=w/h
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(1.65,devicePixelRatio,Math.sqrt(2350000/(w*h))))
    renderer.setSize(w,h,false)
    if(!pose)bookmark()
    schedule()
  }
  function frame(time){
    queued=false
    if(document.hidden||stopped||(!dirty&&!playing&&!manual&&!flow&&!work)){
      previous=null
      return
    }
    if(time-before<1000/30-.6){schedule(false);return}
    const dt=previous===null?0:Math.min(.075,(time-previous)/1000)
    before=time
    if(work)advanceRefit(dt)
    if(playing||manual)move(dt)
    if(flow||playing||work)seconds+=dt
    if(camera.position.y<site.level+.16){
      camera.position.y=site.level+.16
      camera.lookAt(controls.target)
      dirty=true
    }
    renderer.info.reset()
    water.render(site.level,seconds,dirty,inspect)
    dirty=false
    document.body.dataset.frames=String(++frames)
    if(playing||manual||flow||work){previous=time;schedule(false)}
    else previous=null
  }
  controls.addEventListener('change',()=>schedule())
  $('survey').onclick=()=>{surveyMode(!inspect);locationBar()}
  $('layer').onclick=()=>select('bridge',layer==='under'?'deck':'under')
  $('flow').onclick=()=>{flow=!flow;setPressed($('flow'),flow);schedule(false)}
  $('walk').onclick=()=>play(!playing)
  $('detail').onclick=()=>detail(quality==='preview'?'fine':'preview')
  $('stage').oninput=e=>level(e.target.valueAsNumber)
  $('stage').onchange=locationBar
  $('reset').onclick=()=>{if(work)finishRefit();level(0);refit(true);locationBar()}
  $('refit').onclick=()=>refit()
  $('skip').onclick=()=>{if(work)finishRefit()}
  reduced.onchange=()=>{if(reduced.matches&&work)finishRefit();refitButton()}
  $('expand').hidden=!document.fullscreenEnabled
  $('expand').onclick=async()=>{
    if(document.fullscreenElement)await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }
  buttons.forEach(b=>b.onclick=()=>select(b.dataset.view))
  addEventListener('keydown',e=>{
    if(e.key==='Escape'&&work){finishRefit();return}
    if(e.target.matches('input')||e.ctrlKey||e.altKey||e.metaKey)return
    if(e.key==='Escape'){select(view);return}
    const dir=({ArrowUp:1,ArrowDown:-1,KeyW:1,KeyS:-1})[e.code]
    if(!dir)return
    e.preventDefault()
    if(!e.repeat){play(false);follow();manual=dir;controls.enabled=false;schedule()}
  })
  function release(){if(manual){manual=0;play(false)}}
  addEventListener('keyup',e=>{if(['ArrowUp','ArrowDown','KeyW','KeyS'].includes(e.code))release()})
  addEventListener('blur',release)
  addEventListener('resize',resize)
  document.addEventListener('visibilitychange',()=>{previous=null;if(!document.hidden)schedule()})
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault()
    stopped=true
    document.body.dataset.lost='true'
    $('status').hidden=false
    $('status').querySelector('span').textContent='Restoring the river…'
  })
  canvas.addEventListener('webglcontextrestored',()=>{
    renderer.shadowMap.needsUpdate=true
    stopped=false
    $('status').hidden=true
    schedule()
  })
  addEventListener('pagehide',event=>{
    if(event.persisted)return
    stopped=true
    job.dispose()
    controls.dispose()
    water.dispose()
    damp.dispose()
    if(work){
      work.motion.dispose()
      if(work.appearance!==shore){
        work.appearance.dispose()
        work.next.pier.dispose()
        work.next.shelter.dispose()
      }
    }
    shore.dispose()
    finishes.dispose()
    ao?.dispose()
    const objects=new Set([...base,...fine??[]])
    scene.traverse(m=>{
      if(!m.isMesh)return
      objects.add(m.geometry)
      objects.add(m.material)
      for(const value of Object.values(m.material))if(value?.isTexture)objects.add(value)
      if(m.isInstancedMesh)m.dispose()
    })
    for(const obj of objects)obj.dispose()
    site.dispose()
    sun.shadow.dispose()
    renderer.dispose()
  },{once:true})
  const initial=params.get('view')
  surveyMode(params.has('survey'))
  level(datum(params.get('level')))
  resize()
  select(Object.hasOwn(views,initial)?initial:'gorge',params.get('layer'))
  detail('preview')
  await new Promise(resolve=>requestAnimationFrame(resolve))
  if(stopped)return
  $('status').hidden=true
  document.body.dataset.ready='true'
  if(params.get('detail')!=='preview'){
    const second=await job.load('fine')
    if(!stopped){
      diag.fine=second.map(b=>b.metrics)
      const candidate=second.map(bankGeometry)
      diag.fit=checkDetail(site,candidate)
      if(diag.fit.accepted){
        fine=candidate
        $('detail').disabled=false
        detail('fine')
      } else {
        candidate.forEach(g=>g.dispose())
        $('detail').title='Keeping the supporting surface at these landing points'
      }
    }
  }
  job.dispose()
}

start().catch(e=>{
  console.error(e)
  $('status').hidden=false
  $('status').querySelector('span').textContent='Could not open the gorge. '+e.message
})
