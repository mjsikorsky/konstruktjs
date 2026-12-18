import {Matrix4} from 'three'
import {createMotionRig,type MotionChannel} from 'konstruktjs'
import {createRainBarrelRig} from 'konstruktjs'
import {planFenceSection,buildWireRun,planWireRun,type WireAnchor} from 'konstruktjs'
import {createAssemblyRig,type AssemblyStep} from 'konstruktjs'
import {createWetness as wetGPU} from 'konstruktjs/webgpu'
import {createTerrainMesh,createWalkSurface,createWetness,type Terrain} from 'konstruktjs'
import {createCoverRig,createGateRig,prepareStructure,describePlacement,spanBetween,approachTo,axisLimits,buildStructure,createFinishes,kinds,type Kind} from 'konstruktjs'
import { createSnapIndex, roadOnBridge, type RoadProfile, type SnapHit } from 'konstruktjs'
import { createDrainCut, drainAlongRoad, type DrainProfile } from 'konstruktjs'
import { createBasinWater, createRillWater, type BasinWater } from 'konstruktjs'
import { createRadialSite, type RadialSite } from 'konstruktjs'
import { compileSite, validateSiteGraph, type SiteGraph } from 'konstruktjs'
import { describeJoints, createRig, exportStructureGltf, exportStructureGlb, exportSiteGltf, exportSiteGlb, type JointDescriptor, type UnifiedRig } from 'konstruktjs'
const sphere:RadialSite=createRadialSite({radius:900,up:{x:0,y:1,z:0},forward:{x:1,y:0,z:0},
  heightAt:dir=>dir.z*7,waterAt:dir=>dir.x>0?1:null})
