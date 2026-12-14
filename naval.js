import * as THREE from 'three';
import { attribute, instancedBufferAttribute, positionWorld, smoothstep, uniform } from 'three/tsl';
import { surfaceNoise } from './surface-noise.js';
import { GLTFLoader } from './vendor/examples/jsm/loaders/GLTFLoader.js';
import { rewardDialog } from './battle-rewards.js?v=2';
import { createBonusWeapons } from './bonus-weapons.js?v=5-samples';
import { cutMaterial, prepareHull, markHull, restoreHull } from './hull-damage.js?v=3';
import { createShotTrails } from './shot-trails.js?v=3';
import { hullOverlap, ramLosses } from './fleet-contact.js';
import { dressShipAsset, addLanterns, setLanternGlow } from './ship-dressing.js?v=12';

const ships=['ivory-frigate','black-cutter','black-brig'];
const ammunition=[
  {name:'实心弹',field:'hull',damage:34,reach:1,spread:1,aimHeight:.92},
  {name:'链弹',field:'rig',damage:47,reach:.82,spread:1.28,aimHeight:3.15},
  {name:'霰弹',field:'crew',damage:55,reach:.52,spread:1.5,aimHeight:1.65}
];
// These are encounter tuning values in game units.
const batteries=[
  {range:175,train:18,power:1,shots:6,reload:4.15,radius:.087},
  {range:125,train:15,power:.12,shots:3,reload:6.8,radius:.065},
  {range:150,train:17,power:.17,shots:4,reload:7.4,radius:.076},
  {range:175,train:17,power:.23,shots:5,reload:8.4,radius:.087}
];
// 战役共 8 关：先小股试探，再快艇群骚扰，最后是双桅主力与三桅舰决战。
const waves=[[1,2],[1,1,2],[1,2,2,3],[1,2,2,3,3],[1,1,1,2,2],[2,2,2,3],[1,1,2,3,3],[2,2,3,3,3]];
const approaches=[
  [220,68,80,31],[168,198,50,66],[-184,172,-38,62],[-206,-130,-86,-26],[145,-224,108,-65]
];
// 黑火药舷炮：初速放慢、重力加大，弹道才有明显的抛物线（300 米外弹道顶点约 25 米）。
const shotGravity=11.5, shotSpeed=72;
const poses=[3,1.5,0];
// 实测的船体宽度比例：从船中到船头/船尾每 10% 一个点（四艘船的轮廓几乎一致），略微放宽，
// 免得船头船尾的棱角漏在碰撞体外面。
const taperStern=[1.04,1.02,1,.99,.98,.96,.93,.89,.82,.70,.62];
const taperBow=[1.04,1.02,1,.98,.96,.93,.89,.84,.74,.58,.36];
function hullTaper(u){
  const a=Math.abs(u)*10,i=Math.min(9,Math.floor(a)),f=a-i,table=u>0?taperBow:taperStern;
  return table[i]+(table[i+1]-table[i])*f;
}
const scales=[.68,.63,.65,.66];
const widths=[2.5,1.5,2.0,2.65];
const ends=[9,5,7,9.6];
// 碰撞体按模型的实际轮廓来（模型尺寸 × 缩放）：半宽、舷墙顶高、半长、主桅顶高。
const hulls=[
  {width:2.24,top:2.6,length:9.38,mast:12.9},
  {width:1.04,top:1.15,length:4.03,mast:6.4},
  {width:1.72,top:1.85,length:6.72,mast:10.3},
  {width:2.55,top:3.5,length:10.08,mast:14.5}
];

export const battleSpawn={x:15,z:19,yaw:Math.PI/2};
// 调试：?level=5 直接从第 5 关开始（缺的舰船模型会一并加载）。
export function battleStartLevel(){
  const value=Number(new URLSearchParams(location.search).get('level'));
  return Number.isFinite(value)&&value>=1?Math.min(waves.length,Math.floor(value)):1;
}
export async function loadBattleFleet(){
  const loader=new GLTFLoader();
  const names=[...ships];
  if(waves[battleStartLevel()-1].includes(3))names.push('black-galleon');
  return Promise.all(names.map(name=>loader.loadAsync('./assets/fleet/'+name+'.glb')));
}

function fitShip(asset,index,root){
  asset.scene.rotation.y=Math.PI;
  asset.scene.scale.setScalar(scales[index]);
  root.add(asset.scene);
  const mixer=new THREE.AnimationMixer(asset.scene);
  const clip=asset.animations[0],action=mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;
  const masts=[],mounts=[[],[]];
  asset.scene.traverse(node=>{
    if(node.name.startsWith('Mast_'))masts.push(node);
    if(node.name.startsWith('Port_FX_'))mounts[0].push(node);
    if(node.name.startsWith('Starboard_FX_'))mounts[1].push(node);
  });
  const guns=Array.from({length:2},()=>({settledAt:0,loaded:-1,loading:-1,readyAt:0,early:0}));
  const ship={root,mixer,clip,action,masts,mounts,guns,hull:100,rig:100,crew:100,sailTime:1.5,sink:0,
    index,x:0,z:0,yaw:0,dx:0,dz:0,turnRate:0,hullDamage:null,burning:0};
  ship.hullDamage=prepareHull(ship);
  addLanterns(ship,asset.scene);
  return ship;
}
function pose(ship,time){
  const {clip,mixer,action}=ship;
  action.reset().play();
  mixer.setTime(Math.min(time+clip.tracks[0].times[0],clip.duration-.00007));
}

function rigSpeed(rig){
  return rig<=55?.15+.30*rig/55:.74+.26*rig/100;
}

export function battleWeatherAt(elapsed){
  const beat=elapsed%98;
  return beat<16||beat>=82?0:beat<38||beat>=65?1:2;
}

