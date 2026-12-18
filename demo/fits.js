import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createAssemblyRig, createFinishes } from '../src/index.js'
import { studies, buildStudy } from './fit-cases.js'
import { loadPlants } from './garden.js'
import { attachIcons } from './icons.js'

const $=id=>document.getElementById(id)
const canvas=document.querySelector('canvas'), stage=$('stage')
const cases=$('cases'),format=n=>n.toLocaleString('en-US')
const pressed=(id,b)=>$(id).setAttribute('aria-pressed',String(b))
const initial=d=>Array.isArray(d[1])?d[1][0]:d[1]
const url=new URL(location.href)
const initialStudy=studies.find(s=>s[0]===url.searchParams.get('case'))??studies[0]
const views=['home','close','reverse']
function readSetting(definition){
  const [,values,min,max,step]=definition,value=url.searchParams.get('setting')
  if(Array.isArray(values))return values.includes(value)?value:values[0]
  if(!value?.trim()||!Number.isFinite(+value)||+value<min||+value>max)return values
  const count=(+value-min)/step
  return Math.abs(count-Math.round(count))<1e-6?+value:values
}
function fail(e){
  $('error').textContent=e.message
  $('error').hidden=false
  console.error(e)
}

async function start(){
  attachIcons()
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(29,1,.025,130)
  camera.layers.enable(2)
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true})
  const controls=new OrbitControls(camera,canvas)
  controls.minDistance=.28;controls.maxDistance=60;controls.maxPolarAngle=Math.PI*.504
  const sun=new T.DirectionalLight(0xffefd7,2.7), rim=new T.DirectionalLight(0xfff7df,.65)
  const sky=new T.HemisphereLight(0xe6f3ff,0xd1b793,1.66)
  sun.position.set(-5.3,9,5.1);rim.position.set(1,2,-3)
  sun.castShadow=true
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
  sun.shadow.mapSize.set(2048,2048)
  sun.shadow.normalBias=.005;sun.shadow.bias=-.00012;sun.shadow.radius=3
  scene.add(sun,sun.target,rim,sky)
  const finishes=createFinishes({size:512})
  await loadPlants()
  let study=initialStudy,current,setting=readSetting(study[5])
  let detail=url.searchParams.get('detail')==='low'?'low':'full',survey=url.searchParams.has('survey')
  let cameraView='home',ticks=1000,playing=false,previous=0,rigs=[],labels=[],queued
  let pending=false,last=-Infinity,saveSetting=false,action=null

  function syncMotion(){
    const motion=current?.motion
    if(!motion)return
    if(motion.value!==undefined){
      setting=motion.value
      $('setting').value=setting
      $('control').querySelector('output').value=setting+study[5][5]
      labels.at(-1).tag.textContent=motion.label
    }
    for(const [i,button] of Array.from($('motion').children).entries()){
      button.setAttribute('aria-pressed',String(i===action))
      button.disabled=i!==action&&!motion.allowed(i)
    }
  }
  function actionButtons(){
    const bar=$('motion')
    bar.replaceChildren()
    bar.hidden=!current.motion
    for(const [i,name] of (current.motion?.names??[]).entries()){
      const b=document.createElement('button')
      b.textContent=name
      b.onclick=()=>{
        const pause=action===i
        stop()
        if(!pause){
          if(ticks!==1000)seek(1000)
          action=i
          previous=performance.now()
        }
        syncMotion();invalidate()
      }
      bar.append(b)
    }
    syncMotion()
  }

  function remember(){
    const save=(key,value)=>value==null?url.searchParams.delete(key):url.searchParams.set(key,value)
    save('case',study[0])
    save('setting',setting===initial(study[5])?null:setting)
    save('view',cameraView==='home'?null:cameraView)
    save('detail',detail==='low'?'low':null)
    save('survey',survey?'1':null)
    if(url.href!==location.href)try{history.replaceState(null,'',url)}catch{}
  }

  function stop(){
    if(action!==null){
      current.motion.stop?.()
      action=null
      syncMotion();remember();invalidate()
    }
    playing=false
    $('play').classList.remove('pause')
    $('play').setAttribute('aria-label','Play assembly')
    $('play').title='Play assembly'
  }
  function release(){
    for(const r of rigs)r.dispose()
    rigs=[]
    if(current)current.models.forEach(m=>{m.group.visible=true})
  }
  function seek(t){
    if(!current)return
    if(!rigs.length&&current.motion?.reset){
      current.motion.reset()
      syncMotion()
    }
    if(t===1000)release()
    else if(!rigs.length){
      rigs=current.models.map(m=>{
        const rig=createAssemblyRig(m)
        current.group.add(rig.group)
        m.group.visible=false
        return rig
      })
    }
    for(const rig of rigs)rig.setProgress(t/1000)
    for(const board of current.infill)board.visible=t===1000
    ticks=t
    $('fraction').value=Math.round(t/10)+'%'
    $('progress').value=t
    invalidate(true)
  }
  function frame(mode){
    if(!current)return
    const {view,target}=current
    const near=mode==='reverse'?current.reverse:current.near
    cameraView=mode
    const close=mode==='close'||(mode==='reverse'&&!!near)
    controls.maxPolarAngle=close&&current.reverse ? Math.PI*.82 : Math.PI*.504
    controls.minDistance=close&&current.reverse ? .12 : .28
    document.querySelector('main').classList.toggle('inspect',close)
    camera.clearViewOffset()
    camera.fov=close?near[2]:29
    controls.target.fromArray(close?near[1]:target)
    const dir=close?new T.Vector3().fromArray(near[0]).sub(controls.target):new T.Vector3(...view)
    if(mode==='reverse'&&!close){dir.x*=-1;dir.z*=-1}
    if(close)dir.multiplyScalar(current.reverse?1:Math.max(1,.86/camera.aspect))
    else {
      // Fit the real plinth, openings and supports into the free space
      // between the heading and controls, including strong perspective.
      const w=stage.clientWidth,h=stage.clientHeight,short=h<340
      const top=short?46:current.reverse&&w>1040?34:Math.min(h*.28,Math.max(108,$('caption').getBoundingClientRect().bottom-stage.getBoundingClientRect().top+9))
      const bottom=short?48:w<=950&&current.motion?118:w<=700?94:69
      const slope=Math.tan(camera.fov*Math.PI/360)
      const y=slope*Math.max(.28,(h-top-bottom)/h), x=slope*camera.aspect*.91
      const z=dir.clone().normalize(),right=new T.Vector3().crossVectors(camera.up,z).normalize()
      const up=new T.Vector3().crossVectors(z,right),v=new T.Vector3()
      let distance=0
      for(const p of current.envelope){
        v.copy(p).sub(controls.target)
        distance=Math.max(distance,v.dot(z)+Math.max(Math.abs(v.dot(right))/x,Math.abs(v.dot(up))/y))
      }
      dir.setLength(distance)
      let left=Infinity,r=-Infinity,a=Infinity,b=-Infinity
      for(const p of current.envelope){
        v.copy(p).sub(controls.target)
        const depth=(distance-v.dot(z))*slope
        const u=v.dot(right)/depth, t=v.dot(up)/depth
        left=Math.min(left,u);r=Math.max(r,u);a=Math.min(a,t);b=Math.max(b,t)
      }
      camera.setViewOffset(w,h,(left+r)*h/4,(bottom-top)/2-(a+b)*h/4,w,h)
    }
    camera.position.copy(controls.target).add(dir)
    camera.updateProjectionMatrix();controls.update()
    invalidate()
  }
  function resize(){
    const w=stage.clientWidth,h=stage.clientHeight
    if(!w||!h)return
    renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1))
    renderer.setSize(w,h,false)
    camera.aspect=w/h;camera.updateProjectionMatrix()
    if(cameraView)frame(cameraView)
    invalidate()
  }
  function drawTags(){
    const perPixel=2*Math.tan(camera.fov*Math.PI/360)/stage.clientHeight
    for(const m of current.marks.children)if(m.isMesh)
      m.scale.setScalar(m.position.distanceTo(camera.position)*perPixel*4.4)
    const area=stage.getBoundingClientRect()
    const ui=[...document.querySelectorAll('main section, .tools, .cameras, #metrics, #motion:not([hidden])')].map(e=>e.getBoundingClientRect())
    const rects=[]
    for(const {point,tag} of labels){
      const v=point.clone().project(camera)
      const x=(v.x+1)*stage.clientWidth/2,y=(1-v.y)*stage.clientHeight/2
      tag.hidden=!survey||v.z>1||v.z< -1||x<51||x>stage.clientWidth-51||y<46||y>stage.clientHeight||
        ui.some(r=>x+area.left>r.left-55&&x+area.left<r.right+55&&y+area.top>r.top-5&&y+area.top<r.bottom+49)||
        rects.some(([u,v])=>Math.abs(x-u)<112&&Math.abs(y-v)<38)
      if(!tag.hidden){rects.push([x,y]);tag.style.left=x+'px';tag.style.top=y+'px'}
    }
  }
  function render(now){
    if(now-last<1000/(action===null?60:30)-.5){requestAnimationFrame(render);return}
    last=now
    if(queued!==undefined){
      const value=queued
      queued=undefined
      if(current?.update){
        release();seek(1000)
        const label=current.update(value)
        labels.at(-1).tag.textContent=label
        setting=value
        syncMotion()
      }else show(study,value,false)
    }
    if(saveSetting){remember();saveSetting=false}
    if(action!==null){
      const more=current.motion.step(action,Math.max(0,Math.min(.08,(now-previous)/1000)))
      previous=now
      syncMotion()
      if(!more)stop()
    }else if(playing){
      // The first rAF timestamp can precede the click in this same frame.
      const t=Math.min(1000,ticks+Math.max(0,Math.min(.08,(now-previous)/1000))*240)
      previous=now;seek(t)
      if(t===1000)stop()
    }
    if(survey)drawTags()
    renderer.render(scene,camera)
    document.body.dataset.frames=renderer.info.render.frame
    pending=false
    if(playing||action!==null)invalidate(true)
  }
  function invalidate(shadows=false){
    if(shadows)renderer.shadowMap.needsUpdate=true
    if(!pending){pending=true;requestAnimationFrame(render)}
  }
  function show(next,value,reset){
    let built
    try {
      built=buildStudy(next,value,detail)
      for(const model of built.models)finishes.apply(model.group)
    }catch(error){built?.dispose();fail(error);return false}
    $('error').hidden=true;$('error').textContent=''
    stop();release()
    current?.dispose()
    const changed=next!==study
    study=next;current=built;setting=value;queued=undefined
    const {group,models,width,water}=current
    current.marks.traverse(o=>o.layers.set(2))
    if(water){
      water.getReflectionCamera(camera).layers.disable(2)
      water.material.uniforms.mode.value=({normal:1,reflection:2,fresnel:3})[url.searchParams.get('optics')]??0
      water.visible=current.volume.visible=!url.searchParams.has('dry')
    }
    scene.add(group)
    $('tags').replaceChildren()
    labels=current.labels.map(({point,label})=>{
      const tag=document.createElement('span')
      tag.className='tag';tag.textContent=label
      $('tags').append(tag)
      return {point,tag}
    })
    $('tags').hidden=!survey
    current.marks.visible=survey
    const r=width*.62
    const sc=sun.shadow.camera
    Object.assign(sc,{left:-r,right:r,top:r,bottom:-r,near:.12,far:36})
    sc.updateProjectionMatrix()
    sun.target.position.fromArray(current.target)
    sun.position.copy(sun.target.position).add(new T.Vector3(-5.3,9,5.1))
    $('folio').textContent='Field study  '+String(studies.indexOf(study)+1).padStart(2,'0')+'  /  '+String(studies.length).padStart(2,'0')
    $('title').textContent=study[2];$('caption').textContent=study[3]
    const total=k=>format(models.reduce((n,m)=>n+m.stats[k],0))
    const batches=total('batches')
    $('metrics').value=total('members')+' parts   ·   '+total('triangles')+' triangles   ·   '+batches+(batches==='1'?' batch':' batches')
    for(const button of cases.children){
      if(button.dataset.id===study[0])button.setAttribute('aria-current','page')
      else button.removeAttribute('aria-current')
    }
    if(changed||!$('control').children.length||$('setting').value!==String(setting))settings()
    document.querySelector('.cameras').classList.toggle('named',!!current.views)
    for(const [i,id] of views.entries()){
      const title=(current.views??['Fit','Detail','Reverse'])[i]
      $(id).lastChild.textContent=title
      $(id).setAttribute('aria-label',title)
      $(id).title=title
    }
    actionButtons()
    if(reset)frame('home')
    seek(changed?1000:ticks)
    return true
  }
  function settings(){
    const [labelText,values,min,max,step,unit]=study[5]
    const label=document.createElement('label')
    label.textContent=labelText;label.htmlFor='setting'
    const choice=Array.isArray(values),el=document.createElement(choice?'select':'input')
    el.id='setting'
    $('control').replaceChildren(label,el)
    if(choice){
      for(const value of values)el.add(new Option(value[0].toUpperCase()+value.slice(1),value))
      el.onchange=()=>{
        const reset=study[0]==='vines'||(study[0]==='canal'&&(el.value==='Road'||setting==='Road'))
        if(!show(study,el.value,reset))el.value=setting
        remember()
      }
    }else{
      const out=document.createElement('output')
      out.htmlFor.add('setting')
      $('control').append(out)
      Object.assign(el,{type:'range',min,max,step})
      out.value=setting+unit
      el.oninput=()=>{
        const value=+el.value
        stop()
        queued=value;out.value=queued+unit
        invalidate(true)
      }
      el.onchange=()=>{saveSetting=true;invalidate()}
    }
    el.value=setting
  }
  for(const s of studies){
    const button=document.createElement('button')
    button.textContent=s[1];button.dataset.id=s[0]
    button.onclick=()=>{
      if(show(s,initial(s[5]),true))button.scrollIntoView({block:'nearest',inline:'nearest'})
      remember()
    }
    cases.appendChild(button)
  }
  for(const id of views)$(id).onclick=()=>{frame(id);remember()}
  for(const id of ['full','low'])$(id).onclick=()=>{
    if(detail===id)return
    const old=detail
    detail=id
    if(!show(study,setting,false))detail=old
    remember()
    for(const mode of ['full','low'])pressed(mode,detail===mode)
  }
  $('survey').onclick=()=>{
    survey=!survey;pressed('survey',survey)
    current.marks.visible=survey;$('tags').hidden=!survey
    remember()
    invalidate()
  }
  $('progress').oninput=()=>{stop();seek(+$('progress').value)}
  $('play').onclick=()=>{
    if(playing){stop();return}
    stop()
    if(ticks===1000)seek(0)
    previous=performance.now();playing=true
    $('play').classList.add('pause')
    $('play').setAttribute('aria-label','Pause assembly')
    $('play').title='Pause assembly'
    invalidate()
  }
  controls.addEventListener('change',()=>invalidate())
  controls.addEventListener('start',()=>{cameraView=null;document.querySelector('main').classList.add('inspect');remember()})
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
  const watcher=new ResizeObserver(resize)
  watcher.observe(stage)
  const firstView=url.searchParams.get('view')
  pressed('survey',survey)
  for(const mode of ['full','low'])pressed(mode,detail===mode)
  resize();stop();show(study,setting,true)
  if(views.includes(firstView))frame(firstView)
  remember()
  cases.querySelector('[aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  window.addEventListener('pagehide',e=>{
    if(e.persisted)return
    stop();watcher.disconnect();controls.dispose()
    release();current?.dispose();finishes.dispose()
    sun.shadow.dispose();renderer.dispose()
  })
}

start().catch(fail)