const curved:Terrain=sphere
const worldOrigin=sphere.toWorld({x:0,y:0,z:0}).length()
const worldWater:number|null|undefined=sphere.waterAt?.(1,0)
const tee=buildStructure('roadJunction',[{x:-3.2,z:0},{x:3.2,z:0}],{branchWidth:1.8,side:'right'})
const centreY:number|undefined=describePlacement(tee.plan).junction?.center.y
for(const socket of tee.plan.connectors??[])approachTo('road',socket,2.4)
tee.dispose()
// @ts-expect-error a kerbed street branch would need two more returns
buildStructure('roadJunction',[{x:0,z:0},{x:6,z:0}],{branchProfile:'street'})
// @ts-expect-error a radial field receives a single XYZ direction
createRadialSite({radius:20,up:{x:0,y:1,z:0},forward:{x:1,y:0,z:0},heightAt:(x:number,z:number)=>x+z})
const path = [{x:0,z:0},{x:8,z:0}] as const
const throughNode=buildStructure('roadJunction',path,{arms:4,branchAngle:73,branchLength:4.5,grade:.035})
const branchSeat:number|undefined=describePlacement(throughNode.plan).junction?.branches[1].origin.y
throughNode.dispose()
// @ts-expect-error a four-way node has two additional arms
buildStructure('roadJunction',path,{arms:5})
const survey=buildStructure('roadJunction',path,{grade:.06,branchAngle:65})
const branchCenter:number|undefined=describePlacement(survey.plan).junction?.sections.at(-1)?.center.y
survey.dispose()
const samples=[{x:0,z:0},{x:4,z:0}]
const sluice=buildStructure('vault',samples,{mode:'sluice',gateLift:.3,wingLength:.8})
const aperture:number|undefined=describePlacement(sluice.plan).vault?.gates[0].blockingPlane[0].y
const slide=createMotionRig(sluice)
const firstChannel:MotionChannel=slide.channels[0]
const gateWalk=createWalkSurface()
gateWalk.add('lock',slide.describe())
slide.set({[firstChannel.id]:firstChannel.max,'gate-1':.11})
gateWalk.replace('lock',slide.describe(new Matrix4(),p=>p.role!=='gate-lug'))
slide.reset()
slide.dispose()
const staggered=buildStructure('vault',samples,{mode:'sluice',gateLifts:[0,.22]})
staggered.dispose()
// @ts-expect-error a twin sluice needs a pair of openings
buildStructure('vault',samples,{mode:'sluice',gateLifts:[0]})
sluice.dispose()
const square=buildStructure('plaza',samples,{shape:'parterre',sectors:6,pedestal:true})
const bedNumber:number|undefined=describePlacement(square.plan).plaza?.beds?.[0].sector
for(const outlet of square.plan.connectors??[]){
  const spur=approachTo('paving',outlet,1.8,{slabLength:.42})
  const approachSlope:number|undefined=spur.options.crossSlope
  buildStructure(spur.kind,spur.points,spur.options).dispose()
}
square.dispose()
const walkway=buildStructure('road',samples,{profile:'street',sidewalk:'right',sidewalkWidth:1.75,sidewalkPattern:'slabs'})
const surveyWalk=describePlacement(walkway.plan)
const sideOffset:number|undefined=surveyWalk.road?.sidewalkBounds.right.innerOffset
const slabWidth:number|undefined=surveyWalk.sidewalks?.[0].tileWidth
walkway.dispose()
// @ts-expect-error a gravel path has no kerb for a raised sidewalk
buildStructure('road',samples,{profile:'path',sidewalk:'left'})
const trough=buildStructure('basin',samples,{shape:'capsule',source:'tap',tapAt:'end',slotDrain:true,timberCoping:true,courseHeight:.13})
const drainBars:string[]|undefined=describePlacement(trough.plan).basin?.drain?.barIds
trough.dispose()
const fittedGlass=buildStructure('greenhouse',samples,{door:'leaf',doorAngle:38,roofVents:true,ventAngle:23})
const openGlass=createMotionRig(fittedGlass)
openGlass.set({door:85,'vent-0':15})
const air=openGlass.describe().greenhouse
const clearDoor:number|undefined=air?.door?.mode==='leaf'?air.door.clearance.clearWidth:air?.door?.width
const ventilation:number|undefined=air?.vents[0]?.clearance.height
openGlass.dispose()
fittedGlass.dispose()
const kiosk=buildStructure('gazebo',samples,{shape:'hexagon',roof:'slate'})
const landingY:number|undefined=describePlacement(kiosk.plan).gazebo?.entrance.landing.elevation
kiosk.dispose()
const offsetGate=buildStructure('gardenPortal',path,{openingAt:2.6,wingProfile:'stepped',wingDrop:.75})
const wingLevel:number|undefined=describePlacement(offsetGate.plan).portalWings?.central.topY
offsetGate.dispose()
const courtyard=buildStructure('plaza',samples,{shape:'grate'})
const pocket:number|undefined=describePlacement(courtyard.plan).plaza?.hole[0].x
courtyard.dispose()
const masonry=buildStructure('bondedWall',samples,{shape:'bed',cells:3})
const soilLevel:number|null|undefined=describePlacement(masonry.plan).bond?.cells[0].soilY
masonry.dispose()
const channel=buildStructure('stonePath',samples,{profile:'rill',walls:'both',waterDepth:.09})
const channelLevel:number|null=createRillWater(describePlacement(channel.plan)).waterAt(2,0)
channel.dispose()
const spiral=buildStructure('labyrinth',samples,{hand:'right',circuits:4})
const walkLength:number|undefined=describePlacement(spiral.plan).labyrinth?.length
spiral.dispose()
const waiting=buildStructure('shelter',samples,{profile:'stop',sideWalls:true,racks:false})
const access:number|undefined=describePlacement(waiting.plan).shelter?.entrances[0].clearHeight
waiting.dispose()
const swingSet=buildStructure('playFrame',samples,{mode:'swing',seatCount:2})
const swingAxis:number|undefined=describePlacement(swingSet.plan).playFrame?.seats[0].axis.y
swingSet.dispose()
buildStructure('pergola',path,{canopy:'cloth',stonePiers:true,fabricColor:'sand'}).dispose()
buildStructure('terraceStairs',samples,{layout:'double',courtWidth:2.8}).dispose()
buildStructure('roseArch',samples,{frame:'timber',trellis:'grid'}).dispose()
buildStructure('shadeSail',samples,{mount:'wall'}).dispose()
buildStructure('sandbox',samples,{shape:'boat',shade:true}).dispose()
buildStructure('planter',[{x:0,z:0},{x:1.55,z:0}],{trellis:'diamond'}).dispose()
// @ts-expect-error a numeric station is measured in metres
buildStructure('gardenPortal',path,{openingAt:'left'})
// @ts-expect-error remove a cell by adjusting the cell count
buildStructure('bondedWall',samples,{cells:false})
const fans=buildStructure('radialSteps',path,{mode:'fan',rise:.9,tread:.32,openingAngle:110})
const riserHeight:number|undefined=describePlacement(fans.plan).radialSteps?.riser
fans.dispose()
const wicket=buildStructure('arborGate',[{x:0,z:0},{x:1.55,z:0}],{style:'board',gate:'single'})
const wicketSwing=createGateRig(wicket)
wicketSwing.setAngles(75)
wicketSwing.dispose()
wicket.dispose()
const roofed=buildStructure('gardenPortal',path,{roof:'clay',gate:'single'})
const ridgeY:number|undefined=describePlacement(roofed.plan).canopy?.ridge.y
roofed.dispose()
const crossingSpan=buildStructure('timberBridge',path,{style:'truss',supportBents:2,freeboard:.4})
const deckStart:number|undefined=describePlacement(crossingSpan.plan).timberBridge?.sections[0].deckY
crossingSpan.dispose()
const glass=buildStructure('greenhouse',path,{profile:'arched',width:4.7,roofVents:true})
const thresholdY:number|undefined=describePlacement(glass.plan).greenhouse?.door?.threshold.y
glass.dispose()
const fountain=buildStructure('basin',path,{shape:'octagon',source:'jet',depth:.25,fill:.6})
const pond:BasinWater=createBasinWater(describePlacement(fountain.plan),.4)
const flooded=createWalkSurface({heightAt:()=>0,waterAt:pond.waterAt})
flooded.add('basin',fountain.plan)
fountain.dispose()
const circle=buildStructure('roundabout',path,{arms:3,island:'paved',markings:'zebra'})
const approaches:number|undefined=describePlacement(circle.plan).roundabout?.approaches.length
circle.dispose()
// @ts-expect-error a ring has three or four approaches
buildStructure('roundabout',path,{arms:5})
const drive=buildStructure('driveway',path,{trackWidth:.72,trackSpacing:1.55,jointGap:.009})
const leftX:number|undefined=describePlacement(drive.plan).driveway?.sections[0].left.x
drive.dispose()
buildStructure('drain',path,{cover:'gravel',minFall:.01}).dispose()
const streetEdge=buildStructure('road',path,{crossings:[{at:4.7,side:'left'}],inlets:[{at:2,side:'left',length:.9}]})
const droppedWidth:number|undefined=describePlacement(streetEdge.plan).streetDetails?.crossings[0].width
streetEdge.dispose()
// @ts-expect-error a country road has no built-in gutter or kerb
buildStructure('road',path,{profile:'country',inlets:[{at:2,side:'left'}]})
const barrel=buildStructure('rainBarrel',[{x:0,z:0},{x:.74,z:0}],{pipe:true,style:'steel'})
const tank=createRainBarrelRig(barrel)
tank.setFill(.72)
const surfaceY:number|undefined=tank.waterCenter?.y
const bore:number|undefined=barrel.plan.connectors?.find(c=>c.id==='discharge')?.boreDiameter
const tankUp:number|undefined=describePlacement(barrel.plan).barrel?.up.y
tank.dispose();barrel.dispose()
const wireAnchors:WireAnchor[]=[
  {id:'p',mount:'pole',position:{x:1,y:0,z:2},height:4},
  {id:'w',mount:'wall',position:{x:7,y:3,z:1},normal:{x:-1,y:0,z:0}}
]
const span=buildWireRun(wireAnchors,{strands:3,sag:[.4]})
const moved:string[]=span.moveAnchor('w',{x:8,y:4,z:1})
const lowest:number=planWireRun(wireAnchors).guides[0].lowest.y
createAssemblyRig(span).dispose()
span.dispose()
const fitPoints=[{x:0,z:0},{x:1.72,z:0}]
const leaf=planFenceSection(fitPoints,{layout:'gate',posts:'none'})
const section=buildStructure('post-rail',fitPoints,{layout:'gate',posts:'none'})
const swing=createGateRig(section)
swing.setAngles(leaf.swing?.maxAngle??0)
const gateOpening:number|undefined=section.plan.gates?.[0].width
swing.dispose();section.dispose()
const band:number=leaf.hinges[0].position.y
const bay=buildStructure('post-rail',fitPoints,{layout:'bay',height:.803,rows:2,posts:'start'})
const mortise:number|undefined=bay.plan.joinery?.mortises[0].height
const parapet=buildStructure('wall',path,{profile:'parapet',height:.61,bay:5.6,pierCapWidth:.45})
const pierWidth:number|undefined=parapet.plan.piers?.[0].capWidth
const capped=buildStructure('dryStone',path,{coping:'flat',capThickness:.11,capOverhang:.05,height:.66,width:.46})
const capWidth:number|undefined=capped.plan.crowns?.[0].width
capped.dispose()
const measuredCaps=buildStructure('dryStone',path,{coping:'flat',capStations:[.7,1.3,1.9] as const})
const actualJoints:number[]|undefined=measuredCaps.plan.capStations
const firstJoint:number|undefined=describePlacement(measuredCaps.plan).crowns?.[0].stationEnd
measuredCaps.dispose()
buildStructure('dryStone',path,{coping:'flat',capLength:.67}).dispose()
// @ts-expect-error Flat caps are specific to dry stone.
buildStructure('polygonal',path,{coping:'flat'})
const canal=buildStructure('archBridge',path,{profile:'masonry',width:2,clearSpan:4,clearRise:.36})
const spring:number|undefined=canal.plan.arch?.springStart.y
const underpass=buildStructure('archBridge',path,{profile:'masonry',width:5.373,clearSpan:3.78,clearRise:1.621,
  startY:.09,endY:.09,springYStart:-4.17,springYEnd:-4.17,paving:false})
