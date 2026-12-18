import * as T from 'three'
import { valley,ground } from './valley.js'
import { bakeAmbient } from './ambient.js'
import { grove } from './grove.js'
import { createStream } from './stream.js'
import { buildGarden } from './site.js'
import { fillBeds } from './planting.js'
import { visitors } from './visitors.js'
import { random } from './garden.js'

const $=id=>document.getElementById(id)
const V=T.Vector3,query=new URLSearchParams(location.search),plate=query.has('plate')
const canvas=document.querySelector('canvas'),status=document.querySelector('output')
if(plate)document.body.classList.add('plate')

async function start(){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'})
  const camera=new T.PerspectiveCamera(54,1,.022,85)
  camera.rotation.order='YXZ'
  const scene=new T.Scene()
  scene.background=new T.Color(0xe4eff1)
  scene.fog=new T.FogExp2(0xf2e5c4,.026)
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
  renderer.shadowMap.needsUpdate=true
  const sun=new T.DirectionalLight(0xffedcd,3.65)
  sun.position.set(-18,28,18)
  sun.castShadow=true
  sun.shadow.mapSize.setScalar(Math.min(renderer.capabilities.maxTextureSize,innerWidth<740?2048:4096))
  Object.assign(sun.shadow.camera,{left:-18,right:18,bottom:-17,top:17,near:.1,far:69})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias=.016
  sun.shadow.bias=-.00015
  sun.shadow.radius=3
  const sky=new T.HemisphereLight(0xddeaff,0xf6d0a1,1.63)
  scene.add(sun,sky)
  const site=buildGarden(scene,$('gate'))
  valley(scene)
  const occupancy=!query.has('flat')?bakeAmbient(scene,site.structures,ground):null
  const releaseTrees=grove(scene,ground)
  const stream=createStream(scene,renderer)
  const planting=await fillBeds(scene,site)
  const animals=await visitors(scene,site,planting)
  const robin=site.perch.clone().add(new V(0,.067,0))
  const butterfly=planting.flowers[0].clone().add(new V(0,.019,0))
  // Label, eye, focus, vertical field of view, studio design, chapter heading.
  const stops={
    brook:['Brook',[3.57,1.62,5.32],[-1.42,1.19,-.45],51,'archBridge','Over the brook'],
    roses:['Roses',[-12.87,1.64,.32],[-6.36,1.63,-.25],53,'pergola','The rose walk'],
    brush:['Hedge',[-4.52,1.51,-5.22],[-7.66,.86,-3.43],49,'deadHedge','A hedge of cuttings'],
    play:['Play yard',[7.34,2.73,-.08],[8.74,1.86,-7.63],52,'playTower','The play yard'],
    kitchen:['Kitchen',[-5.37,2.24,5.23],[-8.62,1.25,8.32],56,'raisedBed','The kitchen garden'],
    gate:['Gate',[15.71,1.58,.42],[12.35,1.16,.025],53,'yardFence','The garden gate'],
    robin:['Robin',robin.clone().add(new V(.37,.105,.27)).toArray(),robin.toArray(),31,'archBridge','A robin on the rail'],
    butterfly:['Peacock',butterfly.clone().add(new V(.06,.139,.18)).toArray(),butterfly.toArray(),27,'roseArch','A peacock butterfly'],
    meadow:['Above',[2.62,24.8,6.12],[0,.14,.3],59,'pavilion','The brook garden']
  }
  const ids=Object.keys(stops)
  const portrait={
    play:[[4.84,2.39,.31],[6.88,1.78,-7.6],61],
    brook:[[4.48,1.72,5.61],[-1.16,1.37,-.35],58],
    meadow:[[6.5,31.9,1.2],[0,.14,.3],76]
  }
  function frameOf(id) {return camera.aspect<.8&&portrait[id]?portrait[id]:stops[id].slice(1,4)}
  let current='brook',steps=0,frames=0,seconds=3.35,playing=false,queued=false,last=-Infinity,previous=null
  let yaw=0,pitch=0,drag=null,stopped=false,walking=false
  const keys=new Set(),stick=new T.Vector2()
  function moving(){
    return keys.size>0 || stick.lengthSq()>.02
  }
  function invalidate(){
    if(!queued&&!document.hidden&&!stopped){queued=true;requestAnimationFrame(tick)}
  }
  function walk(dt){
    if(!walking){
      if(['robin','butterfly','meadow'].includes(current))select('brook')
      camera.fov=57
      camera.updateProjectionMatrix()
      walking=true
      $('number').textContent='Brook garden'
      $('spot').textContent='On foot'
      $('make').hidden=true
      for(const b of $('stops').children)b.setAttribute('aria-pressed','false')
    }
    const f=Number(keys.has('KeyW')||keys.has('ArrowUp'))-Number(keys.has('KeyS')||keys.has('ArrowDown'))-stick.y
    const s=Number(keys.has('KeyD')||keys.has('ArrowRight'))-Number(keys.has('KeyA')||keys.has('ArrowLeft'))+stick.x
    const v=Math.min(1,1/(Math.hypot(s,f)||1))*dt*2.35
    const x=(s*Math.cos(yaw)-f*Math.sin(yaw))*v
    const z=(-f*Math.cos(yaw)-s*Math.sin(yaw))*v
    const p=camera.position
    if(!site.collision(p.x+x,p.z))p.x+=x
    if(!site.collision(p.x,p.z+z))p.z+=z
    p.y=T.MathUtils.lerp(p.y,site.walkingHeight(p.x,p.z)+1.51,1-Math.exp(-dt*12))
    steps++
  }
  function tick(now){
    if(document.hidden||stopped){queued=false;return}
    if(now-last<1000/30-.4){requestAnimationFrame(tick);return}
    const dt=previous===null?1/30:Math.min(.075,(now-previous)/1000)
    queued=false
    last=now
    const active=moving()
    previous=active||playing||site.gate.moving?now:null
    if(active)walk(dt)
    if(active||playing)seconds+=dt
    const changing=site.gate.update(camera.position,dt)
    if(changing&&!site.gate.moving)renderer.shadowMap.needsUpdate=true
    camera.rotation.set(pitch,yaw,0)
    planting.update(camera.position)
    const visible=animals.update(camera,seconds)
    stream.update(camera,seconds)
    renderer.render(scene,camera)
    if(plate||query.has('metrics'))window.metrics={frames:frames+1,visible,seconds,steps,gateWidth:site.gate.width,gateMoving:site.gate.moving,site:current,eye:camera.position.toArray(),
      calls:renderer.info.render.calls,triangles:renderer.info.render.triangles}
    document.body.dataset.frames=++frames
    if(active||playing||(changing&&site.gate.moving))invalidate()
    else previous=null
  }
  function select(id){
    if(!Object.hasOwn(stops,id))id='brook'
    current=id
    scene.fog.density=id==='meadow'?.014:.023
    const [,,,,kind,heading]=stops[id]
    const [eye,target,fov]=frameOf(id)
    walking=false
    camera.position.fromArray(eye)
    camera.lookAt(...target)
    yaw=camera.rotation.y;pitch=camera.rotation.x
    camera.fov=fov+Math.max(0,1-camera.aspect)*(fov>40?27:16)
    camera.near=fov>40?.03:.003
    camera.updateProjectionMatrix()
    if(!playing)seconds=3.35
    const first=T.MathUtils.clamp(ids.indexOf(id)-1,0,ids.length-3)
    for(const [i,btn] of [...$('stops').children].entries()) {
      btn.setAttribute('aria-pressed',String(btn.dataset.id===id))
      btn.classList.toggle('near',i>=first&&i<first+3)
    }
    $('stops').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'center'})
    $('number').textContent='Brook garden    /    '+String(ids.indexOf(id)+1).padStart(2,'0')
    $('spot').textContent=heading
    $('make').hidden=false
    $('make').textContent='Open '+kind.replace(/[A-Z]/g,s=>' '+s.toLowerCase())+' in studio ↗'
    $('make').href='./index.html?kind='+kind
    if(!plate) {
      const url=new URL(location.href)
      url.searchParams.set('spot',id)
      try{history.replaceState(null,'',url)}catch{}
      document.title=heading+' · KonstruktJS'
    }
    invalidate()
  }
  for(const [id,[label]] of Object.entries(stops)) {
    const b=document.createElement('button')
    b.dataset.id=id;b.textContent=label;b.onclick=()=>select(id)
    $('stops').append(b)
  }
  const shift=dir=>select(ids[(ids.indexOf(current)+dir+ids.length)%ids.length])
  $('prev').onclick=()=>shift(-1)
  $('next').onclick=()=>shift(1)
  $('gate').onclick=()=>{site.gate.toggle(camera.position);invalidate()}
  $('motion').onclick=()=>{
    playing=!playing
    $('motion').setAttribute('aria-pressed',String(playing))
    $('motion').querySelector('span').textContent=playing?'Pause':'Play'
    invalidate()
  }
  $('expand').hidden=!document.fullscreenEnabled
  $('expand').onclick=async()=>{
    if(document.fullscreenElement)await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }
  const walkKeys=['KeyW','KeyS','KeyA','KeyD','ArrowLeft','ArrowUp','ArrowDown','ArrowRight']
  window.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return
    if(walkKeys.includes(e.code)){
      e.preventDefault();keys.add(e.code);invalidate()
    } else if(e.code==='Escape')select(current)
    else if(e.code==='KeyE'&&!e.repeat)$('gate').click()
    else if(e.code==='Space'&&!e.repeat&&e.target.tagName!=='BUTTON'){e.preventDefault();$('motion').click()}
    else if(e.code.startsWith('Digit')&&ids[Number(e.key)-1])select(ids[Number(e.key)-1])
  })
  window.addEventListener('keyup',e=>keys.delete(e.code))
  canvas.onpointerdown=e=>{
    if(drag||e.button!==0)return
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX,y:e.clientY}
  }
  canvas.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return
    const scale=camera.fov*.024/Math.min(innerHeight,innerWidth)
    yaw+=(drag.x-e.clientX)*scale
    pitch=T.MathUtils.clamp(pitch+(drag.y-e.clientY)*scale,-1.48,1.43)
    drag.x=e.clientX;drag.y=e.clientY
    invalidate()
  }
  canvas.onlostpointercapture=()=>{drag=null}
  const move=$('move'), knob=move.querySelector('span')
  function joystick(e){
    if(!move.hasPointerCapture(e.pointerId))return
    const r=move.getBoundingClientRect()
    stick.set(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2).divideScalar(30).clampLength(0,1)
    knob.style.transform='translate('+stick.x*25+'px,'+stick.y*25+'px)'
    invalidate()
  }
  move.onpointerdown=e=>{move.setPointerCapture(e.pointerId);joystick(e)}
  move.onpointermove=joystick
  const release=()=>{stick.set(0,0);knob.style.transform='';keys.clear();drag=null}
  move.onlostpointercapture=release
  window.addEventListener('blur',release)
  document.addEventListener('visibilitychange',()=>{release();previous=null;if(!document.hidden)invalidate()})
  canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();stopped=true})
  canvas.addEventListener('webglcontextrestored',()=>{stopped=false;renderer.shadowMap.needsUpdate=true;invalidate()})
  function resize(){
    renderer.setPixelRatio(Math.min(1.35,devicePixelRatio))
    renderer.setSize(innerWidth,innerHeight,false)
    camera.aspect=innerWidth/innerHeight
    if(!walking)select(current)
    camera.updateProjectionMatrix()
    invalidate()
  }
  window.addEventListener('resize',resize)
  window.addEventListener('pagehide',e=>{
    if(e.persisted)return
    stopped=true
    occupancy?.dispose();animals.dispose();site.dispose();stream.dispose();releaseTrees()
    const resources=new Set()
    scene.traverse(o=>{
      if(!o.isMesh)return
      if(o.isInstancedMesh)resources.add(o)
      resources.add(o.geometry);resources.add(o.material)
      if(o.material.map)resources.add(o.material.map)
    })
    for(const r of resources)r.dispose()
    sun.shadow.dispose();renderer.dispose()
  })
  if(plate){
    // Offline takes keep the real light, water, plants, visitors and hinges.
    // The calling tool owns the clock and requests each frame explicitly.
    if(query.has('movie'))window.takeGarden=({id,eye,focus,fov,time,gate})=>{
      const s=stops[id]
      if(!s)throw new Error('Unknown garden stop')
      camera.fov=fov??s[3]
      camera.near=camera.fov>40?.03:.003
      camera.updateProjectionMatrix()
      if(id==='robin'){
        camera.position.copy(robin).add(new V(...eye))
        camera.lookAt(robin.clone().add(new V(...focus)))
      }else{
        camera.position.fromArray(eye??s[1])
        camera.lookAt(...(focus??s[2]))
      }
      scene.fog.density=id==='meadow'?.014:.023
      if(gate!==undefined){
        site.gate.pose(gate)
        renderer.shadowMap.needsUpdate=true
      }
      planting.update(camera.position)
      animals.update(camera,time)
      stream.update(camera,time)
      renderer.render(scene,camera)
      return canvas
    }
    window.shot=id=>{
      if(id==='gate'||id==='gateOpen'){
        select('gate')
        if((site.gate.width>0)!==(id==='gateOpen')){
          site.gate.toggle(camera.position)
          site.gate.update(camera.position,1)
          renderer.shadowMap.needsUpdate=true
        }
      } else select(id)
    }
    window.lens=(eye,focus,fov)=>{
      camera.position.fromArray(eye)
      camera.lookAt(...focus)
      yaw=camera.rotation.y;pitch=camera.rotation.x
      camera.fov=fov;camera.updateProjectionMatrix();invalidate()
    }
    window.still=async(id,samples)=>{
      if(id==='gateOpen')id='gate'
      const original=camera.position.clone(),focus=original.distanceTo(new V(...frameOf(id)[1]))*(id==='brook'?.73:1)
      const width=canvas.width,height=canvas.height
      const result=document.createElement('canvas')
      result.width=width;result.height=height
      const ctx=result.getContext('2d',{alpha:false})
      const axis=new V(1,0,0).applyQuaternion(camera.quaternion)
      const up=new V(0,1,0).applyQuaternion(camera.quaternion)
      const pixels=height/(2*focus*Math.tan(camera.fov*Math.PI/360))
      const jitter=random(1201)
      for(let i=0;i<samples;i++){
        const a=i*2.39996323,r=Math.sqrt((i+.5)/samples)*Math.min(.0095,focus*.00335)
        const x=Math.cos(a)*r,y=Math.sin(a)*r
        camera.position.copy(original).addScaledVector(axis,x).addScaledVector(up,y)
        camera.setViewOffset(width,height,jitter()-.5-x*pixels,jitter()-.5+y*pixels,width,height)
        renderer.render(scene,camera)
        ctx.globalAlpha=1/(i+1)
        ctx.drawImage(canvas,0,0)
        await new Promise(resolve=>setTimeout(resolve,34))
      }
      camera.position.copy(original);camera.clearViewOffset()
      return result.toDataURL('image/png').split(',')[1]
    }
  }
  resize()
  select(query.get('spot'))
  status.remove()
}
start().catch(e=>{status.textContent=e.message;document.body.classList.remove('plate');console.error(e)})
