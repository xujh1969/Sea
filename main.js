import * as THREE from 'three';
import { attribute, mix, pmremTexture, smoothstep, uniform, vec3 } from 'three/tsl';
import { GLTFLoader } from './vendor/examples/jsm/loaders/GLTFLoader.js';
import { coast, coastShape, createOcean, islandZ, islandWidth, islandDepth, lighthouse, shelter, waterY } from './ocean.js';
import { createCoast, createSky } from './scene.js?v=54-sky';
import { HDRLoader } from './vendor/examples/jsm/loaders/HDRLoader.js';
import { daylightAt,daylightYaw,secondsAtHour,solarCloudLimits,sunDirection,sunriseStart } from './lighting.js?v=2-start-time';
import { refineBoat } from './details.js?v=2';
import { groundCoverLayer, loadEnvironment } from './environment.js?v=10';
import { loadSurface } from './materials.js';
import { createWhitecaps } from './whitecaps.js';
import { breakerSurfaceLayer, createHeroWave } from './hero-wave.js';
import { createWake } from './wake.js';
import { createBowWater } from './bow.js?v=4-richwave';
import { createCoastalSpray,createRainRipples } from './surf.js?v=53-shrubs';
import { createSeaLife, waterLifeLayer } from './life.js';
import { createMarineAudio } from './audio.js?v=18-retry';
import { contactsOuterIsland, createOuterDepth, createOuterIslands, islandLanternSite, islandOutline, outerElevationAt, outerIslands } from './islands.js?v=56-strata';
import { createReefSplats } from './reef-splats.js?v=54-splats';
import { createPost } from './post.js?v=8';
import { battleSpawn, battleWeatherAt, createBattle, loadBattleFleet } from './naval.js?v=54-range';
const $=s=>document.querySelector(s);
const notice=$('#notice'), loading=$('#loading');
const loadingStep=$('#loading-step'), loadingProgress=$('#loading-progress');
const loadingDetail=$('#loading-detail'),loadingRenderer=$('#loading-renderer'),loadingTip=$('#loading-tip');
const loadingStarted=performance.now();
let tipIndex=-1;
const renderChoice=new URL(location.href);
if(renderChoice.searchParams.has('webgpu')){
  renderChoice.searchParams.delete('webgpu');
  loadingRenderer.textContent='改用 WebGL2（默认）';
}else{
  renderChoice.searchParams.set('webgpu','');
  loadingRenderer.textContent='改用 WebGPU（实验）';
}
loadingRenderer.href=renderChoice.href;
const loadingTimer=setInterval(updateLoadingDetail,1000);
function updateLoadingDetail(){
  const seconds=Math.floor((performance.now()-loadingStarted)/1000);
  if(seconds>=8)loadingRenderer.hidden=false;
  loadingDetail.textContent=loadingProgress.hidden?'':loadingProgress.value+'% · 已用 '+seconds+' 秒';
}
function showLoading(text,percent){
  loadingStep.textContent=text;
  if(percent!==undefined)loadingProgress.value=percent;
  updateLoadingDetail();
}
async function loadingStage(text,percent){
  showLoading(text,percent);
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
}
const params=new URLSearchParams(location.search);
const inBattle=params.has('battle');
const sailingTips=inBattle?['W / ↑ 加速，S / ↓ 减速。停稳后长按可倒船。','用鼠标或空格齐射，5 / 6 / 7 选弹。','过关后抽奖，按 X 使用奖励武器（机枪按住连射）。']:
  ['W / ↑ 加速，S / ↓ 减速或倒车。','A / D 或左右方向键转舵。','1 / 2 / 3 切换视角，R 回到码头。'];
loadingTip.onclick=()=>{
  tipIndex=(tipIndex+1)%sailingTips.length;
  $('#loading-hint').textContent=sailingTips[tipIndex];
  loadingTip.textContent='下一条操作';
};
if(inBattle){
  document.querySelector('header p').textContent='黑帆遭遇战';
  document.body.id='battle-mode';
  const mapToggle=$('#map-toggle'),mapCanvas=$('#map'),viewPicker=$('#battle-views');
  mapToggle.hidden=viewPicker.hidden=false;
  document.querySelector('[data-view="1"]').textContent='2 斜俯视';
  // 视角按钮与设置选项（首页/航线、天气、声音）统一放到同一行工具条。
  viewPicker.append(...document.querySelectorAll('[data-view]'));
  viewPicker.append(...$('#views').children);
  mapCanvas.hidden=true;
  mapToggle.addEventListener('click',()=>{
    mapCanvas.hidden=!mapCanvas.hidden;
    mapToggle.setAttribute('aria-expanded',String(!mapCanvas.hidden));
    mapToggle.textContent=mapCanvas.hidden?'地图':'收起地图';
    mapToggle.blur();
  });
}
const sunrisePreview=params.has('sunrise');
const numericParam=(key,fallback)=>{const value=Number(params.get(key));return params.has(key)&&Number.isFinite(value)?value:fallback;};
// Debug start time: ?t=<cycle seconds> or ?hour=<displayed hour>. Either one overrides ?sunrise.
const startSeconds=params.has('t')?numericParam('t',0):params.has('hour')?secondsAtHour(numericParam('hour',13.5)):sunrisePreview?sunriseStart:0;
// Debug teleport: ?at=x,z[,yawDegrees] places the boat somewhere else at start and on every reset.
const atParam=params.get('at')?.split(',').map(Number);
try { await start(); }
catch(error){
  showLoading('场景启动失败，请刷新页面重试');
  clearInterval(loadingTimer);loadingRenderer.hidden=false;
  loadingProgress.hidden=true;updateLoadingDetail();
  console.error(error);
}