const roadByHost:boolean|undefined=underpass.plan.arch?.paving
const waterway=createWalkSurface(()=>-4.9)
waterway.add('underpass',underpass.plan)
if(underpass.plan.arch?.deckPanels)waterway.add('road',{surfaces:underpass.plan.arch.deckPanels})
underpass.dispose()
const join=prepareStructure('vineyardWall',path,{ends:{start:{flushCut:true,support:'shared'}}})
const plane:number|undefined=join.plan.endPlanes?.start?.bearingY
const canopy=buildStructure('vineArbor',path,{mount:'wall',projection:.76,mountHeight:2.52,bracketStations:[.2,2.7,5.3,7.8]})
const anchor:string|undefined=canopy.plan.brackets?.[0].anchorIds[0]
const vines=buildStructure('wireTrellis',path,{mount:'wall',rowHeights:[.83,3.02,5.24],rowSags:[.04,.02,.05]})
const vineHeight:number|undefined=vines.plan.guides?.[1].rowHeight
const narrow=buildStructure('pergola',path,{supportWidth:1.16,postWidth:.12})
canopy.dispose();vines.dispose();narrow.dispose()
join.dispose();canal.dispose();parapet.dispose();bay.dispose()
const model = buildStructure('pergola',path,{trellis:'both', height:2.55},(x,z)=>x*.02+z*.03)
const assembly=createAssemblyRig(model,{progress:.1,timing:(part,step)=>part.role==='rafter'?{lift:step.lift*.8}:undefined})
const phase:AssemblyStep=assembly.steps[0]
assembly.setProgress(phase.start)
const ratio:number=assembly.placed/assembly.total
// @ts-expect-error Progress changes are synchronised with the mesh by setProgress
assembly.progress=1
// @ts-expect-error Timing uses a normalised numeric fraction
createAssemblyRig(model,{timing:()=>({duration:'1s'})})
assembly.dispose()
const finishes = createFinishes({size:256})
finishes.apply(model.group, {wood:'#a67233'})
for (const part of model.plan.parts) console.log(part.role,part.bounds?.max.y)
const all: readonly Kind[]=kinds
const rock=createTerrainMesh(model.group)
const localToWorld=new Matrix4().makeRotationZ(Math.PI/2)
const localRock=createTerrainMesh(model.group,{localToWorld})
const localGround:number|null=localRock.heightAt(0,0)
const site:Terrain={heightAt:(x,z)=>-1-z*.05,waterAt:x=>x>1?0:null,meshes:[rock],ceiling:2}
const jetty=buildStructure('boardwalk',path,{maxGrade:.12,freeboard:.46,headroom:2},site)
const route=createWalkSurface(site,{stepHeight:.28})
const data=route.add('jetty',describePlacement(jetty.plan))
const hit:number|null=rock.heightAt(2,0)
const step:'walk'|'wade'|'swim'=route.sample(2,0,.47).mode
const raise:number=rock.lift(jetty.plan.surfaces![0].points,{below:.06,above:1.75})
const wet=createWetness(jetty.group,site.waterAt!,{strength:.64})
wet.update(0)
wet.dispose()
wetGPU(jetty.group,0,{localToWorld}).update(x=>x>.3?1:null).dispose()
route.remove('jetty')
jetty.dispose()
// @ts-expect-error Water queries return absolute metres or null
buildStructure('pavilion',path,{}, {heightAt:()=>0,waterAt:()=>false})
// @ts-expect-error Terrain contact and wetness are not interchangeable
buildStructure('archBridge',path,{}, {waterAt:0})
buildStructure('picket',path,{openings:[{widthM:1,leafMode:'open'}]})
buildStructure('stoneStairs',path,{steps:10})
// @ts-expect-error Unrecognised structure
buildStructure('statue',path)
// @ts-expect-error Options belong to the requested family
buildStructure('boardwalk',path,{courseHeight:.25})
// @ts-expect-error Unsupported side
buildStructure('pergola',path,{trellis:'end'})
const pool=buildStructure('pool',path,{entry:'ledge',floor:'slope',cover:'slatted',progress:.4})
const drum=createCoverRig(pool)
drum.setProgress(1)
const top:number|undefined=pool.plan.pool?.waterY
const tip:number|undefined=describePlacement(pool.plan).cover?.tip.y
// @ts-expect-error The slat rig requires the entire basin
createCoverRig(buildStructure('poolCoping',path))
drum.dispose()
pool.dispose()
const hinged=buildStructure('yardFence',path,{gate:'double'})
const rig=createGateRig(hinged)
rig.setAngles(95,55)
const movingGate:import('konstruktjs').SiteData=rig.describe(new Matrix4(),p=>p.role==='gate-stile')
movingGate.colliders.map(c=>c.matrix.clone())
const activeOpening=rig.describe().openings[0]
if ('leaves' in activeOpening) activeOpening.leaves.map(l=>l.tip)
rig.dispose()
hinged.dispose()
const yard=prepareStructure('yardFence',path,{gate:'double',secondAngle:80})
const batch=yard.instantiate([{id:'gate',matrix:new Matrix4()}],'low')
batch.describe(0).colliders.map(({matrix})=>matrix.clone().invert())
const gap:number|undefined=batch.plan.gates?.[0].clearWidth
const deck=buildStructure('playTower',[{x:-1,z:0},{x:1,z:0}],{openings:['start','right']})
const [a,b]=deck.plan.connectors!
spanBetween('suspensionBridge',a,b,{sag:.22})
spanBetween('timberBridge',a,b,{style:'covered',supportBents:1})
const netLimits:[number,number]=axisLimits('playFrame',{mode:'net'})
approachTo('ladder',a,.8,{rungs:'flat'})
const dockRecipe=approachTo('shoreRamp',a,4,{startY:.035,railing:'left',maxGrade:.22,detail:'low'})
const street=buildStructure('road',path,{profile:'street',gutterWidth:.2,kerbHeight:.13,crossfall:.02})
const measuredRoad:RoadProfile|undefined=describePlacement(street.plan).road
const drainRecipe=drainAlongRoad(street.plan,'right',{cover:'grate',width:.4,minFall:.015})
const ditch=buildStructure(drainRecipe.kind,drainRecipe.points,drainRecipe.options)
const gradient:DrainProfile|undefined=ditch.plan.drain
const box=buildStructure('culvert',path,{width:3.7,skew:10,inlet:'left',inletY:-1.6,outletY:-1.75,paving:false})
const invertY:number|undefined=box.plan.culvert?.sections[0].invert.y
const crossingRoad=roadOnBridge(box.plan)
const boxGround=createDrainCut(box.plan,()=>0)
box.dispose()
// @ts-expect-error the two end levels already prescribe the channel gradient
buildStructure('culvert',path,{inletY:-1.6,outletY:-1.75,fall:.02})
const bank=buildStructure('revetment',path,{waterSide:'left',pileShape:'square',topY:1.75},{heightAt:()=>0,waterAt:1.2})
const topMode:'relative'|'absolute'|undefined=bank.plan.profile?.topMode
bank.dispose()
// @ts-expect-error a surveyed cap and a relative height are mutually exclusive
buildStructure('revetment',path,{topY:1.5,height:1})
const subsoil=createDrainCut(ditch.plan,()=>0)
subsoil(0,0)
// @ts-expect-error a measured drain requires a lateral side
drainAlongRoad(street.plan,'start')
ditch.dispose()
const snap=createSnapIndex({crossingTolerance:.02})
snap.add('street',street.plan)
snap.add('tower',describePlacement(deck.plan))
snap.add('survey',[{x:0,y:.15,z:0},{x:1,y:.3,z:2}])
const selected:SnapHit|null=snap.nearest({x:1,z:0,y:.1},{heightTolerance:.2,types:['connector','crossing']})
if(selected?.type==='connector') approachTo('shoreRamp',selected.connector,4)
if(selected?.type==='crossing') selected.otherId.toLowerCase()
// @ts-expect-error A surveyed line requires explicit elevations
snap.add('missing-height',[{x:3,z:1},{x:4,z:1}])
snap.remove('tower')
snap.clear()
measuredRoad?.sections.map(s=>s.center.y)
const bridgeRoad=roadOnBridge(buildStructure('archBridge',path,{profile:'masonry',paving:false}).plan)
approachTo('road',a,4,{profile:'country',shoulderWidth:.5})
buildStructure(bridgeRoad.kind,bridgeRoad.points,bridgeRoad.options).dispose()
// @ts-expect-error The arch already supplies the width
roadOnBridge(street.plan,{width:5})
buildStructure(dockRecipe.kind,dockRecipe.points,dockRecipe.options).dispose()
// @ts-expect-error The socket supplies endY
approachTo('shoreRamp',a,4,{endY:2})
describePlacement(deck.plan,new Matrix4())
const woody=buildStructure('livingWillow',path)
const p:[number,number][]|undefined=woody.plan.guides?.[0].path
const cap=buildStructure('courtWall',path,{capOverhang:.09})
const y:number|undefined=cap.plan.sections?.[0].right.plinthTopY
axisLimits('shadeSail')
// @ts-expect-error Gate type is specific to the yard fence planner
prepareStructure('yardFence',path,{gate:true})
// @ts-expect-error Rise belongs to the arch bridge
spanBetween('suspensionBridge',a,b,{rise:.3})
batch.dispose();yard.dispose();deck.dispose();cap.dispose();woody.dispose()
const shrine=prepareStructure('rotunda',path,{columns:8,steps:3,roof:'verdigris'})
const footprint:number|undefined=shrine.plan.rotunda?.outerRadius
const placed=describePlacement(shrine.plan)
const axis:number|undefined=placed.rotunda?.entrance.z
const landing:number|undefined=placed.rotunda?.steps.at(-1)?.y
const post=buildStructure('estateFence',path,{style:'scroll',gate:'double',masonry:'brick'})
const plinth:number|undefined=post.plan.bays?.[0].plinthTop
const opening=buildStructure('gardenPortal',path,{gate:'single',door:'green',parapet:'turned'})
const pivot=createGateRig(opening)
const jamb:number|undefined=opening.plan.portal?.sillY
const wall=buildStructure('vineyardWall',path,{parapet:'lattice',niches:'each'})
const coping:number|undefined=wall.plan.crowns?.[0].from.y
const arcade=buildStructure('arcade',path,{shape:'pointed',condition:'ruin'})
const offset:number|undefined=arcade.plan.arches?.[0].centerOffset
const flight=buildStructure('terraceStairs',path,{railing:'pipe'})
const run:number|undefined=flight.plan.stair?.run
const postY:number|undefined=flight.plan.rails?.[0].posts[1].position.y
// @ts-expect-error Keep a complete entrance bay on the centre axis.
buildStructure('rotunda',path,{columns:7})
// @ts-expect-error A recess is not a gate rig.
createGateRig(wall)
pivot.dispose();opening.dispose();shrine.dispose();post.dispose();arcade.dispose();flight.dispose();wall.dispose()
const siteGraph:SiteGraph={
  schemaVersion:'1.0.0',
  id:'typed-site',
  environment:{waterLevel:0,defaultDetail:'low'},
  nodes:[
    {id:'pier',type:'structure',kind:'boardwalk',points:[{x:0,z:0},{x:4,z:0}],options:{width:1.4}},
    {id:'ramp',type:'structure',kind:'shoreRamp'}
  ],
  edges:[{type:'approach',target:'ramp',to:{node:'pier',connectorId:'end'},run:2}]
}
const check=validateSiteGraph(siteGraph)
const checkOk:boolean=check.valid
const compiled=compileSite(siteGraph,{terrain:()=>0})
compiled.setWaterLevel(0.25)
const verified:boolean=compiled.verify().accepted
const glbPromise:Promise<Uint8Array>=exportSiteGlb(compiled,{includeGraph:true})
const gltfBundlePromise=exportSiteGltf(compiled)
const portalForRig=buildStructure('gardenPortal',path,{gate:'double'})
const joints:JointDescriptor[]=describeJoints(portalForRig)
const unified:UnifiedRig=createRig(portalForRig)
unified.set({[joints[0].id]:45})
const structGlbPromise:Promise<Uint8Array>=exportStructureGlb(portalForRig,{includeAnimations:true})
const structGltfPromise=exportStructureGltf(portalForRig,{includeParts:true})
unified.dispose(); portalForRig.dispose()
compiled.dispose()
void checkOk; void verified; void glbPromise; void gltfBundlePromise; void structGlbPromise; void structGltfPromise
model.dispose()
finishes.dispose()