function createEffects(scene,camera){
  const colors={flash:0xffc46a,spark:0xff9b44,smoke:0xb4aea6,mist:0xe4f8ff,foam:0xe8faff,wood:0xb48357,fire:0xff662e,blast:0xff7a2e};
  const cloud=document.createElement('canvas');cloud.width=cloud.height=96;
  const ctx=cloud.getContext('2d');
  for(let i=0;i<21;i++){
    const angle=i*2.39996,r=Math.sqrt(i/21)*28,x=48+Math.cos(angle)*r,y=46+Math.sin(angle)*r,rad=11+i%4*3;
    const gradient=ctx.createRadialGradient(x,y,0,x,y,rad);
    gradient.addColorStop(0,'rgba(255,255,255,.38)');gradient.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=gradient;ctx.fillRect(x-rad,y-rad,rad*2,rad*2);
  }
  const cloudMap=new THREE.CanvasTexture(cloud);
  // 水滴与水雾用一张边缘完全淡出的圆点：实心低面数球体拉长后是硬边多边形，一眼就能看出三角形。
  const dot=document.createElement('canvas');dot.width=dot.height=64;
  const dctx=dot.getContext('2d'),dgrad=dctx.createRadialGradient(32,32,0,32,32,32);
  dgrad.addColorStop(0,'rgba(255,255,255,1)');dgrad.addColorStop(.26,'rgba(255,255,255,.8)');
  dgrad.addColorStop(.58,'rgba(255,255,255,.3)');dgrad.addColorStop(1,'rgba(255,255,255,0)');
  dctx.fillStyle=dgrad;dctx.fillRect(0,0,64,64);
  const dropMap=new THREE.CanvasTexture(dot);
  // Shared batches keep a full volley at four draws per view.
  const pose=new THREE.Object3D();
  function makePool(count,map,glow){
    const alpha=new THREE.InstancedBufferAttribute(new Float32Array(count),1).setUsage(THREE.DynamicDrawUsage);
    const material=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,toneMapped:!glow,
      map,blending:glow?THREE.AdditiveBlending:THREE.NormalBlending});
    material.opacityNode=instancedBufferAttribute(alpha);
    const billboard=!!map;
    const mesh=new THREE.InstancedMesh(billboard?new THREE.PlaneGeometry():new THREE.SphereGeometry(1,7,5),material,count);
    mesh.setColorAt(0,new THREE.Color());
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.count=0;mesh.frustumCulled=false;mesh.renderOrder=glow?6:billboard?5:4;scene.add(mesh);
    const slots=Array.from({length:count},()=>({position:new THREE.Vector3(),color:new THREE.Color(),life:0,age:0}));
    return {mesh,billboard,alpha,slots,cursor:0};
  }
  const smoke=makePool(100,cloudMap,false),glow=makePool(64,cloudMap,true),spray=makePool(160,dropMap,false),solid=makePool(192,null,false);
  const pools=[smoke,glow,spray,solid];
  // 水花是不受光的贴片，夜里要跟着天色压暗，否则整团发白。
  const nightTint=new THREE.Color(1,1,1),tinted=new THREE.Color();
  function emit(kind,at,velocity,life,size){
    const pool=kind==='smoke'||kind==='mist'?smoke:kind==='foam'?spray:kind==='wood'?solid:glow;
    const p=pool.slots[pool.cursor++%pool.slots.length];
    p.kind=kind;p.age=0;p.life=life;p.size=size;p.velocity=velocity;
    p.position.copy(at);p.color.setHex(colors[kind]);
    // 水滴拉成竖直的细条（顺着速度方向），不再随机旋转成杂乱的多边形。
    p.angle=kind==='mist'?(Math.random()-.5)*.4:kind==='foam'?(Math.random()-.5)*.36:Math.random()*Math.PI;
    if(pool===glow){
      p.color.multiplyScalar(kind==='flash'?6:kind==='blast'?2.2:3);
      if(kind!=='blast')p.size*=2.65;
    }
  }
  // 落水处一圈低矮的碎浪。原先每扇区只有三排顶点、顶上是一根根尖刺，32 根高三角形一眼就能看出来；
  // 现在每个扇区 6 排顶点、上下两端都淡出，浪尖压到膝盖高，再用世界空间噪声在片元里撕出不规则的泡沫边。
  const rings=16,sectors=36,rows=6,stride=rings*sectors*rows;
  const impacts=[],splash=new THREE.BufferGeometry();
  const xyz=new THREE.BufferAttribute(new Float32Array(stride*3),3).setUsage(THREE.DynamicDrawUsage);
  const rgba=new THREE.BufferAttribute(new Float32Array(stride*4),4).setUsage(THREE.DynamicDrawUsage);
  // 索引每帧按落点的远近重写：近处 36 个扇区全画，中距离隔一个扇区画一个，远处不画碎浪、只留水雾。
  const order=new THREE.BufferAttribute(new Uint16Array(rings*sectors*(rows-1)*6),1).setUsage(THREE.DynamicDrawUsage);
  splash.setAttribute('position',xyz);splash.setAttribute('color',rgba);splash.setIndex(order);
  splash.setDrawRange(0,0);
  const crownLight=uniform(new THREE.Color(1,1,1)),tone=attribute('color','vec4');
  const grain=surfaceNoise(positionWorld.mul(3.3)),fine=surfaceNoise(positionWorld.mul(9.1).add(grain.mul(.7)));
  const crownMaterial=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide});
  crownMaterial.colorNode=tone.rgb.mul(fine.mul(.14).add(.9)).mul(crownLight);
  crownMaterial.opacityNode=tone.a.mul(smoothstep(-.62,.22,grain.add(fine.mul(.5)).add(tone.a.mul(.75))));
  const crown=new THREE.Mesh(splash,crownMaterial);
  crownMaterial.forceSinglePass=true;crown.frustumCulled=false;crown.renderOrder=3;scene.add(crown);
  function updateCrowns(dt,wave){
    let v=0,k=0;
    for(let i=impacts.length-1;i>=0;i--){
      const hit=impacts[i],age=hit.age+=dt;
      if(age>=1.9){impacts.splice(i,1);continue;}
      if(hit.lod>1)continue;
      const fade=1-age/1.9,lift=Math.max(0,age*(12-10*age)),step=hit.lod?2:1,base=v;
      // 每个落点只采 5 次浪面，其余顶点走局部平面（和船头水花同一做法）。
      const level=wave(hit.x,hit.z),sx=wave(hit.x+.6,hit.z)-wave(hit.x-.6,hit.z),sz=wave(hit.x,hit.z+.6)-wave(hit.x,hit.z-.6);
      for(let j=0;j<sectors;j+=step){
        const a=j*Math.PI*2/sectors+hit.spin,dx=Math.cos(a),dz=Math.sin(a),jitter=hit.noise[j];
        const radius=(.34+age*1.46)*(.85+jitter*.3),height=lift*(.1+jitter*.26),tip=radius*(.7+jitter*.5);
        for(let row=0;row<rows;row++){
          const s=row/(rows-1),up=Math.max(0,(s-.2)/.8);
          // 最外一圈贴着海面淡出 → 浪根 → 向上内收的浪尖。
          const reach=row===0?radius*(1.3+jitter*.5):radius+(tip-radius)*Math.pow(up,1.25);
          const x=hit.x+dx*reach,z=hit.z+dz*reach;
          xyz.setXYZ(v,x,level+sx*(x-hit.x)+sz*(z-hit.z)+(row===0?-.1:.07)+height*Math.pow(up,.85),z);
          rgba.setXYZW(v,.72+.2*s,.93+.06*s,1,fade*Math.pow(Math.sin(Math.PI*s),1.35)*(.42+jitter*.5));v++;
        }
      }
      for(let j=0;j<sectors;j+=step){
        // 顶点是按 step 连续写的：第 j 个扇区在 base + (j/step)*rows，不是 base + j*rows。
        const a=base+(j/step)*rows,b=base+(((j+step)%sectors)/step)*rows;
        for(let row=0;row<rows-1;row++){
          order.array[k++]=a+row;order.array[k++]=b+row;order.array[k++]=a+row+1;
          order.array[k++]=a+row+1;order.array[k++]=b+row;order.array[k++]=b+row+1;
        }
      }
    }
    splash.setDrawRange(0,k);
    if(v)xyz.needsUpdate=rgba.needsUpdate=order.needsUpdate=true;
  }
  function burst(kind,at){
    const water=kind==='foam';
    // 近处给足细节，远处只留几团大的：落水点离镜头越远，水滴、水雾和碎浪网格越少。
    const far=camera.position.distanceTo(at),detail=water?(far<45?1:far<130?.5:.25):1,bulk=1/Math.sqrt(detail);
    const drops=Math.round((water?26:6)*detail);
    for(let i=0;i<drops;i++){
      const angle=i*2.39996+Math.random()*.6,r=1+Math.random()*2.8;
      const rise=water?4+Math.random()*7.5:1+Math.random()*3;
      emit(kind,at,new THREE.Vector3(Math.cos(angle)*r,rise,Math.sin(angle)*r),
        (water?1.12:.48)+Math.random()*.78,((water?.1:.10)+Math.random()*(water?.2:.18))*bulk);
    }
    if(water){
      if(impacts.length===rings)impacts.shift();
      // 扇区之间的起伏用低频正弦叠出来（相邻扇区连得起来），不用逐扇区随机数——否则外圈是一圈锯齿。
      const p1=Math.random()*6.283,p2=Math.random()*6.283,p3=Math.random()*6.283;
      const noise=Array.from({length:sectors},(_,j)=>{
        const a=j*Math.PI*2/sectors;
        return THREE.MathUtils.clamp(.5+.3*Math.sin(2*a+p1)+.2*Math.sin(5*a+p2)+.1*Math.sin(7*a+p3),0,1);
      });
      impacts.push({x:at.x,z:at.z,age:0,spin:Math.random()*6,lod:far<45?0:far<130?1:2,noise});
      // 中间一柱水雾：每团的起点、横向速度和高度都不同，叠起来是一根下窄上宽、边缘毛糙的水柱，
      // 而不是一个实心白锥。
      const plumes=Math.round(9*detail),rise=plumes>1?9/(plumes-1):0;
      for(let i=0;i<plumes;i++){
        const a=i*2.39996+Math.random(),spread=(.3+Math.random()*.9)*(i/plumes);
        emit('mist',new THREE.Vector3(at.x+Math.cos(a)*.3*Math.random(),at.y+i*.12,at.z+Math.sin(a)*.3*Math.random()),
          new THREE.Vector3(Math.cos(a)*spread,3.2+i*rise,Math.sin(a)*spread),1.2+i*.09,(1.45-i*.105)*bulk);
      }
    }
  }
  function update(dt,wave,night=0){
    updateCrowns(dt,wave);
    const dim=1-night;
    nightTint.setRGB(.17+.83*dim,.23+.77*dim,.33+.67*dim);
    crownLight.value.copy(nightTint);
    for(const {mesh,billboard,slots,alpha} of pools){
      let count=0;
      for(const p of slots){
        if(p.age>=p.life)continue;
        p.age+=dt;
        if(p.age>=p.life)continue;
        const u=p.age/p.life,mist=p.kind==='mist',foam=p.kind==='foam';
        p.position.addScaledVector(p.velocity,dt);
        if(!billboard||mist||foam)p.velocity.y-=dt*9;
        pose.position.copy(p.position);
        if(billboard){pose.quaternion.copy(camera.quaternion);pose.rotateZ(p.angle);}
        else pose.quaternion.identity();
        const size=p.size*(p.kind==='smoke'?1+u*3:mist?1+u*.85:p.kind==='blast'?1+u*2.3:1-u*.6);
        pose.scale.set(size,size*(mist?2.4-u:foam?1+Math.min(2.6,Math.abs(p.velocity.y)*.2):1),size);
        pose.updateMatrix();
        mesh.setMatrixAt(count,pose.matrix);
        mesh.setColorAt(count,foam||mist?tinted.copy(p.color).multiply(nightTint):p.color);
        alpha.setX(count++,(1-u)**(mist||foam?1.15:2)*(mist?.36:foam?.8:p.kind==='smoke'?.83:p.kind==='blast'?.9:1));
      }
      mesh.count=count;
      if(count)mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=alpha.needsUpdate=true;
    }
  }
  function clear(){
    impacts.length=0;splash.setDrawRange(0,0);
    for(const pool of pools){pool.mesh.count=0;for(const p of pool.slots)p.life=0;}
  }
  return {emit,burst,update,clear};
}