async function createRenderer(forcedGL){
  let renderer,singleSample=false;
  // A GPU-process restart may temporarily return null for WebGL2 even on a fresh page.
  for(let attempt=0;attempt<4;attempt++){
    try{
      const adapter=!forcedGL&&attempt===0&&navigator.gpu
        ?await navigator.gpu.requestAdapter({featureLevel:'compatibility'}):null;
      // The scene uses core features. Keep optional driver extensions out of the device.
      const device=adapter?await adapter.requestDevice():undefined;
      singleSample=adapter?.info?.vendor==='amd'&&adapter.info.architecture==='gcn-5';
      // Compatibility-mode WebGPU rejects multisampled half-float targets, and every pass of the
      // HDR pipeline is RGBA16F. Keep MSAA for the WebGL2 fallback only; the post pipeline already
      // resolves edges with its own filter.
      renderer=new THREE.WebGPURenderer({device,compatibilityMode:true,antialias:!device&&!singleSample,forceWebGL:!device});
      await renderer.init();
      break;
    }
    catch(error){
      if(attempt===3)throw error;
      showLoading('正在恢复图形设备');
      await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)));
    }
  }
  renderer.onDeviceLost = (info) => {
    if (info.api === 'WebGPU' || renderer.backend.isWebGPUBackend) {
      const url=new URL(location.href);
      url.searchParams.set('webgl','');
      location.replace(url);
    } else {
      notice.textContent='图形设备中断，请刷新页面重试';
    }
  };
  return {renderer,singleSample};
}

async function start(){
  // Parallelize the network/decode work with graphics device initialization.
  const loader=new THREE.TextureLoader(), skyLoader=new HDRLoader();
  let loaded=0;
  // 托管平台会对瞬时并发请求返回 429 限流：限制并发数，并对被拒/挂起的请求做退避重试，
  // 否则加载界面会永远停在「正在读取场景资源」。
  async function retryable(task,attempt=0){
    let timer;
    try{
      return await Promise.race([task(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error('资源请求超时')),30000);
      })]);
    }catch(error){
      if(attempt>=4)throw error;
      showLoading('资源请求受限，正在重试…');
      await new Promise(resolve=>setTimeout(resolve,1000+1200*attempt));
      return retryable(task,attempt+1);
    }finally{
      clearTimeout(timer);
    }
  }
  const tasks=[
    ()=>createRenderer(!params.has('webgpu')||params.has('webgl')),
    ()=>loadSurface('ridge'),()=>loadSurface('wood'),()=>loadEnvironment(),
    ()=>loader.loadAsync('./assets/ridge-height.jpg'),()=>loader.loadAsync('./assets/napali-relief.png'),
    ()=>skyLoader.loadAsync('./assets/sky-day.hdr'),()=>skyLoader.loadAsync('./assets/sky-storm.hdr').catch(()=>null),
    ()=>loader.loadAsync('./assets/cliff-contours.png'),()=>loader.loadAsync('./assets/cliff-contours.jpg'),()=>loader.loadAsync('./assets/hillside-grass.jpg'),
    ()=>skyLoader.loadAsync('./assets/reflection-day.hdr'),()=>skyLoader.loadAsync('./assets/reflection-storm.hdr'),
    ()=>inBattle?loadBattleFleet():new GLTFLoader().loadAsync('./motorboat.glb')
  ];
  const results=new Array(tasks.length);
  let cursor=0;
  await Promise.all(Array.from({length:5},async()=>{
    while(cursor<tasks.length){
      const index=cursor++;
      results[index]=await retryable(tasks[index]);
      showLoading('正在读取场景资源 · '+(++loaded)+' / '+tasks.length,Math.round(loaded/tasks.length*16));
    }
  }));
  const [graphics,rock,wood,environment,rockHeight,coastalRelief,dayPhoto,stormPhoto,cliffRelief,cliffPhoto,grassPhoto,dayReflection,stormReflection,boatAsset]=results;
  await loadingStage('正在生成天空、海岸与码头',18);
  const {renderer,singleSample}=graphics;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  const bestRatio=Math.min(devicePixelRatio*(singleSample?1.25:1),1.25);
  let pixelRatio=bestRatio;
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.08;
  document.body.prepend(renderer.domElement);
  renderer.domElement.style.zIndex='0';
  for(const e of document.querySelectorAll('header,aside,footer,#notice')) e.style.zIndex='1';
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(inBattle?65:58,1,.13,410);
  // The cinematic pipeline is optional: any device that cannot build it keeps the direct path.
  let post=null;
  try{ if(!new URLSearchParams(location.search).has('direct'))post=createPost(renderer,scene,camera); }
  catch(error){ console.warn('后期管线不可用，已回退到直接渲染',error); }
  const [sunX,sunY,sunZ]=sunDirection;
  const sun=new THREE.DirectionalLight('#ffe4ba',2.15);
  sun.position.set(sunX*100,sunY*100,sunZ*100);
  sun.castShadow=renderer.shadowMap.enabled;
  sun.shadow.mapSize.set(512,512);
  Object.assign(sun.shadow.camera,{left:-5.5,right:5.5,top:5.5,bottom:-5.5,near:72,far:130});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias=.024;sun.shadow.bias=-.00023;sun.shadow.radius=2;
  sun.shadow.autoUpdate=false;sun.shadow.needsUpdate=true;
  scene.add(sun.target);
  const bayFill=new THREE.DirectionalLight('#c5deeb',.66);
  bayFill.position.set(-42,58,86);
  const ambient=new THREE.HemisphereLight('#bed8f1','#40494a',1.6);
  scene.add(sun,bayFill,ambient);
  // The ambient and fill lights take the colour of the twilight sky, otherwise the island stays
  // cool green while the sky and the sea turn orange.
  const daySkyTint=new THREE.Color('#bed8f1'), duskSkyTint=new THREE.Color('#f08a63');
  const dayGroundTint=new THREE.Color('#40494a'), duskGroundTint=new THREE.Color('#7a4636');
  const dayFillTint=new THREE.Color('#c5deeb'), duskFillTint=new THREE.Color('#f29a78');
  dayPhoto.mapping=THREE.EquirectangularReflectionMapping;
  cliffPhoto.colorSpace=THREE.SRGBColorSpace;cliffPhoto.anisotropy=8;
  grassPhoto.colorSpace=THREE.SRGBColorSpace;grassPhoto.wrapS=grassPhoto.wrapT=THREE.RepeatWrapping;grassPhoto.anisotropy=8;
  const sky=createSky(scene,dayPhoto,stormPhoto??dayPhoto);
  const {cullPlants,beacon,lamp,shoreTime,stormWet,beamWet,beamPhase,terrainHeight,elevationAt,updateSunShadow}=createCoast(scene,rock,wood,environment,rockHeight,coastalRelief,cliffRelief,cliffPhoto,grassPhoto,sky);
  await loadingStage('正在构建海面与离岸岛屿',23);
  const outerDepth=createOuterDepth();
  // 两种模式都启用同一套浪花技法；sailing 只决定护卫舰与机动艇各自的船体尺度。
  const ocean=createOcean(terrainHeight,sky,outerDepth,inBattle,true);
  const updateIslands=createOuterIslands(scene,rock,sky);
  const islandLanterns=outerIslands.map(islandLanternSite);
  const reefAngle=4.08, mainReef=coastShape(reefAngle)*1.014;
  const [outerReefX,outerReefZ]=islandOutline(outerIslands[2],1.31,1.062);
  const updateReefSplats=createReefSplats(scene,sky,[
    {x:Math.cos(reefAngle)*islandWidth*mainReef,y:-.25,z:islandZ+Math.sin(reefAngle)*islandDepth*mainReef,turn:-2.58,scale:2.75,asset:'cliff-splats.bin'},
    {x:outerReefX,y:-.40,z:outerReefZ,turn:.51,scale:1.55,asset:'reef-splats.bin'}
  ]);
  camera.layers.enable(waterLifeLayer);
  const reflectionCamera=ocean.reflectionSource.reflector.getVirtualCamera(camera);
  reflectionCamera.layers.disable(waterLifeLayer);
  camera.layers.enable(breakerSurfaceLayer);
  reflectionCamera.layers.disable(breakerSurfaceLayer);
  camera.layers.enable(groundCoverLayer);
  reflectionCamera.layers.disable(groundCoverLayer);
  await loadingStage('正在准备浪花与海洋生物',28);
  const featuredBreaker=createHeroWave(scene,ocean.reflectionSource,ocean.breaker);
  const whitecaps=createWhitecaps(scene);
  ocean.bottom.layers.set(waterLifeLayer);
  scene.add(ocean.bottom,ocean.mirror,ocean.mesh);
  const coastalSpray=createCoastalSpray(scene,elevationAt), rainRipples=createRainRipples(scene), bowWater=createBowWater(scene,ocean.hullWash,inBattle,true), wake=createWake(scene);
  const seaLife=createSeaLife(scene);
  const sound=createMarineAudio($('#sound'));
  const introCamera=sunrisePreview?new THREE.Vector3(-4,6.3,13):new THREE.Vector3(-5,9,40);
  const introAim=sunrisePreview?new THREE.Vector3(63,3.2,14):new THREE.Vector3(27,5,-18);
  await loadingStage(inBattle?'正在组装舰队与船帆':'正在组装船体与甲板',32);
  const model=inBattle?boatAsset[0].scene:boatAsset.scene;
  const boatWet=inBattle?uniform(0):refineBoat(model);
  const cloudCover=smoothstep(.12,1.82,sky.weather);
  // Prefiltered from the same HDR skies offline, avoiding convolution passes during the first live frame.
  for(const map of [dayReflection,stormReflection]){
    map.isPMREMTexture=true;map.mapping=THREE.CubeUVReflectionMapping;
    map.minFilter=map.magFilter=THREE.LinearFilter;
  }
  const boatRadiance=mix(pmremTexture(dayReflection).mul(.81),pmremTexture(stormReflection).mul(.48),cloudCover)
    .mul(mix(1,.21,sky.night)).mul(mix(1,.76,sky.dusk))
    .mul(mix(vec3(1,1,1),vec3(1.55,1.02,.74),sky.dusk.mul(sky.solarClear)));
  // The same prefiltered sky now lights the island, the dock, the trees and the towers, not just the hull.
  scene.environmentNode=boatRadiance;
  scene.environmentIntensity=.62;
  model.traverse(obj=>{
    if(!obj.isMesh)return;
    obj.castShadow=true;obj.receiveShadow=true;
    if(obj.material.isMeshPhysicalMaterial||obj.material.metalness>.45){
      obj.material.envNode=boatRadiance;
      obj.material.envMap=dayReflection;
      obj.material.envMapRotation.y=daylightYaw;
      obj.material.envMapIntensity=1;
    }
  });
  model.rotation.y=Math.PI;
  const boat=new THREE.Group();
  if(!inBattle)boat.add(model);
  boat.rotation.order='YXZ';scene.add(boat);
  // 主岛与外围四岛合并后的地形高度（海上是负的深水值）。
  const terrainAt=(x,z)=>Math.max(Math.abs(x)<108&&z>-123&&z<42?elevationAt(x,z):-Infinity,outerElevationAt(x,z));
  const battle=inBattle?createBattle(scene,camera,boat,boatAsset,renderer.domElement,{
    cannonReport:sound.cannonReport,hullExplosion:sound.hullExplosion,impact:sound.impact,waveImpact:sound.waveImpact,weapon:sound.weapon,
    returnToPort,wood,
    canSail:(x,z)=>elevationAt(x,z)<-1.1&&!contactsOuterIsland(x,z),
    // 主岛和外围岛的地形高度都算进去：炮弹会在岛上炸开，特写镜头也不会钻进山体。
    groundAt:(x,z)=>terrainAt(x,z)
  }):null;
  const offset=new THREE.Vector3(), aim=new THREE.Vector3(), look=new THREE.Vector3(), sunScreen=new THREE.Vector3();
  const keys=new Set(), map=$('#map').getContext('2d');
  let x,z,yaw,speed,target=0,t=0,elapsed=0,view=0,resetCamera=true,hud=0;
  let blocked=false,hullBlocked=false,reverseHold=0,heaveSpeed=0,settleHull=true,escape=null;
  let stage=0, weather=0, weatherFloor=0, mode='auto';
  const weatherPicker=$('#weather'), clockDisplay=$('#local-time'), headingDisplay=$('#heading');
  const compassPoints=['北','东北','东','东南','南','西南','西','西北'];
  let dayStarted=performance.now(),firstFrame=true;
  const sunFacing=new THREE.Vector3();
  const daySun=new THREE.Color('#ffe4ba'), sunsetSun=new THREE.Color('#ff973e'), moonSun=new THREE.Color('#9bbff3');
  function returnToPort(){
    ({x,z,yaw}=battleSpawn);
    speed=target=heaveSpeed=0;
    blocked=hullBlocked=false;reverseHold=0;escape=null;settleHull=true;resetCamera=true;wake.reset();
  }
  function reset(){
    x=battle?battleSpawn.x:15;z=battle?battleSpawn.z:15;yaw=battle?battleSpawn.yaw:Math.PI/2;
    if(atParam&&atParam.length>=2&&Number.isFinite(atParam[0])&&Number.isFinite(atParam[1])){
      x=atParam[0];z=atParam[1];
      if(Number.isFinite(atParam[2]))yaw=THREE.MathUtils.degToRad(atParam[2]);
    }
    dayStarted=performance.now()-startSeconds*1000;
    speed=0;target=0;blocked=hullBlocked=false;reverseHold=0;escape=null;heaveSpeed=0;settleHull=true;elapsed=0;resetCamera=true;wake.reset();
    seaLife.reset();coastalSpray.reset();bowWater.reset();featuredBreaker.reset();whitecaps.reset();stage=0;weather=weatherFloor=0;mode='auto';weatherPicker.value=mode;
    battle?.reset();
  }
  weatherPicker.addEventListener('change',()=>{mode=weatherPicker.value;weatherPicker.blur();});
  function resize(){renderer.setSize(innerWidth,innerHeight);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();post?.setSize(Math.round(innerWidth*pixelRatio),Math.round(innerHeight*pixelRatio));}
  addEventListener('resize',resize);resize();
  function selectView(n){view=n;resetCamera=true;for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',Number(b.dataset.view)===n);}
  const arrows=['ArrowUp','ArrowLeft','ArrowDown','ArrowRight'];
  addEventListener('keydown',e=>{
    if(arrows.includes(e.code)&&e.target instanceof HTMLSelectElement)return;
    // 焦点停在按钮/下拉框上时，空格原本会被浏览器用来激活该控件并直接返回，导致舷炮打不出来。
    // 这里只拦掉控件的默认行为（抽奖对话框里的按钮除外，那里空格要留给「抽取奖励」），按钮仍可用回车激活。
    if((e.target instanceof HTMLButtonElement||e.target instanceof HTMLSelectElement)&&e.code==='Space'&&!e.target.closest('dialog'))e.preventDefault();
    // 结算/港口界面下直接按 W A S D（或方向键）就开始这一关，不必去找按钮；按住不放的话开打后立刻起航。
    const moveKeys=['KeyW','KeyA','KeyS','KeyD',...arrows];
    // 特写期间按空格 / 回车 / Esc 跳过（开头 1.5 秒内不响应，免得开火的那一下直接跳过去）。
    if(battle?.finale&&!e.repeat&&(e.code==='Space'||e.code==='Enter'||e.code==='Escape')){battle.skipFinale();return;}
    // 过关后按回车或空格查看奖品；港口界面按 W A S D（或方向键）直接开始下一关。
    if(battle?.won&&!e.repeat&&(e.code==='Enter'||e.code==='Space')){battle.advance();return;}
    if(battle?.waiting&&!e.repeat&&moveKeys.includes(e.code))battle.advance();
    if(battle?.locked&&!moveKeys.includes(e.code))return;
    if(['KeyW','KeyA','KeyS','KeyD','KeyR','Digit1','Digit2','Digit3',...arrows].includes(e.code))e.preventDefault();
    if(battle&&(e.code==='Space'||e.code==='KeyX'||/^Digit[4567]$/.test(e.code)))e.preventDefault();
    keys.add(e.code);
    if(!e.repeat)battle?.key(e.code);
    if(e.code==='KeyR'&&!e.repeat)reset();
    if(/^Digit[123]$/.test(e.code))selectView(Number(e.code.at(-1))-1);
  });
  addEventListener('keyup',e=>keys.delete(e.code));
  addEventListener('blur',()=>keys.clear());
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{selectView(Number(b.dataset.view));b.blur();});
  const drops=620,rainArray=new Float32Array(drops*6),rainFade=new Float32Array(drops*2);
  const rainGeometry=new THREE.BufferGeometry();
  rainGeometry.setAttribute('position',new THREE.BufferAttribute(rainArray,3).setUsage(THREE.DynamicDrawUsage));
  rainGeometry.setAttribute('streakFade',new THREE.BufferAttribute(rainFade,1).setUsage(THREE.DynamicDrawUsage));
  const rainfall=uniform(0);
  const rainMaterial=new THREE.LineBasicNodeMaterial({color:'#c3d1d7',transparent:true,depthWrite:false});
  rainMaterial.opacityNode=attribute('streakFade','float').mul(rainfall);
  const rain=new THREE.LineSegments(rainGeometry,rainMaterial);
  rain.frustumCulled=false;rain.renderOrder=3;scene.add(rain);
  const dropSeeds=Array.from({length:drops},()=>[Math.random(),Math.random(),Math.random(),Math.random()]);
  reset();
  if(params.has('harbor'))battle?.enterHarbor();
  function drawMap() {
    const scale=battle?.54:.38,width=map.canvas.width,height=map.canvas.height,originZ=battle?20:-43;
    const px=q=>width*.48+q*scale,pz=q=>height*.50+(q-originZ)*scale;
    map.clearRect(0,0,width,height);
    map.font='11px system-ui,sans-serif';
    map.fillStyle='#adc5c3';map.fillText('北',width-20,17);
    map.fillStyle='#58736d';
    for(const island of outerIslands){
      map.beginPath();
      for(let i=0;i<=56;i++){
        const [ix,iz]=islandOutline(island,i/56*Math.PI*2);
        if(i===0)map.moveTo(px(ix),pz(iz));else map.lineTo(px(ix),pz(iz));
      }
      map.closePath();map.fill();
    }
    map.fillStyle='#d9ba80';
    for(const site of islandLanterns)map.fillRect(px(site.x)-1,pz(site.z)-1,2,2);
    map.fillStyle='#708a7d';map.beginPath();
    for(let i=0;i<=150;i++){
      const a=i/150*Math.PI*2,edge=coastShape(a);
      const hx=px(Math.cos(a)*islandWidth*edge),hz=pz(islandZ+Math.sin(a)*islandDepth*edge);
      if(i===0)map.moveTo(hx,hz);else map.lineTo(hx,hz);
    }
    map.closePath();map.fill();
    if(!battle){
      map.strokeStyle='#aacac37a';map.setLineDash([4,4]);map.beginPath();
      [[86,-81],[94,-45],[89,-10],[72,12],[45,16],[15,15]].forEach(([a,b],i)=>i?map.lineTo(px(a),pz(b)):map.moveTo(px(a),pz(b)));map.stroke();map.setLineDash([]);
    }
    map.fillStyle='#eec788';map.fillRect(px(lighthouse.x)-2,pz(lighthouse.z)-2,4,4);map.fillRect(px(15)-2,pz(9)-2,4,4);
    battle?.drawMap(map,px,pz);
    map.save();map.translate(THREE.MathUtils.clamp(px(x),7,width-7),THREE.MathUtils.clamp(pz(z),7,height-7));
    map.rotate(-yaw);map.fillStyle='#e5f6eb';map.beginPath();
    map.moveTo(0,6);map.lineTo(3.5,-3);map.lineTo(-3.5,-3);map.closePath();map.fill();map.restore();
  }
  function blocksBoat(x,z){
    return (Math.abs(x-15)<4.05&&z>-3.45&&z<12.6)||
      elevationAt(x,z)>-.54||(z<-13&&coast(x,z)<1.025)||contactsOuterIsland(x,z);
  }
  function findWater(x,z,yaw){
    for(let radius=.8;radius<=112;radius=radius<7?radius*1.7:radius+6){
      for(let i=0;i<16;i++){
        const angle=yaw+Math.PI+(i%2?1:-1)*Math.ceil(i/2)*Math.PI/8;
        const nx=x+Math.sin(angle)*radius,nz=z+Math.cos(angle)*radius;
        if(!blocksBoat(nx,nz))return {x:nx,z:nz};
      }
    }
    return null;
  }
  await loadingStage('正在生成海面、天气与船只着色器',36);
  let reflecting=true;
  renderer.onCompileBatch=(done,total)=>{
    const label=reflecting?'正在准备海面倒影':'正在准备场景材质';
    showLoading(label+' · '+done+' / '+total,(reflecting?36:58)+Math.floor(20*done/total));
  };
  renderer.onCompileProgress=(done,total)=>{
    showLoading('正在编译图形管线 · '+done+' / '+total,(reflecting?56:78)+Math.floor((reflecting?2:12)*done/total));
  };
  camera.position.copy(introCamera);camera.lookAt(introAim);
  sky.mesh.position.copy(camera.position);
  await new Promise(requestAnimationFrame);
  // Compile against the actual HDR pass, including off-camera ships and dormant weather.
  // Keep distant objects in the reflection pass until the final batch finishes.
  const hidden=[],culled=[];
  scene.traverse(node=>{
    if(!node.visible){hidden.push(node);node.visible=true;}
    if(node.frustumCulled){culled.push(node);node.frustumCulled=false;}
  });
  scene.updateMatrixWorld();camera.updateMatrixWorld();
  // Warm up the mirror separately, otherwise the first wave builds the entire reflected scene synchronously.
  const mirrorTarget=ocean.reflectionSource.reflector.getRenderTarget(reflectionCamera);
  const size=renderer.getDrawingBufferSize(new THREE.Vector2());
  mirrorTarget.setSize(Math.round(size.x*.5),Math.round(size.y*.5));
  try{
    ocean.mesh.visible=false;
    renderer.setRenderTarget(mirrorTarget);
    await renderer.compileAsync(scene,reflectionCamera);
    renderer.setRenderTarget(null);
    ocean.mesh.visible=true;
    reflecting=false;
    await loadingStage('正在准备场景材质',58);
    await (post?post.compile():renderer.compileAsync(scene,camera));
  }finally{
    for(const node of hidden)node.visible=false;
    for(const node of culled)node.frustumCulled=true;
    delete renderer.onCompileBatch;
    delete renderer.onCompileProgress;
  }
  battle?.finishCompile();
  await loadingStage('正在准备首帧光照与海面反射',92);
  dayStarted=performance.now()-startSeconds*1000;
  let last=performance.now(), fpsStart=last, frames=0, slowFrames=0, slowWindows=0;
  document.documentElement.dataset.renderer=renderer.backend.constructor.name;
  // ?debug exposes the scene handles and surfaces WebGPU validation errors on <html data-gpu-error>.
  if(params.has('debug')){
    window.__sea={scene,camera,renderer,boat,sky,battle};
    renderer.backend.device?.addEventListener?.('uncapturederror',e=>{
      document.documentElement.dataset.gpuError=(document.documentElement.dataset.gpuError||'')+' | '+(e.error?.message||String(e.error));
    });
    // 调试：派发 sea-debug-sink 事件可以直接击沉全部敌舰，用来验证最后一击特写；
    // 派发 sea-debug-fleet 事件把舰队场景树的状态写到 <html data-sea-fleet>。
    addEventListener('sea-debug-sink',()=>battle?.debugSink());
    addEventListener('sea-debug-fleet',()=>{document.documentElement.dataset.seaFleet=battle?.debugFleet();});
  }
  renderer.setAnimationLoop((now)=>{
    frames++;
    // WebGPU 设备挂起或持续掉到 3 FPS 以下时自动退回 WebGL2（每帧间隔连续 4 次 >350ms 才判定，避免切后台误伤）。
    if(renderer.backend.isWebGPUBackend){
      slowFrames=now-last>350?slowFrames+1:0;
      if(slowFrames>=4&&!sessionStorage.getItem('sea-webgl-fallback')){
        sessionStorage.setItem('sea-webgl-fallback','1');
        const fallback=new URL(location.href);
        fallback.searchParams.delete('webgpu');fallback.searchParams.set('webgl','');
        location.replace(fallback.href);return;
      }
    }
    if(now-fpsStart>1800){
      const sampled=frames*1000/(now-fpsStart);
      document.documentElement.dataset.fps=sampled.toFixed(1);
      // A single camera cut or first upload should not reallocate the whole HDR chain.
      slowWindows=sampled<29?slowWindows+1:0;
      if(t>4&&slowWindows>=2&&pixelRatio>.78){
        slowWindows=0;
        pixelRatio=Math.max(.78,pixelRatio-.14);
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(innerWidth,innerHeight);
        post?.setSize(Math.round(innerWidth*pixelRatio),Math.round(innerHeight*pixelRatio));
      }
      fpsStart=now;frames=0;
    }
    const realDt=Math.min((now-last)/1000,.05);
    // 击沉最后一艘敌舰的特写期间，海战模块会把时间放慢（先定格、再慢放）。
    const dt=realDt*(battle?.timeScale??1);last=now;t+=dt;elapsed+=dt;
    const daylight=daylightAt((now-dayStarted)/1000);
    sky.dusk.value=daylight.dusk;sky.night.value=daylight.night;
    sky.morning.value=Number(daylight.morning);
    sky.sun.value.set(...daylight.direction);
    updateSunShadow(sky.sun.value);
    const exposure=shelter(x,z);
    // The voyage advances only when the boat passes the relevant landmarks.
    if(!battle){
      if(stage===0&&x>66&&z<24)stage=1;
      if(stage===1&&z<-51&&exposure>.75)stage=2;
      if(stage===2&&Math.hypot(x-15,z-12)<10&&Math.abs(speed)<4)stage=3;
    }
    const requested=mode==='auto'?(battle?battleWeatherAt(elapsed):stage===3?.12:stage):Number(mode);
    weather=THREE.MathUtils.damp(weather,requested,requested>weather?.36:.27,dt);
    weatherFloor=THREE.MathUtils.damp(weatherFloor,Math.min(requested,1),.72,dt);
    const storm=THREE.MathUtils.smoothstep(weather,.78,1.85);
    const wet=THREE.MathUtils.smoothstep(weatherFloor,.10,.92);
    const amplitude=.39+.76*THREE.MathUtils.smoothstep(weather,0,2);
    const baseWave=(wx,wz)=>waterY(wx,wz,t,amplitude);
    featuredBreaker.beginFrame(t,storm,x,z,(reef,when,force,primary)=>{
      coastalSpray.impactAt(reef,when,force,baseWave);
      if(primary)sound.waveImpact(Math.hypot(reef.x-x,reef.z-z),force);
    });
    const wave=(wx,wz)=>baseWave(wx,wz)+featuredBreaker.heightAt(wx,wz);
    const throttle=keys.has('KeyW')||keys.has('ArrowUp'),brake=keys.has('KeyS')||keys.has('ArrowDown');
    if(battle?.active&&brake&&!throttle&&speed<=.17){
      reverseHold+=dt;
      target=reverseHold>.55?-1.8:0;
    }else if(battle){
      reverseHold=0;
      target=battle.adjustSpeed(target,dt,throttle,brake);
    }else if(brake&&!throttle){
      if(speed>.17){
        target=Math.max(0,target-dt*12);
        reverseHold=0;
      }else{
        reverseHold+=dt;
        target=reverseHold>.55?-2.65:0;
      }
    }else{
      reverseHold=0;
      target=Math.max(0,target);
      if(throttle)target=Math.min(14,target+dt*5);
    }
    speed=THREE.MathUtils.damp(speed,target,battle?(brake?2:1.5):brake?3.3:1.3,dt);
    if(target===0&&Math.abs(speed)<.12)speed=0;
    const steer=Number(keys.has('KeyA')||keys.has('ArrowLeft'))-Number(keys.has('KeyD')||keys.has('ArrowRight'));
    const rudder=Math.min(Math.abs(speed)/3,1);
    const steerPower=Math.max(rudder,(blocked||hullBlocked)?.58:battle?.active?.24:0);
    const oldX=x,oldZ=z,oldYaw=yaw;
    yaw+=(steer*(battle?.49:.75)*steerPower+Math.sin(t*1.9+x*.14)*exposure*storm*.19*Math.sin(yaw+.72)*Math.min(Math.abs(speed)/5,1))*dt;
    if(speed!==0){
      const nx=x+Math.sin(yaw)*speed*dt,nz=z+Math.cos(yaw)*speed*dt;
      if(!blocksBoat(nx,nz)){
        x=nx;z=nz;blocked=false;escape=null;
      }else if(speed<0&&brake&&(escape??=findWater(x,z,yaw))){
        const distance=Math.hypot(escape.x-x,escape.z-z);
        const step=Math.min(1,Math.abs(speed)*dt/Math.max(distance,.00001));
        x+=(escape.x-x)*step;z+=(escape.z-z)*step;
        blocked=blocksBoat(x,z);
        if(!blocked||step===1)escape=null;
      }else{
        blocked=true;speed=0;target=0;escape=null;
      }
    }
    if(battle?.active){
      const move=battle.movePlayer(oldX,oldZ,oldYaw,x,z,yaw,dt);
      ({x,z,yaw}=move);hullBlocked=move.blocked;
      if(hullBlocked){speed=0;target=0;escape=null;}
    }
    const fx=Math.sin(yaw),fz=Math.cos(yaw),rx=Math.cos(yaw),rz=-Math.sin(yaw);
    const forwardSpeed=Math.max(0,speed);
    const foreSpan=battle?7.4:2.8,aftSpan=battle?6.8:2.5,beam=battle?2.1:1.2;
    const center=wave(x,z), fore=wave(x+fx*foreSpan,z+fz*foreSpan), aft=wave(x-fx*aftSpan,z-fz*aftSpan);
    const port=wave(x-rx*beam,z-rz*beam), starboard=wave(x+rx*beam,z+rz*beam);
    // Let displacement follow the water supporting the hull, with inertia when a crest passes underneath.
    const support=center*.54+(fore+aft)*.23+.12;
    if(settleHull){boat.position.y=support;boat.rotation.x=boat.rotation.z=0;settleHull=false;}
    heaveSpeed=(heaveSpeed+(support-boat.position.y)*28*dt)*Math.exp(-4.2*dt);
    boat.position.set(x,boat.position.y+heaveSpeed*dt,z);
    sun.target.position.set(x,boat.position.y+.65,z);
    sunFacing.copy(sky.sun.value);
    sunFacing.y=Math.max(.032,sunFacing.y);
    sunFacing.lerp(sky.moon,daylight.night).normalize();
    sun.position.copy(sun.target.position).addScaledVector(sunFacing,100);
    // The hull shadow is tiny, so refresh it every frame instead of letting it trail at speed.
    sun.shadow.needsUpdate=true;
    // Hull inertia filters very short chop. Steering heel depends on actual movement through the water.
    const pitch=Math.atan2(aft-fore,foreSpan+aftSpan);
    const roll=Math.atan2(starboard-port,beam*2)-steer*.065*Math.min(Math.abs(speed)/8,1);
    boat.rotation.set(THREE.MathUtils.damp(boat.rotation.x,pitch,4.6,dt),yaw,THREE.MathUtils.damp(boat.rotation.z,roll,4.8,dt),'YXZ');
    const podTarget=seaLife.update({t,dt,x,z,speed:Math.abs(speed),wet,wave,heading:yaw});
    const sighting=podTarget!==null;
    const watchSide=sighting&&((podTarget.x-x)*rx+(podTarget.z-z)*rz)<0?-1:1;
    const side=view===2?2.45*watchSide:0, back=view===0?-13:view===1?0:-1.35;
    offset.set(x+fx*back+rx*side,center+(view===0?5.4:view===1?43:1.05),z+fz*back+rz*side);
    offset.y=Math.max(offset.y,wave(offset.x,offset.z)+.53);
    aim.set(x+fx*(view===0?14:22)-rx*(view===0?9:0),view===0?4.6:center+(view===1?0:-1.9),z+fz*(view===0?14:22)-rz*(view===0?9:0));
    if(view===1){
      offset.set(x+9,35,z+36);
      aim.set(x+fx*7,.85,z+fz*7);
    }
    if(view===2&&sighting)aim.set(podTarget.x,Math.max(podTarget.y,wave(podTarget.x,podTarget.z))+.1,podTarget.z);
    if(battle){
      if(view===0){
        offset.set(x-fx*31-rx*14,center+12,z-fz*31-rz*14);
        aim.set(x+fx*13+rx*6,center+3,z+fz*13+rz*6);
      }else if(view===1){
        offset.set(x+9,55,z+52);aim.set(x+fx*11,1,z+fz*11);
      }else{
        offset.set(x-fx*9-rx*8,center+3.7,z-fz*9-rz*8);
        aim.set(x+fx*14+rx*7,center+3.2,z+fz*14+rz*7);
      }
    }
    // 击沉最后一艘敌舰的特写：镜头绕着正在解体的敌舰转，位置由海战模块给出。
    const cinema=battle?.cinema;
    if(cinema){
      offset.set(cinema.x+Math.sin(cinema.angle)*cinema.radius,cinema.y+cinema.height,cinema.z+Math.cos(cinema.angle)*cinema.radius);
      // 机位始终高于浪面，陆地上再抬高到树冠以上，避免镜头入水或穿进山体、树林。
      const terrain=terrainAt(offset.x,offset.z);
      offset.y=Math.max(offset.y,wave(offset.x,offset.z)+1.4,terrain+(terrain>-.5?11:2.6));
      aim.set(cinema.x,cinema.y+cinema.look,cinema.z);
    }
    const dockView=!battle&&view===0&&stage===0?1-THREE.MathUtils.smoothstep(Math.hypot(x-15,z-15),1,14):0;
    offset.lerp(introCamera,dockView);aim.lerp(introAim,dockView);
    // 特写期间镜头按真实时间飞过去（世界此时是定住的），其余时候跟随游戏时间。
    const ease=resetCamera?1:1-Math.exp(-(cinema?realDt*3.2:dt*(view===0?4.5:view===1?3.8:9)));
    camera.position.lerp(offset,ease);look.lerp(aim,ease);camera.lookAt(look); resetCamera=false;
    if(cinema){
      // 飞向特写机位的途中也逐帧兜底：镜头任何时刻都在水面以上、地面以上。
      const ground=terrainAt(camera.position.x,camera.position.z);
      camera.position.y=Math.max(camera.position.y,wave(camera.position.x,camera.position.z)+1.2,ground+(ground>-.5?11:2.6));
      if(params.has('debug'))document.documentElement.dataset.seaCinema=[cinema.angle-cinema.base,cinema.radius,cinema.height,camera.position.y,ground].map(v=>v.toFixed(2)).join(',');
    }else if(document.documentElement.dataset.seaCinema)delete document.documentElement.dataset.seaCinema;
    // 我舰中弹时的镜头震动（由海战模块给出强度）。
    const shake=battle?.shake??0;
    if(shake>.003){
      const kick=shake*.9;
      camera.position.x+=(Math.random()-.5)*kick;camera.position.y+=(Math.random()-.5)*kick*.7;camera.position.z+=(Math.random()-.5)*kick;
      camera.rotation.z+=(Math.random()-.5)*shake*.024;camera.updateMatrixWorld();
    }
    const beat=t%15.8;
    const flash=(Math.max(0,1-Math.abs(beat-5.1)*16)*.82+Math.max(0,1-Math.abs(beat-5.38)*13)*.45)*storm;
    const {dusk,night}=daylight;
    const cloudAmount=Math.max(weather,weatherFloor*.94);
    const sunThroughCloud=1-THREE.MathUtils.smoothstep(cloudAmount,...solarCloudLimits);
    const coloredTwilight=dusk*sunThroughCloud;
    const direct=2.76*(1-THREE.MathUtils.smoothstep(weather,0,1.97))+.34;
    const visibleSun=Math.max(THREE.MathUtils.smoothstep(sky.sun.value.y,.001,.036),coloredTwilight*.34);
    sun.intensity=direct*(1-.52*coloredTwilight)*(1-night)*visibleSun*sunThroughCloud+night*(.15-wet*.09)+flash*5.9;
    sun.color.copy(daySun).lerp(sunsetSun,coloredTwilight).lerp(moonSun,night);
    ambient.color.copy(daySkyTint).lerp(duskSkyTint,coloredTwilight);
    ambient.groundColor.copy(dayGroundTint).lerp(duskGroundTint,coloredTwilight);
    bayFill.color.copy(dayFillTint).lerp(duskFillTint,coloredTwilight);
    bayFill.intensity=(.78-wet*.27)*(1-.79*night);
    ambient.intensity=(1.2-coloredTwilight*.42-wet*.22-storm*.17)*(1-.89*night)+flash*.22;
    lamp.material.emissiveIntensity=.34+night*2.25+wet*.48;
    beacon.visible=night>.03||wet>.017;
    ocean.hull.value.set(x,z,fx,fz);
    sky.weather.value=cloudAmount; ocean.weather.value=weather; ocean.amplitude.value=amplitude; ocean.wet.value=wet;
    rain.visible=wet>.015; rainfall.value=wet*(.084+storm*.134)*(view===1?.63:1);sky.flash.value=flash;sky.time.value=t;sky.bolt.visible=flash>.26;sky.mesh.position.copy(camera.position);
    cullPlants(camera);
    ocean.followCamera(camera.position);
    ocean.eye.value.copy(camera.position);ocean.clock.value=t;ocean.flash.value=flash;
    shoreTime.value=t;stormWet.value=wet;boatWet.value=wet;beamWet.value=wet;beamPhase.value=t;beacon.rotation.y=t*.56;
    for(let i=0;rain.visible&&i<drops;i++){
      const [a,b,c,density]=dropSeeds[i], k=i*6;
      const xx=camera.position.x+((a+t*.081)%1-.5)*46;
      const yy=camera.position.y+((b+10000-t*.57)%1-.41)*22;
      const zz=camera.position.z+((c+t*.027)%1-.5)*46;
      const distance=Math.hypot(xx-camera.position.x,yy-camera.position.y,zz-camera.position.z);
      const depth=THREE.MathUtils.smoothstep(distance,1.1,3.2)*(1-THREE.MathUtils.smoothstep(distance,12,32));
      const length=(.27+b*.59)*(view===1?.68:1)*(.72+storm*.58);
      const weight=depth*(.39+.54*a)*(1-THREE.MathUtils.smoothstep(density,.46+storm*.54,.55+storm*.54));
      rainArray[k]=xx;rainArray[k+1]=yy;rainArray[k+2]=zz;
      rainArray[k+3]=xx-(.15+storm*.30)*length;rainArray[k+4]=yy+length;rainArray[k+5]=zz-.085*length;
      rainFade[i*2]=weight*.29;rainFade[i*2+1]=weight;
    }
    if(rain.visible){
      rainGeometry.attributes.position.needsUpdate=true;
      rainGeometry.attributes.streakFade.needsUpdate=true;
    }
    featuredBreaker.draw(t,storm,baseWave);
    whitecaps.draw(t,dt,storm,camera.position,baseWave);
    wake.update({t,x:x-(battle?fx*5:0),z:z-(battle?fz*5:0),speed:forwardSpeed,fx,fz,wave});
    coastalSpray.update({camera,t,wave,x,z,storm});
    bowWater.update({t,dt,x,z,speed:forwardSpeed,fx,fz,wave,boat,storm});
    battle?.update({dt,realDt,x,z,yaw,wave,speed,target,throttle,brake,specialHeld:keys.has('KeyX'),rain:wet,roughness:storm,night});
    rainRipples.update({t,x,z,wet,wave});
    sound.update({wet,storm,exposure,speed:Math.abs(speed),beat,sailing:inBattle});
    if((hud+=dt)>.12){
      hud=0;if(!map.canvas.hidden)drawMap();
      document.documentElement.dataset.islandLod=updateIslands(camera.position);
      outerDepth.update(camera.position);
      document.documentElement.dataset.reefSplats=String(updateReefSplats(camera));
      // 航线图上方为北（-Z），船首在 yaw=0 时朝南（+Z）。
      const heading=THREE.MathUtils.euclideanModulo(180-THREE.MathUtils.radToDeg(yaw),360);
      const direction=compassPoints[Math.round(heading/45)%compassPoints.length];
      const degrees=String(Math.round(heading)%360).padStart(3,'0');
      headingDisplay.textContent=`船头 ${direction} · ${degrees}°`;
      $('#speed').innerHTML=Math.round(Math.abs(speed)*1.94)+(speed<-.12?' <small>节 · 倒车</small>':' <small>节</small>');
      const area=exposure<.45?'避风湾':exposure<.83?'灯塔岬角':'外海';
      const conditions=storm>.58?'雷暴':wet>.26?'细雨':'晴天';
      $('#zone').textContent=area+' · '+conditions;
      const minutes=Math.floor(daylight.hour*60)%1440;
      const pad=n=>String(n).padStart(2,'0');
      const phase=sunThroughCloud<.06?(night>.62?'夜晚':daylight.morning&&dusk>.18?'清晨':dusk>.35?'傍晚':'白天'):night>.81?'夜晚':daylight.morning&&dusk>.18?(sky.sun.value.y>.003?'日出':'黎明'):dusk>.78?(sky.sun.value.y<-.014?'晚霞':'日落'):dusk>.19?'傍晚':'白天';
      clockDisplay.textContent=pad(Math.floor(minutes/60))+':'+pad(minutes%60)+' · '+phase;
      document.documentElement.dataset.voyage=[x.toFixed(1),z.toFixed(1),yaw.toFixed(2),stage,sighting?1:0].join(',');
      notice.textContent=battle?(hullBlocked?'船体相抵，转舵或倒船脱离':blocked?'浅滩受阻，长按 S 或 ↓ 倒船脱浅':''):blocked?'船受阻，按住 S 倒车，或用 A / D 转向':sighting?'海豚正在船侧，按 3 观察':elapsed<10?(sunrisePreview&&daylight.morning&&dusk>.18?(sunThroughCloud<.06?'清晨云层遮住了太阳，按 W 或 ↑ 出航':sky.sun.value.y>.003?'太阳正在升起，按 W 或 ↑ 出航':'晨光已现，按 W 或 ↑ 出航'):'按 W 或 ↑ 离开码头，沿虚线驶向灯塔'):mode==='auto'&&stage===3&&wet>.3?'已回到码头，雨势正在减弱':'';
    }
    sky.updateLight(renderer);
    if(firstFrame)showLoading('正在合成首帧画面',96);
    // Light shafts march toward whichever body is up: the sun by day, the moon at night.
    if(post){
      const raySource=daylight.night>.5?sky.moon:sky.sun.value;
      sunScreen.copy(raySource).multiplyScalar(500).add(camera.position).project(camera);
      const rayOnScreen=sunScreen.z<1?1-THREE.MathUtils.smoothstep(Math.max(Math.abs(sunScreen.x),Math.abs(sunScreen.y)),1.05,2.1):0;
      const rayPower=daylight.night>.5?daylight.night*.62:THREE.MathUtils.smoothstep(sky.sun.value.y,-.04,.06);
      post.rayCenter.value.set(sunScreen.x*.5+.5,sunScreen.y*.5+.5);
      post.rayStrength.value=rayOnScreen*rayPower*sunThroughCloud*1.15;
      post.setRays(post.rayStrength.value>.004);
      post.exposure.value=1.08+daylight.night*.16+storm*.05;
      post.bloomStrength.value=.42+daylight.night*.14+storm*.06;
      post.clock.value=t;
      try{ post.render(); }
      catch(error){
        console.warn('后期管线运行出错，已回退到直接渲染',error);
        post=null;
        renderer.render(scene,camera);
      }
    }else renderer.render(scene,camera);
    if(firstFrame){
      firstFrame=false;performance.mark('sea-first-frame');
      performance.mark('sea-full-water');
      // Release the overlay only after the complete scene has submitted its first frame.
      requestAnimationFrame(()=>{
        clearInterval(loadingTimer);
        loadingProgress.value=100;
        document.body.classList.remove('starting');loading.hidden=true;
        performance.mark('sea-visible');
      });
    }
  });
}