export function createBattle(scene,camera,boat,assets,canvas,{cannonReport,hullExplosion=()=>{},impact=()=>{},waveImpact=()=>{},weapon=()=>{},returnToPort,canSail,groundAt=()=>-Infinity,wood=null}){
  assets.forEach((asset,i)=>{if(asset)dressShipAsset(asset,wood,scales[i]);});
  const panel=document.querySelector('#battle-panel'),report=document.querySelector('#battle-report');
  const ammoButtons=[...panel.querySelectorAll('[data-ammo]')];
  const status=[...panel.querySelectorAll('[data-gun]')];
  const health=document.querySelector('#fleet-health'),action=document.querySelector('#battle-action');
  const bonusStatus=document.querySelector('#battle-bonus');
  const bonusButton=document.querySelector('#battle-special');
  const sailStatus=document.querySelector('#sail-status');
  const reticle=document.querySelector('#battle-reticle');
  panel.hidden=false;reticle.hidden=false;health.hidden=false;
  const player=fitShip(assets[0],0,boat);
  const enemies=[],fleet=[player],healthBars=[];
  const fx=createEffects(scene,camera);
  const trails=createShotTrails(scene,camera,shotGravity);
  const ray=new THREE.Raycaster(),ground=new THREE.Plane(new THREE.Vector3(0,1,0),-1.2);
  const pointer=new THREE.Vector2(.16,.08),point=new THREE.Vector3(),projected=new THREE.Vector3(),mastTop=new THREE.Vector3();
  const shells=[],scheduled=[];
  const shotGeometry=new THREE.SphereGeometry(1,8,5);
  const shotMaterial=new THREE.MeshBasicMaterial({color:'#3f2e27'});
  const tracerMaterial=new THREE.MeshBasicMaterial({color:'#ffd98a',toneMapped:false});
  // Compile the same materials that will be used by the first volley.
  const previews=[shotMaterial,tracerMaterial].map(material=>new THREE.Mesh(shotGeometry,material));
  const splinter=new THREE.BufferGeometry();
  for(const name of ['position','normal','color'])splinter.setAttribute(name,new THREE.Float32BufferAttribute([0,0,0],3));
  previews.push(new THREE.Mesh(splinter,cutMaterial));
  scene.add(...previews);
  function finishCompile(){scene.remove(...previews);splinter.dispose();previews.length=0;}
  const shotFrom=new THREE.Vector3(),shotTo=new THREE.Vector3(),localStart=new THREE.Vector3(),localEnd=new THREE.Vector3(),sample=new THREE.Vector3();
  let aim=null,sail=0,ammo=0,time=0,waveAt=()=>0,log='',logUntil=0,outcome='running',tick=0,wet=0,storm=0,level=0,shake=0;
  let pendingPrize=null,activePrize=null,bonusButtonHeld=false;
  const counters={volleys:0,hits:0,misses:0,enemyShots:0,enemyHits:0,enemyMisses:0,earlyEnemyShots:0,nearMisses:0,rams:0,ramSinks:0};
  const recentRams=new Map();
  let previousHUD='';
  const bonus=createBonusWeapons({scene,camera,boat,fx,launchGun:launchBonusGun,nearestEnemy,
    sweep:bonusCollision,hit:bonusImpact,report:tell,weapon});
  const openPrizes=rewardDialog(prize=>{
    if(outcome!=='won')return;
    pendingPrize=prize;activePrize=null;bonus.equip('');
    stopEffects();restore(player);sail=0;returnToPort();
    for(const ship of enemies)ship.root.visible=false;
    outcome=level===waves.length-1?'complete':'harbor';
  });
  bonusButton.addEventListener('click',()=>{key('KeyX');bonusButton.blur();});
  bonusButton.addEventListener('pointerdown',event=>{
    if(event.button!==0||activePrize?.id!=='machinegun')return;
    bonusButton.setPointerCapture(event.pointerId);bonusButtonHeld=true;
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture']){
    bonusButton.addEventListener(event,()=>{bonusButtonHeld=false;});
  }
  function tell(text){log=text;logUntil=time+2.6;}
  const hitOverlay=document.querySelector('#hit-flash');
  function hitFlash(){
    if(hitOverlay)hitOverlay.animate([{opacity:.95},{opacity:0}],{duration:560,easing:'ease-out'});
  }
  function stopEffects(){
    for(const entry of shells){trails.release(entry);entry.mesh.removeFromParent();}
    shells.length=scheduled.length=0;fx.clear();bonus.clear();bonusButtonHeld=false;
  }
  // ── 最后一击特写 ──────────────────────────────────────────────────────
  // 最后一艘敌舰被击沉时不再直接跳到抽奖：镜头追过去，时间先定格再慢放，
  // 看清爆炸、船体解体和沉没，全部沉下去之后才宣布本关结束。
  let finale=null,cinemaOn=false;
  const cinema={x:0,y:0,z:0,angle:0,radius:0,height:0,look:0};
  function hullPoint(ship,along,up=2.2){
    return new THREE.Vector3(ship.x+Math.sin(ship.yaw)*along,waveAt(ship.x,ship.z)+up,ship.z+Math.cos(ship.yaw)*along);
  }
  function explode(at,power){
    fx.emit('blast',at,new THREE.Vector3(0,1.1,0),.55+.25*power,3+2.4*power);
    for(let i=0;i<Math.round(6*power);i++){
      const angle=i*1.05+Math.random()*.7,r=(1.5+Math.random()*3.2)*power;
      fx.emit('blast',at,new THREE.Vector3(Math.cos(angle)*r,1.8+Math.random()*4*power,Math.sin(angle)*r),.75+Math.random()*.7,1.5+Math.random()*1.7*power);
    }
    for(let i=0;i<Math.round(10*power);i++){
      const angle=i*.62+Math.random()*.5,r=(2+Math.random()*5.2)*power;
      fx.emit('wood',at,new THREE.Vector3(Math.cos(angle)*r,3.4+Math.random()*7,Math.sin(angle)*r),1.2+Math.random()*1.3,.14+Math.random()*.2);
    }
    for(let i=0;i<Math.round(5*power);i++){
      fx.emit('smoke',new THREE.Vector3(at.x+(Math.random()-.5)*3,at.y+(Math.random()-.5)*1.4,at.z+(Math.random()-.5)*3),
        new THREE.Vector3((Math.random()-.5)*.9,1.3+Math.random()*1.4,(Math.random()-.5)*.9),2.4+Math.random()*1.8,1.6+Math.random()*1.4*power);
    }
    fx.burst('foam',new THREE.Vector3(at.x,waveAt(at.x,at.z)+.12,at.z));
    shake=Math.min(1,shake+.45+.4*power);
    hullExplosion(camera.position.distanceTo(at),1.1+power);
    waveImpact(camera.position.distanceTo(at),.9+.7*power);
  }
  // 按三角形重心把网格分成船艏、船艉两半：断口沿着三角形的边走，是参差不齐的。
  // 两半共用原来的顶点缓冲，只各建一份索引。
  function splitGeometry(geometry){
    const index=geometry.index,position=geometry.attributes.position;
    if(!index)return null;
    const groups=geometry.groups.length?geometry.groups:[{start:0,count:index.count,materialIndex:0}];
    const halves=[[],[]];
    for(const group of groups){
      const lists=[[],[]];
      for(let i=group.start;i<group.start+group.count;i+=3){
        const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
        ((position.getZ(a)+position.getZ(b)+position.getZ(c))/3<0?lists[0]:lists[1]).push(a,b,c);
      }
      halves[0].push(lists[0]);halves[1].push(lists[1]);
    }
    return halves.map(list=>{
      const half=new THREE.BufferGeometry(),order=[];
      for(const [name,attribute] of Object.entries(geometry.attributes))half.setAttribute(name,attribute);
      list.forEach((triangles,g)=>{
        if(!triangles.length)return;
        half.addGroup(order.length,triangles.length,groups[g].materialIndex);
        for(const value of triangles)order.push(value);
      });
      half.setIndex(order);
      if(geometry.boundingBox)half.boundingBox=geometry.boundingBox.clone();
      if(geometry.boundingSphere)half.boundingSphere=geometry.boundingSphere.clone();
      return half;
    });
  }
  // 沿龙骨中段把船拆开：横跨断口的网格按三角形分到船艏、船艉两半，桅杆各自倒向一边。
  // 资产空间里船头朝 -z，三组枢轴都挂在原来的模型根节点下，位置和姿态沿用原来的。
  function breakShip(ship){
    const stage=ship.root.children[0];
    // GLB 的场景根节点下面往往还套着一层总的空节点，零件在那一层里。
    let parts=stage;
    while(parts.children.length===1&&!parts.children[0].isMesh&&parts.children[0].children.length)parts=parts.children[0];
    const pivots={bow:new THREE.Group(),mid:new THREE.Group(),stern:new THREE.Group()};
    parts.add(pivots.bow,pivots.mid,pivots.stern);
    ship.root.updateMatrixWorld(true);
    const homes=[],center=new THREE.Vector3();
    const take=(node,pivot,hidden=false)=>{
      homes.push({node,parent:node.parent,position:node.position.clone(),quaternion:node.quaternion.clone(),scale:node.scale.clone(),hidden});
      pivot.attach(node);
    };
    for(const node of parts.children.slice()){
      if(pivots.bow===node||pivots.mid===node||pivots.stern===node)continue;
      if(node.name.startsWith('Mast_')){
        // 桅杆连同帆整体挂到所属的那一半上；正中的主桅单独算一份。
        take(node,node.position.z<-.5?pivots.bow:node.position.z>.5?pivots.stern:pivots.mid);
        continue;
      }
      const meshes=[];
      node.traverse(child=>{if(child.isMesh)meshes.push(child);});
      if(!meshes.length){
        // 空节点（炮位等）：跟着所在的那一半走。
        take(node,node.position.z<-.5?pivots.bow:node.position.z>.5?pivots.stern:pivots.mid);
        continue;
      }
      for(const mesh of meshes){
        const geometry=mesh.geometry;
        if(!geometry.boundingBox)geometry.computeBoundingBox();
        const spans=geometry.boundingBox.min.z<-1.5&&geometry.boundingBox.max.z>1.5;
        const halves=spans&&!geometry.morphAttributes.position?splitGeometry(geometry):null;
        if(halves){
          for(const [half,pivot] of [[halves[0],pivots.bow],[halves[1],pivots.stern]]){
            const piece=new THREE.Mesh(half,mesh.material);
            mesh.matrixWorld.decompose(piece.position,piece.quaternion,piece.scale);
            pivot.attach(piece);
          }
          take(mesh,pivots.mid,true);mesh.visible=false;
          continue;
        }
        center.copy(geometry.boundingBox.getCenter(center)).applyMatrix4(mesh.matrixWorld);
        stage.worldToLocal(center);
        take(mesh,center.z<-.5?pivots.bow:center.z>.5?pivots.stern:pivots.mid);
      }
    }
    if(ship.lanterns)take(ship.lanterns,pivots.mid);
    ship.broken={stage,homes,pivots};
    finale.parts={
      pivots,scale:stage.scale.x,foam:0,
      masts:ship.masts.map(mast=>({
        mast,angle:0,
        ...(mast.position.z<-.5?{axis:'x',rate:-.52,limit:1.5}:mast.position.z>.5?{axis:'x',rate:.4,limit:1.42}:{axis:'z',rate:.46,limit:1.46})
      }))
    };
  }
  function unbreak(ship){
    const broken=ship.broken;
    if(!broken)return;
    for(const home of broken.homes){
      home.parent.add(home.node);
      home.node.position.copy(home.position);home.node.quaternion.copy(home.quaternion);home.node.scale.copy(home.scale);
      home.node.visible=true;
    }
    for(const pivot of Object.values(broken.pivots))pivot.removeFromParent();
    ship.broken=null;ship.root.rotation.z=0;
  }
  // 特写机位：在我舰这一侧偏开约 65°、离敌舰 30 米；机位不能落在岛体里、不能离我舰太近，
  // 视线中段也不能被山体挡住。运镜只在机位左右各 20° 以内慢慢扫，不会绕到水下或穿进船体。
  function pickCameraAngle(ship){
    const toward=Math.atan2(player.x-ship.x,player.z-ship.z);
    for(const offset of [1.15,-1.15,.6,-.6,1.7,-1.7,Math.PI]){
      const angle=toward+offset;
      const x=ship.x+Math.sin(angle)*30,z=ship.z+Math.cos(angle)*30;
      if(groundAt(x,z)>1.2)continue;
      if(groundAt(ship.x+Math.sin(angle)*15,ship.z+Math.cos(angle)*15)>3)continue;
      if(Math.hypot(x-player.x,z-player.z)<26)continue;
      return angle;
    }
    return toward+Math.PI;
  }
  function startFinale(ship,at){
    if(finale)return;
    outcome='finale';preloadGalleon();
    Object.assign(cinema,{x:ship.x,y:waveAt(ship.x,ship.z),z:ship.z,base:pickCameraAngle(ship),angle:0,radius:34,height:7.5,look:3.2});
    cinema.angle=cinema.base-.22;
    cinemaOn=true;
    finale={ship,t:0,since:0,bursts:0,parts:null};
    explode(at,1);
  }
  function finishFinale(){
    const ship=finale.ship;
    unbreak(ship);ship.root.visible=false;
    finale=null;cinemaOn=false;outcome='won';
  }
  function skipFinale(){
    if(finale&&finale.t>1.5)finishFinale();
  }
  // t 用真实时间（镜头、节奏），dt 用放慢后的游戏时间（碎片和船体的运动）。
  function stepFinale(dt,realDt){
    const f=finale,ship=f.ship;
    f.t+=realDt;
    cinema.y=waveAt(ship.x,ship.z);
    cinema.angle=cinema.base+THREE.MathUtils.lerp(-.22,.22,THREE.MathUtils.clamp((f.t-.9)/7.7,0,1));
    cinema.radius=THREE.MathUtils.lerp(cinema.radius,30,1-Math.exp(-realDt*.42));
    cinema.height=THREE.MathUtils.lerp(cinema.height,6.5,1-Math.exp(-realDt*.3));
    cinema.look=THREE.MathUtils.lerp(cinema.look,1.5,1-Math.exp(-realDt*.35));
    ship.root.position.y=cinema.y;
    // 镜头飞到位之后，慢放里再炸几下（火药库殉爆），然后船体断开。
    if(f.t>1.3&&f.bursts<3&&f.t>1.3+f.bursts*.62){explode(hullPoint(ship,[6,-5,1.5][f.bursts]),.8);f.bursts++;}
    if(!f.parts&&f.t>3.2){breakShip(ship);explode(hullPoint(ship,0),1.5);}
    if(!f.parts)return;
    f.since+=dt;
    const {pivots,scale,masts}=f.parts,g=f.since;
    // 船艏前倾、沉得快；船艉先微微翘起再跟着沉；主桅留在水面上久一点。
    pivots.bow.position.z-=dt*.5/scale;pivots.bow.position.y-=dt*(.55+.5*g)/scale;
    pivots.bow.rotation.x-=dt*.1;pivots.bow.rotation.z+=dt*.03;
    pivots.stern.position.z+=dt*.2/scale;pivots.stern.position.y-=dt*(.3+.36*g)/scale;
    pivots.stern.rotation.x+=dt*.045;pivots.stern.rotation.z-=dt*.035;
    pivots.mid.position.y-=dt*(.16+.22*g)/scale;pivots.mid.rotation.z+=dt*.02;
    for(const m of masts){
      if(m.angle>=m.limit)continue;
      const step=Math.min(dt*Math.abs(m.rate),m.limit-m.angle);
      m.angle+=step;
      if(m.axis==='x')m.mast.rotateX(Math.sign(m.rate)*step);else m.mast.rotateZ(step);
    }
    f.parts.foam+=dt;
    if(f.parts.foam>.32){
      f.parts.foam=0;
      for(const [pivot,z] of [[pivots.bow,-7],[pivots.stern,7],[pivots.mid,0]]){
        const at=pivot.localToWorld(new THREE.Vector3(0,0,z));
        at.y=waveAt(at.x,at.z)+.1;
        fx.emit('foam',at,new THREE.Vector3((Math.random()-.5)*1.6,1.8+Math.random()*2.2,(Math.random()-.5)*1.6),.9+Math.random()*.6,.3+Math.random()*.3);
      }
    }
    if(f.t>8.6)finishFinale();
  }
  function restore(ship){
    unbreak(ship);restoreHull(ship);
    Object.assign(ship,{hull:100,rig:100,crew:100,sailTime:ship===player?poses[0]:poses[2],sink:0,burning:0,dx:0,dz:0,
      turnRate:0,rollRate:0,shotCount:0,nextAmmo:0,lastBreachHull:100,avoidUntil:0});
    ship.root.visible=true;
    for(const gun of ship.guns)Object.assign(gun,{settledAt:0,loaded:-1,loading:-1,readyAt:0,early:0});
    for(const mast of ship.masts)mast.rotation.set(0,0,0);
    pose(ship,ship.sailTime);
  }
  // 敌舰实例按型号留在池子里复用。每关都重新克隆一遍的话，新网格第一次渲染时要重新生成一遍着色器节点图，
  // 开局会卡上一两秒（三桅舰有近百块网格，最明显）。复用实例后，换关只是把船挪个位置、开局不再卡。
  const pool={1:[],2:[],3:[]};
  function makeShip(kind){
    const asset=assets[kind],root=new THREE.Group();
    return fitShip({scene:asset.scene.clone(true),animations:asset.animations},kind,root);
  }
  function takeShip(kind){return pool[kind].pop()||makeShip(kind);}
  function buildFleet(){
    finishWarmup();
    fleet.length=1;healthBars.length=0;health.replaceChildren();
    health.dataset.level=String(level+1);
    for(const ship of enemies){unbreak(ship);restoreHull(ship);ship.root.rotation.z=0;ship.root.removeFromParent();pool[ship.index].push(ship);}
    enemies.length=0;
    waves[level].forEach((kind,i)=>{
      const ship=takeShip(kind),root=ship.root;
      // 每关换一个来袭方向：按关卡轮转进攻路线。
      const [x,z,rallyX,rallyZ]=approaches[(i+level)%approaches.length];
      Object.assign(ship,{x,z,rallyX,rallyZ,yaw:Math.atan2(rallyX-x,rallyZ-z),id:i+1,entryDelay:i>2?(i-2)*18:0});
      root.position.set(x,0,z);root.rotation.y=ship.yaw;
      scene.add(root);restore(ship);enemies.push(ship);fleet.push(ship);
    });
    for(const ship of fleet){
      const label=document.createElement('label'),bar=document.createElement('progress');
      const name=['白帆三桅舰','黑帆快艇','黑帆双桅舰','黑帆三桅舰'][ship.index];
      label.textContent=ship===player?name:name+' '+ship.id;
      bar.max=100;bar.value=100;
      label.append(bar);health.append(label);healthBars.push(bar);
    }
  }
  // 下一关要用的船在后台提前建好并预热（分批放开网格，不卡画面），换关时就没有任何生成/编译开销。
  const warmQueue=[];
  let prepared=false;
  function prepareNextWave(){
    const next=waves[level+1];
    if(!next)return;
    const have={1:pool[1].length,2:pool[2].length,3:pool[3].length},need={1:0,2:0,3:0};
    for(const ship of enemies)have[ship.index]++;
    for(const kind of next)need[kind]++;
    const build=()=>{
      for(const kind of [1,2,3]){
        for(let i=have[kind];i<need[kind];i++){const ship=makeShip(kind);pool[kind].push(ship);warmQueue.push(ship);}
      }
    };
    if(need[3]>have[3]&&!assets[3])preloadGalleon().then(build);else build();
  }
  function reset(){
    if(outcome==='loading')return;
    time=0;tick=0;sail=0;ammo=0;outcome='running';aim=null;previousHUD='';prepared=false;finale=null;cinemaOn=false;
    Object.assign(counters,{volleys:0,hits:0,misses:0,enemyShots:0,enemyHits:0,enemyMisses:0,earlyEnemyShots:0,nearMisses:0,rams:0,ramSinks:0});
    recentRams.clear();
    stopEffects();restore(player);buildFleet();controls();
    tell('第 '+(level+1)+' 关 · 黑帆舰队正在从外海驶来');
  }
  // 三桅舰模型较大：过关后就在后台预载，避免点「开始第 3 关」时卡在加载上。
  let galleonLoad=null,warmup=null;
  function preloadGalleon(){
    if(assets[3])return Promise.resolve();
    if(!galleonLoad){
      galleonLoad=new GLTFLoader().loadAsync('./assets/fleet/black-galleon.glb')
        .then(asset=>{assets[3]=asset;dressShipAsset(assets[3],wood,scales[3]);})
        .catch(error=>{galleonLoad=null;console.error(error);});
    }
    return galleonLoad;
  }
  // 把一艘船缩小到几乎看不见放进场景，分批放开它的网格：每帧只放开几块，
  // 把着色器节点图的生成和几何体上传摊到几十帧里，画面不会卡住；
  // 等真正开局时，该准备的都已经准备好了。
  function warmShip(ship){
    if(warmup)return;
    const node=ship.root,meshes=[];
    node.traverse(m=>{if(m.isMesh){m.visible=false;m.frustumCulled=false;meshes.push(m);}});
    node.scale.setScalar(.001);node.position.copy(player.root.position);
    scene.add(node);warmup={node,meshes,index:0,tail:3};
  }
  function finishWarmup(){
    if(!warmup)return;
    for(const m of warmup.meshes){m.visible=true;m.frustumCulled=true;}
    warmup.node.scale.setScalar(1);scene.remove(warmup.node);warmup=null;
  }
  action.addEventListener('click',async()=>{
    if(outcome==='won'){
      openPrizes(level+1,level===waves.length-1);
      return;
    }
    if(outcome==='harbor'){
      if(waves[level+1].includes(3)&&!assets[3]){
        outcome='loading';tell('正在加载三桅舰模型…');
        await preloadGalleon();
        if(!assets[3]){outcome='harbor';tell('三桅舰资源加载失败，请重试');return;}
      }
      level++;
    }else if(outcome==='complete')level=0;
    else if(outcome!=='lost')return;
    if(pendingPrize){
      activePrize=pendingPrize;pendingPrize=null;
      bonus.equip(activePrize.weapon?activePrize.id:'');
    }
    outcome='running';returnToPort();reset();
  });
  function controls(){
    ammoButtons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===ammo)));
  }
  function adjustSpeed(target,dt,throttle,brake){
    if(outcome!=='running')return 0;
    const limit=8.2*rigSpeed(player.rig);
    return THREE.MathUtils.clamp(target+(brake?-7:throttle?5.5:0)*dt,0,limit);
  }
  function key(code){
    if(/^Digit[567]$/.test(code)){ammo=Number(code.at(-1))-5;controls();}
    if(code==='Space'){readAim();fire();}
    if(code==='KeyX'&&outcome==='running'&&activePrize?.weapon){
      readAim();bonus.fire(bonusAim());
    }
  }
  ammoButtons.forEach((button,i)=>button.addEventListener('click',()=>{
    ammo=i;controls();button.blur();
  }));
  function readPointer(event){
    pointer.set(event.clientX/innerWidth*2-1,1-event.clientY/innerHeight*2);
    reticle.style.left=event.clientX+'px';reticle.style.top=event.clientY+'px';
  }
  canvas.addEventListener('pointermove',readPointer);
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    readPointer(event);readAim();fire();
  });

  function solution(shooter,destination,ammoIndex,origin=shooter){
    const dx=destination.x-origin.x,dz=destination.z-origin.z;
    const distance=Math.hypot(dx,dz);
    const ahead=dx*Math.sin(shooter.yaw)+dz*Math.cos(shooter.yaw);
    const across=dx*Math.cos(shooter.yaw)-dz*Math.sin(shooter.yaw);
    // With the bow along +Z, the model's port side lies along +X.
    const side=across>=0?0:1;
    const index=ammoIndex??(shooter.guns[side].loaded>=0?shooter.guns[side].loaded:ammo);
    const battery=batteries[shooter.index],maxRange=battery.range*ammunition[index].reach;
    const angle=Math.atan2(Math.abs(ahead),Math.abs(across));
    const train=THREE.MathUtils.degToRad(battery.train),inArc=angle<=train;
    return {side,distance,maxRange,angle,train,inArc,clear:distance>4&&distance<=maxRange&&inArc};
  }
  function startLoading(ship,side,index){
    const gun=ship.guns[side];
    if(time<gun.settledAt||gun.loading===index||gun.loaded===index)return;
    gun.loaded=-1;
    gun.loading=index;
    gun.readyAt=time+.85+(1-ship.crew/100)*1.15+(ship===player?0:.45);
    gun.early=ship!==player&&Math.random()<.36?.075+Math.random()*.09:0;
  }
  function finishLoading(ship){
    for(const gun of ship.guns)if(gun.loading>=0&&time>=gun.readyAt){
      gun.loaded=gun.loading;
      gun.loading=-1;
    }
  }
  function readAim(){
    camera.updateMatrixWorld();
    let target=null,score=Infinity;
    for(const enemy of enemies){
      if(!enemy.hull)continue;
      projected.set(enemy.x,enemy.root.position.y+2.2,enemy.z).project(camera);
      if(projected.z< -1||projected.z>1)continue;
      mastTop.set(enemy.x,enemy.root.position.y+[0,9,13,18][enemy.index],enemy.z).project(camera);
      const midY=THREE.MathUtils.clamp(pointer.y,Math.min(projected.y,mastTop.y),Math.max(projected.y,mastTop.y));
      const near=Math.hypot((pointer.x-projected.x)*camera.aspect,pointer.y-midY);
      if(near<.12&&near<score){target=enemy;score=near;}
    }
    ray.setFromCamera(pointer,camera);
    if(!ray.ray.intersectPlane(ground,point)&&!target){aim=null;return;}
    if(target)point.set(target.x,target.root.position.y+1.8,target.z);
    if(!aim)aim={at:new THREE.Vector3()};
    aim.target=target;aim.at.copy(point);Object.assign(aim,solution(player,point));
  }
  function volley(shooter,target,at,side,early=false){
    const gun=shooter.guns[side],index=gun.loaded;
    if(index<0)return false;
    const battery=batteries[shooter.index],type=ammunition[index];
    const mounts=shooter.mounts[side];
    const count=Math.min(battery.shots,mounts.length);
    const course=solution(shooter,at,index);
    if(!count||(shooter!==player&&(course.side!==side||(!course.clear&&!early))))return false;
    const flight=course.distance/shotSpeed;
    const lead=target?(shooter===player?.76:.58)*(1-storm*.31):0;
    const mark=at.clone();
    if(target&&course.clear){
      mark.x+=target.dx*flight*lead;mark.z+=target.dz*flight*lead;
      mark.y=target.root.position.y+type.aimHeight;
    }else mark.y=waveAt(mark.x,mark.z)+.10;
    let queued=0;
    for(let i=0;i<count;i++){
      const node=mounts[Math.round((mounts.length-1)*i/Math.max(1,count-1))];
      const multiplier=shooter!==player&&type.field==='rig'?2.25:1;
      scheduled.push({born:time+queued++*.077,node,mark,type,index,side,from:shooter,target,
        amount:type.damage*battery.power*multiplier/count});
    }
    gun.loaded=-1;
    gun.settledAt=time+battery.reload+(1-shooter.crew/100)*2.5;
    return true;
  }
  function fire(){
    if(outcome!=='running')return;
    const side=aim?.side??(player.guns[0].loaded<0?1:0);
    const gun=player.guns[side];
    if(gun.loaded<0){
      tell(time<gun.settledAt?'这一舷正在冷却':'这一舷正在自动装弹');
      return;
    }
    const name=ammunition[gun.loaded].name,sign=side?-1:1;
    const at=aim?.at??new THREE.Vector3(player.x+Math.cos(player.yaw)*sign*45,0,player.z-Math.sin(player.yaw)*sign*45);
    if(volley(player,aim?.target,at,side)){
      counters.volleys++;
      tell((side?'右舷':'左舷')+'齐射 · '+(aim&&!aim.inArc?'炮口已到转角上限':name));
    }
  }
  function launch(entry){
    const {from,node,side,mark,type,index,target}=entry;
    if(!from.hull)return;
    const origin=node.getWorldPosition(new THREE.Vector3());
    const across=new THREE.Vector3(Math.cos(from.yaw),0,-Math.sin(from.yaw)).multiplyScalar(side?-1:1);
    const ahead=new THREE.Vector3(Math.sin(from.yaw),0,Math.cos(from.yaw));
    const span=Math.hypot(mark.x-origin.x,mark.z-origin.z);
    const battery=batteries[from.index];
    const rollRate=from.rollRate??0;
    const relativeSpeed=target?Math.hypot(target.dx-from.dx,target.dz-from.dz):Math.hypot(from.dx,from.dz);
    const spread=type.spread*(from===player?1:1.43)*(.48+wet*.38+storm*1.32+relativeSpeed*.048+
      Math.abs(from.turnRate)*2.1+Math.abs(rollRate)*2.8+(1-from.crew/100)*.75);
    const jitter=()=>Math.random()+Math.random()-1;
    const dx=mark.x-origin.x,dz=mark.z-origin.z;
    const train=THREE.MathUtils.degToRad(battery.train);
    const bearing=Math.atan2(dx*ahead.x+dz*ahead.z,dx*across.x+dz*across.z);
    // The barrel never crosses its own traverse stops, even if the ship turns during a ripple.
    const angle=THREE.MathUtils.clamp(bearing+jitter()*spread*.041,-train,train);
    const direction=across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(ahead,Math.sin(angle));
    const velocity=direction.clone().multiplyScalar(shotSpeed*(1+jitter()*spread*.024));
    const flight=Math.max(.16,Math.min(span,battery.range*ammunition[index].reach)/shotSpeed);
    // 船体横摇改变炮口仰角：这一舷抬高则炮弹抛得更高更远，压低则早早扎进近处海面。
    // roll 约 ±0.1~0.5 rad；按 tan 换算成射击平面的抬升，左右舷符号相反。
    const rollTilt=THREE.MathUtils.clamp(from.root.rotation.z*(side?-1:1),-.55,.55);
    velocity.y=(mark.y-origin.y)/flight+shotGravity*flight*.5
      +jitter()*spread*.55+shotSpeed*Math.tan(rollTilt);
    const muzzle=origin.clone().addScaledVector(direction,.27);
    const mesh=new THREE.Mesh(shotGeometry,shotMaterial);
    mesh.position.copy(muzzle);mesh.scale.setScalar(battery.radius);scene.add(mesh);
    fx.emit('flash',muzzle,direction.clone().multiplyScalar(3.6),.17,.82);
    fx.emit('spark',muzzle,direction.clone().multiplyScalar(6).add(new THREE.Vector3(0,1.1,0)),.32,.25);
    for(let i=0;i<3;i++){
      const puff=muzzle.clone().addScaledVector(direction,.31*i);
      fx.emit('smoke',puff,direction.clone().multiplyScalar(1.1+i*.43)
        .add(new THREE.Vector3(.24+storm*1.3,.28+i*.18,-.24)),1.55+i*.42,.65+i*.18);
    }
    const cameraRight=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0);
    cameraRight.y=0;cameraRight.normalize();
    const offset=origin.clone().sub(camera.position);
    cannonReport(offset.length(),THREE.MathUtils.clamp(offset.normalize().dot(cameraRight),-.85,.85),battery.power);
    shells.push({mesh,velocity,from,type,origin,amount:entry.amount});
  }
  // 船体是两端收窄的棱柱：船头尖、船尾略收。舷墙顶以下算船体，甲板一层算船员，桅杆和帆的高度算帆装。
  function insideShip(p,ship,type){
    const hull=hulls[ship.index],u=p.z/hull.length;
    if(u<-1||u>1)return false;
    if(type.field==='rig')return Math.abs(u)<.8&&Math.abs(p.x)<=hull.width*1.2&&p.y>=hull.top-.9&&p.y<=hull.mast;
    const taper=hullTaper(u);
    if(Math.abs(p.x)>hull.width*taper)return false;
    if(type.field==='crew')return p.y>=.2&&p.y<=hull.top+.6;
    return p.y>=-.5&&p.y<=hull.top;
  }
  // 炮弹沿飞行线段每 0.4 米采样一次，落进轮廓就算命中：不会从船壳上半截、舷墙或帆中间穿过去，
  // 也不会在船头外的空处炸开。
  function intersectShip(start,end,ship,type){
    const c=Math.cos(ship.yaw),s=Math.sin(ship.yaw),y=ship.root.position.y;
    const x0=start.x-ship.x,z0=start.z-ship.z,x1=end.x-ship.x,z1=end.z-ship.z;
    localStart.set(c*x0-s*z0,start.y-y,s*x0+c*z0);
    localEnd.set(c*x1-s*z1,end.y-y,s*x1+c*z1);
    const steps=Math.max(1,Math.ceil(localStart.distanceTo(localEnd)/.4));
    for(let i=0;i<=steps;i++){
      sample.lerpVectors(localStart,localEnd,i/steps);
      if(insideShip(sample,ship,type))return i/steps;
    }
    return Infinity;
  }
  function nearestEnemy(position){
    let closest=null,best=Infinity;
    for(const ship of enemies){
      if(!ship.hull)continue;
      const d=position.distanceToSquared(ship.root.position);
      if(d<best){best=d;closest=ship;}
    }
    return closest;
  }
  const lockMark=document.querySelector('#battle-lock');
  function markLock(target){
    if(!lockMark)return;
    projected.set(target.x,target.root.position.y+2.2,target.z).project(camera);
    const visible=projected.z>-1&&projected.z<1;
    lockMark.hidden=!visible;
    if(visible){lockMark.style.left=((projected.x+1)/2*innerWidth)+'px';lockMark.style.top=((1-projected.y)/2*innerHeight)+'px';}
  }
  function bonusAim(){
    // 现代舰炮初速高、弹道平直；机枪更平。提前量按各自的飞行时间算。
    const deck=activePrize?.id==='deckgun',range=deck?225:148;
    const gun=activePrize?.id==='machinegun'||deck;
    const leadFor=distance=>deck?.18+distance/190:Math.max(.12,distance/158)*.85;
    const lock=target=>{
      const at=target.root.position.clone();
      const distance=Math.hypot(at.x-player.x,at.z-player.z);
      return at.add(new THREE.Vector3(target.dx*leadFor(distance),1.22,target.dz*leadFor(distance)));
    };
    if(gun){
      if(aim?.target?.hull){markLock(aim.target);return lock(aim.target);}
      // 准星没压在敌舰上时，自动锁定射程内离准星最近的那艘（都在镜头外就取最近的）；
      // 射程内没有敌舰，才打准星指的那片海面。
      let best=null,bestScore=Infinity;
      camera.updateMatrixWorld();
      for(const enemy of enemies){
        if(!enemy.hull)continue;
        const distance=Math.hypot(enemy.x-player.x,enemy.z-player.z);
        if(distance>range)continue;
        projected.set(enemy.x,enemy.root.position.y+2.2,enemy.z).project(camera);
        const offscreen=projected.z<-1||projected.z>1;
        const score=offscreen?4+distance/range:Math.hypot((pointer.x-projected.x)*camera.aspect,pointer.y-projected.y);
        if(score<bestScore){best=enemy;bestScore=score;}
      }
      if(best){markLock(best);return lock(best);}
    }
    if(lockMark)lockMark.hidden=true;
    if(!aim)return null;
    const at=aim.at.clone();at.y=waveAt(at.x,at.z)+.16;return at;
  }
  function launchBonusGun(origin,at,deck,barrelLength){
    const horizontal=new THREE.Vector3(at.x-origin.x,0,at.z-origin.z);
    const range=deck?225:148;
    const requested=horizontal.length();
    if(requested<.6)horizontal.set(Math.sin(player.yaw),0,Math.cos(player.yaw));
    const distance=THREE.MathUtils.clamp(requested,deck?6:3,range);
    const duration=deck?.18+distance/190:Math.max(.12,distance/158);
    const gravity=deck?21:shotGravity;
    const velocity=horizontal.normalize().multiplyScalar(distance/duration);
    const drift=(Math.random()-.5)*(deck?1.7:3.3);
    velocity.x+=drift;
    const height=requested>range?origin.y-.5:at.y;
    velocity.y=(height-origin.y)/duration+gravity*duration*.5;
    const direction=velocity.clone().normalize();
    const muzzle=origin.clone().addScaledVector(direction,barrelLength+.11);
    const initialTime=(barrelLength+.11)/velocity.length();
    muzzle.y-=.5*gravity*initialTime*initialTime;
    velocity.y-=gravity*initialTime;
    const mesh=new THREE.Mesh(shotGeometry,deck?shotMaterial:tracerMaterial);
    mesh.scale.setScalar(deck?.103:.033);mesh.position.copy(muzzle);scene.add(mesh);
    const name=deck?'舰炮':'机枪';
    weapon(deck?'shipgun':'machinegun',deck?.82:.55,deck?.97:.94+Math.random()*.12);
    shells.push({mesh,velocity,gravity,from:player,type:{field:'hull',name,special:true},origin,amount:deck?27:3.1,
      remaining:duration+.45});
    return {direction,muzzle};
  }
  function bonusCollision(from,to,kind){
    const a=from.clone(),b=to.clone();
    if(kind==='torpedo'){a.y=waveAt(a.x,a.z)+.08;b.y=waveAt(b.x,b.z)+.08;}
    let first=Infinity,target=null;
    for(const ship of enemies){
      if(!ship.hull)continue;
      const fraction=intersectShip(a,b,ship,ammunition[0]);
      if(fraction<first){first=fraction;target=ship;}
    }
    if(target)return {target,point:a.lerp(b,first)};
    // 地形：鱼雷搁浅、导弹撞上山体都算打空，不能穿过去再打到后面的船。
    const ground=groundAt(to.x,to.z);
    if(kind==='torpedo'?ground>to.y-.05:to.y<=ground+.4)return {target:null,point:to.clone()};
    return null;
  }
  function bonusImpact({target,point},kind,origin){
    const torpedo=kind==='torpedo';
    hullExplosion(camera.position.distanceTo(point),torpedo?1.5:1.1);
    if(torpedo||point.y<waveAt(point.x,point.z)+.5)
      waveImpact(camera.position.distanceTo(point),torpedo?1.6:1.0);
    if(!target){
      fx.emit('fire',point,new THREE.Vector3(0,2.4,0),.8,torpedo?2.2:1.6);
      fx.emit('smoke',point,new THREE.Vector3(.44,.75,.14),2.5,1.4);
      fx.burst(torpedo||point.y<waveAt(point.x,point.z)+.3?'foam':'wood',point);
      return;
    }
    damage({origin,from:player,type:{field:'hull',name:torpedo?'鱼雷':'导弹',special:true},amount:torpedo?110:42},target,point);
    fx.emit('fire',point,new THREE.Vector3(0,2.4,0),.8,torpedo?2.6:1.8);
    fx.emit('smoke',point,new THREE.Vector3(.44,.75,.14),2.5,1.4);
    if(torpedo)fx.burst('foam',point);
  }
  function advanceShell(shell,dt){
    const {mesh,velocity,from,type}=shell;
    const gravity=shell.gravity??shotGravity;
    shotFrom.copy(mesh.position);
    shotTo.copy(shotFrom).addScaledVector(velocity,dt);
    shotTo.y-=gravity*dt*dt*.5;
    velocity.y-=gravity*dt;
    const sea=waveAt(shotTo.x,shotTo.z),land=groundAt(shotTo.x,shotTo.z);
    const after=shotTo.y-Math.max(sea,land);
    let first=Infinity,target=null;
    if(after<=0){
      const before=shotFrom.y-Math.max(waveAt(shotFrom.x,shotFrom.z),groundAt(shotFrom.x,shotFrom.z));
      first=THREE.MathUtils.clamp(before/Math.max(.001,before-after),0,1);
    }
    for(const ship of fleet){
      // 敌舰的炮弹只打玩家，不误伤自己的友舰。
      if(ship===from||!ship.hull||(from!==player&&ship!==player))continue;
      const u=intersectShip(shotFrom,shotTo,ship,type);
      if(u<first){first=u;target=ship;}
    }
    if(first===Infinity){
      mesh.position.copy(shotTo);
      if(shell.remaining!==undefined){shell.remaining-=dt;if(shell.remaining<=0)return true;}
      return false;
    }
    mesh.position.lerpVectors(shotFrom,shotTo,first);
    if(target)damage(shell,target,mesh.position);
    else{
      fx.burst(land>sea?'wood':'foam',mesh.position);
      // 落水炮弹带起水花声：按弹丸大小与近距给力度，远处的落点由 waveImpact 自行衰减/丢弃。
      if(land<=sea)waveImpact(camera.position.distanceTo(mesh.position),.85+Math.min(.5,shell.mesh.scale.x*3));
      counters[from===player?'misses':'enemyMisses']++;
      if(from!==player&&land<=sea&&Math.hypot(mesh.position.x-player.x,mesh.position.z-player.z)<14)counters.nearMisses++;
    }
    return true;
  }
  function damage(shell,target,end){
    const {from,type}=shell;
    const amount=shell.amount*(from===player?1+(activePrize?.power??0):1)/(target===player?1+(activePrize?.guard??0):1);
    const previous=target[type.field];
    target[type.field]=Math.max(0,previous-amount);
    if(amount>=5)fx.burst('wood',end);
    else fx.emit('spark',end,new THREE.Vector3(.14,1.6,.12),.16,.13);
    if(!type.ram){
      // 炮弹命中船体：船体爆炸声（按命中点距离衰减、威力调音量）。
      // 鱼雷/导弹(special)由 bonusImpact 负责播放，此处跳过以免双响。
      if(type.field==='hull'&&!type.special)
        hullExplosion(camera.position.distanceTo(end),.45+amount/34);
      if(from===player){
        counters.hits++;
        tell(type.field==='rig'?'链弹命中 · 帆装受损':type.field==='crew'?'甲板被压制 · 敌舰装填减慢':type.name+'命中 · 舰体受损');
      }else{
        counters.enemyHits++;
        if(target===player){
          // 我舰中弹：镜头震动 + 屏幕红晕 + 更重的木屑硝烟 + 命中提示。
          shake=Math.min(1,shake+.34+amount*.012);
          hitFlash();
          fx.emit('flash',end,new THREE.Vector3(0,1.1,0),.2,.95);
          for(let i=0;i<9;i++){
            const angle=i*.7+Math.random()*.5,r=1.6+Math.random()*3.4;
            fx.emit('wood',end,new THREE.Vector3(Math.cos(angle)*r,2.2+Math.random()*4.6,Math.sin(angle)*r),.7+Math.random()*.8,.14+Math.random()*.2);
          }
          fx.emit('smoke',end,new THREE.Vector3(.35,1.5,.2),1.7,.95);
          fx.emit('smoke',end,new THREE.Vector3(-.3,1.9,-.25),1.5,.7);
          // 船体命中已在上面播了 hullExplosion；链弹/霰弹等非船体命中用轻一些的 impact。
          if(type.field!=='hull')impact(.42);
          tell(!target.hull?'我舰中弹 · 舰体告急':'我舰中弹 · '+(type.field==='rig'?'帆装受损':type.field==='crew'?'甲板被压制':'舰体受损'));
        }
      }
    }
    if(type.field==='rig'&&previous>55&&target.rig<=55){
      const mast=target.masts.at(-1);
      if(mast)mast.rotation.z=.88;
    }
    if(type.field==='hull'){
      if(amount>=5||target.lastBreachHull-target.hull>=7){
        markHull(target,end,shell.origin,Math.max(amount,6));
        target.lastBreachHull=target.hull;
      }
      if(target.hull<45)target.burning=1;
      if(!target.hull){
        target.sink=.01;
        fx.emit('fire',end,new THREE.Vector3(0,2,0),.86,2);
        // 最后一艘敌舰在这一下被击沉：进入特写，不直接跳到抽奖。
        if(target!==player&&outcome==='running'&&enemies.every(ship=>!ship.hull))startFinale(target,end);
      }
    }
  }
  function blockingShip(ship,at){
    for(const other of fleet){
      if(other===ship||(!other.hull&&(!other.sink||other.sink>2.2)))continue;
      const overlap=hullOverlap(at,other);
      if(overlap>0&&overlap>=hullOverlap(ship,other)-.00001)return other;
    }
    return null;
  }
  function ram(ship,other,vx,vz){
    if(!ship.hull||!other.hull)return;
    const a=ship.id??0,b=other.id??0,key=Math.min(a,b)+':'+Math.max(a,b);
    if(time<(recentRams.get(key)??-Infinity)+1.2)return;
    const losses=ramLosses(ship,other,vx,vz);
    if(!losses)return;
    recentRams.set(key,time);counters.rams++;
    const type={field:'hull',name:'撞击',ram:true};
    const hitShip=(victim,source,amount)=>{
      const toward=source.root.position.clone().sub(victim.root.position);toward.y=0;toward.normalize();
      const at=new THREE.Vector3(victim.x,victim.root.position.y+.82,victim.z).addScaledVector(toward,2.1);
      damage({from:source,origin:new THREE.Vector3(source.x,source.root.position.y,source.z),type,amount},victim,at);
    };
    hitShip(ship,other,losses.lossA);hitShip(other,ship,losses.lossB);
    const spray=new THREE.Vector3((ship.x+other.x)*.5,0,(ship.z+other.z)*.5);
    spray.y=waveAt(spray.x,spray.z)+.12;
    fx.emit('foam',spray,new THREE.Vector3(.28,3.6,.15),.64,.44);
    if(!ship.hull)counters.ramSinks++;
    if(!other.hull)counters.ramSinks++;
    if(ship===player||other===player){
      const sunk=ship===player?other:ship;
      tell(!sunk.hull?'撞沉敌舰':'船体相撞 · 双方受损');
    }
  }
  function moveShip(ship,x,z,yaw,dt){
    const next={x,z,yaw,index:ship.index};
    const dx=x-ship.x,dz=z-ship.z;
    const other=blockingShip(ship,next);
    let fraction=1;
    if(other){
      const rotation={...next,x:ship.x,z:ship.z};
      if(blockingShip(ship,rotation))next.yaw=ship.yaw;
      let low=0,high=1;
      for(let i=0;i<5;i++){
        const middle=(low+high)*.5;
        next.x=ship.x+dx*middle;next.z=ship.z+dz*middle;
        if(blockingShip(ship,next))high=middle;
        else low=middle;
      }
      fraction=low;next.x=ship.x+dx*low;next.z=ship.z+dz*low;
      if(dt>0)ram(ship,other,dx/dt,dz/dt);
    }
    Object.assign(ship,next,{dx:dt>0?dx*fraction/dt:0,dz:dt>0?dz*fraction/dt:0});
    return {x:ship.x,z:ship.z,yaw:ship.yaw,blocked:!!other};
  }
  function movePlayer(x,z,yaw,desiredX,desiredZ,desiredYaw,dt){
    Object.assign(player,{x,z,yaw});
    return moveShip(player,desiredX,desiredZ,desiredYaw,dt);
  }
  function updateEnemy(enemy,dt,wave,move){
    if(enemy===finale?.ship)return;
    if(!enemy.hull){
      if(enemy.sink>0){
        enemy.sink+=dt;
        enemy.root.position.y=wave(enemy.x,enemy.z)-enemy.sink*.65;
        enemy.root.rotation.z=enemy.sink*.13;
        if(enemy.sink>7)enemy.root.visible=false;
      }
      return;
    }
    if(!move||time<enemy.entryDelay)return;
    const dx=player.x-enemy.x,dz=player.z-enemy.z,d=Math.hypot(dx,dz);
    const battery=batteries[enemy.index];
    const contact=d<battery.range*.43&&d>9;
    const rx=enemy.rallyX-enemy.x,rz=enemy.rallyZ-enemy.z;
    const useRally=!contact&&Math.hypot(rx,rz)>13;
    const heading=Math.atan2(useRally?rx:dx,useRally?rz:dz);
    // Approach bow first, then turn almost square to bring the battery to bear.
    let targetYaw=heading+(contact?(enemy.id%2?1.46:-1.46):0);
    if(time<enemy.avoidUntil)targetYaw=enemy.avoidYaw;
    if(!canSail(enemy.x+Math.sin(targetYaw)*12,enemy.z+Math.cos(targetYaw)*12)){
      const bypass=targetYaw+(enemy.id%2?1.18:-1.18);
      targetYaw=canSail(enemy.x+Math.sin(bypass)*12,enemy.z+Math.cos(bypass)*12)?bypass:targetYaw+(enemy.id%2?-1.48:1.48);
    }
    const turn=Math.atan2(Math.sin(targetYaw-enemy.yaw),Math.cos(targetYaw-enemy.yaw));
    enemy.turnRate=THREE.MathUtils.clamp(turn/dt,-.42,.42);
    const nextYaw=enemy.yaw+enemy.turnRate*dt;
    const speed=(contact?(enemy.index===1?5.1:4.4):13.4+level*.45)*rigSpeed(enemy.rig);
    const nx=enemy.x+Math.sin(nextYaw)*speed*dt,nz=enemy.z+Math.cos(nextYaw)*speed*dt;
    const advancing=d>15&&canSail(nx,nz);
    const movement=moveShip(enemy,advancing?nx:enemy.x,advancing?nz:enemy.z,nextYaw,dt);
    if(movement.blocked&&time>=enemy.avoidUntil){
      enemy.avoidYaw=enemy.yaw+(enemy.id%2?1.55:-1.55);enemy.avoidUntil=time+2.1;
    }
    enemy.root.position.set(enemy.x,wave(enemy.x,enemy.z)+.04,enemy.z);
    const priorRoll=enemy.root.rotation.z;
    const s=Math.sin(enemy.yaw),c=Math.cos(enemy.yaw),span=ends[enemy.index]*.72,beam=widths[enemy.index];
    const pitch=Math.atan2(wave(enemy.x-s*span,enemy.z-c*span)-wave(enemy.x+s*span,enemy.z+c*span),span*2);
    const roll=Math.atan2(wave(enemy.x+c*beam,enemy.z-s*beam)-wave(enemy.x-c*beam,enemy.z+s*beam),beam*2);
    enemy.root.rotation.set(THREE.MathUtils.damp(enemy.root.rotation.x,pitch,4,dt),enemy.yaw,
      THREE.MathUtils.damp(priorRoll,roll,4,dt),'YXZ');
    enemy.rollRate=(enemy.root.rotation.z-priorRoll)/dt;
    const trim=enemy.rig<=55?poses[1]:poses[2];
    if(enemy.sailTime!==trim){
      enemy.sailTime+=THREE.MathUtils.clamp(trim-enemy.sailTime,-dt,dt);
      pose(enemy,enemy.sailTime);
    }
    finishLoading(enemy);
    for(let side=0;side<2;side++)if(enemy.guns[side].loaded<0&&enemy.guns[side].loading<0){
      startLoading(enemy,side,enemy.nextAmmo);
    }
    const side=solution(enemy,player,0).side;
    const gun=enemy.guns[side],loaded=gun.loaded;
    if(loaded<0)return;
    const shot=solution(enemy,player,loaded);
    const early=!shot.inArc&&shot.distance>18&&shot.distance<shot.maxRange
      &&shot.angle<shot.train+Math.min(gun.early,9/shot.distance);
    if((shot.clear||early)&&time>3+enemy.index*.7&&volley(enemy,player,player.root.position,side,early)){
      counters.enemyShots++;
      if(early)counters.earlyEnemyShots++;
      enemy.shotCount++;
      enemy.nextAmmo=player.rig>55&&(enemy.shotCount+enemy.id)%3===0?1:0;
    }
  }
  function hud(){
    const gauges=fleet.map(ship=>[ship.hull,ship.rig,ship.crew].map(Math.ceil).join('/'));
    fleet.forEach((ship,i)=>{healthBars[i].value=ship.hull;});
    const message={
      won:'第 '+(level+1)+' 关胜利 · 敌舰已全歼',
      harbor:'已回港 · 舰体、帆装和船员已恢复',
      loading:'正在准备下一关',
      complete:'舰队战役完成',
      finale:'最后一击 · 敌舰沉没',
      lost:'己方舰沉没'
    };
    const approaching=enemies.every(ship=>Math.hypot(ship.x-player.x,ship.z-player.z)>108);
    const text=time<logUntil&&outcome==='harbor'?log:message[outcome]??(time<logUntil?log:
      approaching?'第 '+(level+1)+' 关 · 黑帆舰队正在接近':'');
    if(text!==previousHUD){report.textContent=text;previousHUD=text;}
    const label={won:'查看奖品',harbor:'开始第 '+(level+2)+' 关',complete:'重玩战役',lost:'重试本关',loading:'正在加载三桅舰…'}[outcome];
    action.hidden=!label;
    if(label&&action.textContent!==label)action.textContent=label;
    const trim=['收帆','落帆','升帆'][sail];
    if(sailStatus.textContent!==trim)sailStatus.textContent=trim;
    player.guns.forEach((gun,i)=>{
      const cooldown=Math.max(0,gun.settledAt-time);
      const label=gun.loaded>=0?ammunition[gun.loaded].name+'就绪':gun.loading>=0?'装弹中 '+Math.max(0,gun.readyAt-time).toFixed(1)+' 秒':
        cooldown>0?'冷却 '+cooldown.toFixed(1)+' 秒':'待装弹';
      status[i].textContent=(i?'右舷 ':'左舷 ')+label;
    });
    reticle.hidden=outcome==='finale';
    reticle.dataset.ready=String(Boolean(outcome==='running'&&aim?.clear&&player.guns[aim.side].loaded>=0));
    reticle.dataset.limited=String(Boolean(outcome==='running'&&aim&&!aim.clear&&player.guns[aim.side].loaded>=0));
    const showingPrize=activePrize&&activePrize.id!=='none';
    bonusStatus.hidden=!showingPrize||activePrize.weapon;
    bonusButton.hidden=!activePrize?.weapon;
    if(!bonusStatus.hidden&&bonusStatus.textContent!==activePrize.name)bonusStatus.textContent=activePrize.name;
    if(!bonusButton.hidden){
      const cooling=bonus.ready>.15;
      const label='X '+activePrize.name+(cooling?' · '+bonus.ready.toFixed(1)+' 秒':'');
      if(bonusButton.textContent!==label)bonusButton.textContent=label;
      bonusButton.dataset.cooling=String(cooling);
    }
    document.documentElement.dataset.battle=JSON.stringify({sail,ammo,...counters,level:level+1,player:gauges[0],enemies:gauges.slice(1),outcome,
      loaded:player.guns.map(gun=>gun.loaded),aim:aim?.target?.id??0,clear:!!aim?.clear,
      prize:activePrize?.id??'',nextPrize:pendingPrize?.id??'',specials:bonus.count});
  }
  function update({dt,realDt=dt,x,z,yaw,wave,speed,target,throttle,brake,specialHeld=false,rain=0,roughness=0,night=0}){
    if(dt<=0)return;
    if(finale)stepFinale(dt,realDt);
    if(!prepared&&(outcome==='won'||outcome==='harbor')){prepared=true;prepareNextWave();}
    if(warmup){
      if(warmup.index<warmup.meshes.length){
        for(let i=0;i<3&&warmup.index<warmup.meshes.length;i++)warmup.meshes[warmup.index++].visible=true;
      }else if(--warmup.tail<=0)finishWarmup();
    }else if(warmQueue.length){
      // 队列里的船如果已经被这一关取走，就不用再预热了。
      const ship=warmQueue.shift();
      if(pool[ship.index].includes(ship)&&!enemies.includes(ship))warmShip(ship);
    }
    time+=dt;waveAt=wave;wet=rain;storm=roughness;shake=Math.max(0,shake-dt*2.4);setLanternGlow(night,wet,time);
    const turn=yaw-player.yaw,roll=boat.rotation.z;
    Object.assign(player,{x,z,yaw,dx:Math.sin(yaw)*speed,dz:Math.cos(yaw)*speed,
      turnRate:THREE.MathUtils.clamp(Math.atan2(Math.sin(turn),Math.cos(turn))/dt,-1,1),rollRate:(roll-(player.roll??roll))/dt,roll});
    if(outcome==='running'){
      finishLoading(player);
      for(let side=0;side<2;side++)startLoading(player,side,ammo);
    }
    // Let the sails follow the throttle and the hull's inertia.
    if(target<=0&&speed<=0)sail=0;
    else if(brake||target<speed-.07)sail=1;
    else if(throttle||target>speed+.12||sail===0)sail=2;
    const step=THREE.MathUtils.clamp(poses[sail]-player.sailTime,-dt*1.9,dt*1.9);
    if(step){player.sailTime+=step;pose(player,player.sailTime);}
    if(!player.hull){player.sink+=dt;player.root.position.y-=Math.min(8,player.sink*.63);player.root.rotation.z+=player.sink*.09;}
    for(const enemy of enemies){updateEnemy(enemy,dt,wave,outcome==='running');}
    bonus.update(dt,wave,bonusAim());
    if(outcome==='running'&&(specialHeld||bonusButtonHeld)&&activePrize?.id==='machinegun')bonus.fire(bonusAim());
    for(let i=scheduled.length-1;i>=0;i--){
      if(scheduled[i].born<=time){launch(scheduled[i]);scheduled.splice(i,1);}
    }
    for(let i=shells.length-1;i>=0;i--){
      const shell=shells[i];
      if(advanceShell(shell,dt)){
        trails.release(shell);shell.mesh.removeFromParent();shells.splice(i,1);
      }else trails.draw(shell,dt,night);
    }
    if(outcome==='running'){
      if(!player.hull)outcome='lost';
      else if(enemies.every(s=>!s.hull)){outcome='won';preloadGalleon();}
    }
    if(Math.floor(time*7)!==Math.floor((time-dt)*7)){
      for(const ship of [player,...enemies]){
        if(!ship.hull||!ship.burning)continue;
        const at=ship.root.position.clone().add(new THREE.Vector3(Math.random()-.5,1.6,Math.random()-.5));
        fx.emit('fire',at,new THREE.Vector3(.42,1.35,.14),.62,.48);
        fx.emit('smoke',at,new THREE.Vector3(.55,1.12,.22),1.38,.64);
      }
    }
    fx.update(dt,wave,night);readAim();tick+=dt;if(tick>.11){hud();tick=0;}
  }
  function drawMap(ctx,px,pz){
    ctx.fillStyle='#e18470';
    for(const enemy of enemies)if(enemy.hull){
      ctx.beginPath();ctx.arc(px(enemy.x),pz(enemy.z),2.7,0,Math.PI*2);ctx.fill();
    }
  }
  // 调试：?harbor 开局直接停在港口界面，用来验证「按 W A S D 直接开始这一关」。
  function enterHarbor(){
    stopEffects();restore(player);sail=0;
    // 先让这一关的舰队完整渲染一帧（把着色器节点图准备好）再藏起来，和正常打到港口时的状态一致。
    const hiding=enemies.slice();
    requestAnimationFrame(()=>requestAnimationFrame(()=>{for(const ship of hiding)if(!enemies.includes(ship))ship.root.visible=false;}));
    outcome='harbor';preloadGalleon();
  }
  // 调试：?level=N 直接从第 N 关开始；?prize=deckgun|machinegun|torpedo|missile 开局直接装备一件奖励武器。
  level=battleStartLevel()-1;
  const prizeParam=new URLSearchParams(location.search).get('prize');
  if(['deckgun','machinegun','torpedo','missile'].includes(prizeParam)){
    const name={deckgun:'舰炮',machinegun:'机枪',torpedo:'鱼雷',missile:'导弹'}[prizeParam];
    activePrize={id:prizeParam,weapon:true,name};bonus.equip(prizeParam);
  }
  reset();
  // Include next wave's spares in the initial compile when their assets are already loaded.
  // Subsequent waves prepare between battles, never three seconds into active play.
  if(waves[level+1]?.every(kind=>assets[kind])){
    prepareNextWave();prepared=true;
    for(const ship of warmQueue.splice(0)){
      scene.add(ship.root);previews.push(ship.root);
    }
  }
  // 调试（?debug）：直接击沉全部敌舰，最后一艘走正常的命中流程，用来验证最后一击特写。
  function debugSink(){
    if(outcome!=='running'||!enemies.length)return;
    const last=enemies.at(-1);
    for(const ship of enemies)if(ship!==last){ship.hull=0;ship.sink=.01;}
    damage({from:player,origin:player.root.position.clone(),type:{field:'hull',name:'鱼雷'},amount:400},last,hullPoint(last,0,1.6));
  }
  // 调试（?debug）：把舰队场景树的状态写成 JSON，用来确认被击沉的船已经复原。
  function debugFleet(){
    return JSON.stringify(fleet.map(ship=>{
      let meshes=0,hidden=0;
      ship.root.traverse(node=>{if(node.isMesh){meshes++;if(!node.visible)hidden++;}});
      return {index:ship.index,hull:Math.round(ship.hull),visible:ship.root.visible,broken:!!ship.broken,
        tilt:+ship.root.rotation.z.toFixed(3),meshes,hidden};
    }));
  }
  return {finishCompile,update,key,reset,drawMap,adjustSpeed,movePlayer,advance:()=>action.click(),enterHarbor,skipFinale,debugSink,debugFleet,get active(){return outcome==='running';},
    get shake(){return shake;},get locked(){return outcome!=='running'&&outcome!=='lost';},
    get waiting(){return outcome==='harbor'||outcome==='complete';},get won(){return outcome==='won';},
    get finale(){return finale;},get cinema(){return cinemaOn?cinema:null;},
    // 特写期间先把时间几乎定住，等镜头飞到位；再慢放爆炸；船体断开后恢复正常速度看它沉没。
    get timeScale(){
      if(!finale)return 1;
      const t=finale.t;
      return t<.9?.03:t<1.2?THREE.MathUtils.lerp(.03,.2,(t-.9)/.3):t<3.2?.2:t<4.2?THREE.MathUtils.lerp(.2,1,(t-3.2)):1;
    }};
}
