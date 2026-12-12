// 舰船外观升级：木纹/帆布材质（舰队模型没有 UV，改用模型空间三向投影，纹理不会随船移动而滑动）与夜间舰灯。
import * as THREE from 'three';
import { mergeGeometries } from './vendor/examples/jsm/utils/BufferGeometryUtils.js';
import { abs, attribute, positionWorld, materialColor, materialRoughness, mix, normalLocal, normalize, positionLocal, sin, smoothstep, texture, transformNormalToView, uniform, vec3 } from 'three/tsl';
import { surfaceNoise } from './surface-noise.js';

const WOOD=/plank|timber|varnish|bulwark|spar/i;
const SAIL=/linen|canvas|sail/i;
// 夜间舰灯亮度（0=白天，1=深夜），带烛火般的轻微闪烁。
const lanternLevel=uniform(0),rainFilm=uniform(0),windTime=uniform(0);
// 浅色船（白帆三桅舰）夜里按这两个系数压暗：灯下暖光和帆面、船壳的反光都比深色船弱，
// 否则白帆在夜色里像白天一样亮。节点图结构不变（只是 uniform 取值不同），各船仍共用同一份着色器。
const paleLight=uniform(.42),paleAlbedo=uniform(.46),plainLight=uniform(1),plainAlbedo=uniform(1);

// 模型空间三向投影：返回投影坐标 p 与混合权重 w。
function axes(scale,offset){
  const p=positionLocal.mul(scale).add(offset),n=normalLocal;
  const weights=n.abs().pow(4);
  return {p,n,w:weights.div(weights.x.add(weights.y).add(weights.z).max(.0001))};
}
function blend(map,p,w){
  return texture(map,p.zy).mul(w.x).add(texture(map,p.xz).mul(w.y)).add(texture(map,p.xy).mul(w.z));
}

// 帆布经纬交织纹理（带 mipmap，远处自动糊成均匀色调，不会闪烁）。
let weaveMap=null;
function weave(){
  if(weaveMap)return weaveMap;
  const size=128,canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(size,size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const over=((x>>3)+(y>>3))&1;
    const thread=Math.sin(((over?x:y)%8+.5)/8*Math.PI);
    const value=Math.round(132+thread*44+(((x*37+y*91)%13)/13-.5)*20);
    const i=(y*size+x)*4;
    image.data[i]=image.data[i+1]=image.data[i+2]=value;image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  weaveMap=new THREE.CanvasTexture(canvas);
  weaveMap.wrapS=weaveMap.wrapT=THREE.RepeatWrapping;
  weaveMap.anisotropy=8;
  return weaveMap;
}

// 模型自身的包围盒（各节点都没有变换，直接并几何包围盒即可）。
function bounds(object){
  const box=new THREE.Box3();
  object.traverse(node=>{
    if(!node.isMesh)return;
    if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
    box.union(node.geometry.boundingBox);
  });
  return box;
}
// 船头一侧（z 小于 zLimit）的最高点：船头甲板比船尾低，灯要挂在船头舷墙之上才看得见。
function topAt(object,zLimit){
  let top=-Infinity;
  object.traverse(node=>{
    if(!node.isMesh)return;
    const position=node.geometry.attributes.position;
    for(let i=0;i<position.count;i++)if(position.getZ(i)<zLimit)top=Math.max(top,position.getY(i));
  });
  return top;
}
// 模型空间里的灯位：艉灯、艏灯、主桅顶灯。模型 +Z 是船尾（游戏里整船绕 Y 轴转了 180°）。
function lanternSpots(scene){
  let hull=null,tallest=null;
  scene.traverse(node=>{if(!hull&&node.name.startsWith('Hull_planking'))hull=node;});
  const hullBox=hull?bounds(hull):bounds(scene);
  const bowTop=hull?topAt(hull,hullBox.min.z+2.4):hullBox.max.y;
  const spots=[
    new THREE.Vector3(0,hullBox.max.y+.55,hullBox.max.z-.55),
    new THREE.Vector3(0,bowTop+.42,hullBox.min.z+1.3)
  ];
  scene.traverse(node=>{
    if(!node.name.startsWith('Mast_'))return;
    const box=bounds(node);
    if(!tallest||box.max.y>tallest.max.y)tallest=box;
  });
  if(tallest)spots.push(new THREE.Vector3((tallest.min.x+tallest.max.x)/2,tallest.max.y+.3,(tallest.min.z+tallest.max.z)/2));
  return spots;
}
// 每盏灯对船体做平方反比衰减的暖光：灯附近亮、远处暗，不再整船均匀提亮。
// 灯位走 uniform、灯数固定为 3（缺的那盏用一个很远的位置补齐）：这样所有舰船的木纹/帆布材质
// 节点图完全相同，共用同一份着色器——第 3 关第一次画出三桅舰时不必再编译任何新程序。
function lightPools(spots){
  let sum=null;
  for(let i=0;i<3;i++){
    const at=spots[i]||{x:0,y:1e4,z:0};
    const d=positionLocal.sub(uniform(new THREE.Vector3(at.x,at.y,at.z)));
    const falloff=d.dot(d).mul(.014).add(1).pow(-1);
    sum=sum?sum.add(falloff):falloff;
  }
  return sum;
}
// 贴图密度对所有舰船取同一个常数（各船缩放只差几个百分点），这样木纹/帆布材质在同一种船内共用同一份着色器。
const TILE=.25;

function buildMaterial(src,wood,pools,pale){
  const name=src.name||'';
  const woodLike=WOOD.test(name),sailLike=SAIL.test(name);
  if(!woodLike&&!sailLike)return src;
  const material=new THREE.MeshStandardNodeMaterial({name,side:src.side,roughness:src.roughness,metalness:src.metalness,
    transparent:src.transparent,opacity:src.opacity});
  if(src.vertexColors){material.vertexColors=true;material.color.setRGB(1,1,1);}
  else material.color.copy(src.color);
  if(src.envNode)material.envNode=src.envNode;
  // 颜色与粗糙度直接读材质自身的属性（materialColor / materialRoughness），不再为每种材质各建节点：
  // 同一艘船的木纹/帆布材质因此共用同一份着色器。否则每种材质都要单独编译一次，
  // 第一次画出某种船（比如第 3 关的三桅舰）时会卡上一分钟。
  // 灯只照亮附近一小圈：整体压暗，夜里船体只留灯下的暖光，不再整船发亮。
  const tint=src.vertexColors?attribute('color','vec3'):materialColor;
  const lightGain=pale?paleLight:plainLight,albedoGain=pale?paleAlbedo:plainAlbedo;
  // 帆面离灯近、面积大，灯光衰减取平方，只留灯下一小圈暖光。
  const glow=lanternLevel.mul(sailLike?pools.mul(pools):pools).mul(sailLike?.22:.34).mul(lightGain);
  material.emissiveNode=tint.mul(vec3(1,.72,.42)).mul(glow);
  if(woodLike){
    // 木纹：保留模型原有的配色层次，只按木纹明暗调制，并带出法线起伏与粗糙度变化。
    const {p,n,w}=axes(TILE,vec3(.137,.071,.211));
    const luma=blend(wood.albedo,p,w).rgb.dot(vec3(.26,.62,.12));
    const dX=texture(wood.normal,p.zy).rg.mul(2).sub(1),dY=texture(wood.normal,p.xz).rg.mul(2).sub(1),dZ=texture(wood.normal,p.xy).rg.mul(2).sub(1);
    const tangent=vec3(0,dX.y,dX.x).mul(w.x).add(vec3(dY.x,0,dY.y).mul(w.y)).add(vec3(dZ.x,dZ.y,0).mul(w.z));
    // Salt streaks break up the damp band on the lower planks. Reuse the wood grain.
    const damp=/Hull timber|painted planks/i.test(name)
      ?smoothstep(-1.12,-.06,positionWorld.y.negate().add(luma.mul(.43))):null;
    const wet=damp?rainFilm.max(damp):rainFilm;
    material.colorNode=materialColor.mul(luma.mul(2.4).add(.68).clamp(.58,1.46)).mul(mix(1,.82,wet)).mul(mix(1,albedoGain,lanternLevel));
    // 粗糙度直接由木纹明暗推出（暗色木缝更糙），省掉一组三向采样。
    material.roughnessNode=luma.mul(-4).add(1).clamp(0,1).mul(.34).add(materialRoughness.mul(.62)).mul(mix(1,.65,wet)).max(.18);
    material.normalNode=transformNormalToView(normalize(n.add(tangent.sub(n.mul(tangent.dot(n))).mul(.62))));
  }else{
    // 帆布：经纬织纹 + 横向拼缝 + 低频旧化斑驳。
    if(src.vertexColors){
      // Sample the morphed height. The cloth stays pinned to the yard and settles when stowed.
      const rig=attribute('sailRig','vec3');
      const drop=rig.x.sub(positionLocal.y);
      const flex=smoothstep(.26,1.45,drop).mul(rig.y);
      const phase=positionLocal.x.add(positionLocal.z).mul(1.48).add(drop.mul(2.4)).add(rig.x).sub(windTime.mul(3.4));
      const ripple=sin(phase).mul(.045).add(sin(phase.mul(2.17)).mul(.013));
      const gust=sin(windTime.mul(1.62).add(rig.x)).mul(.07).add(.12);
      const shift=flex.mul(gust.add(ripple)).mul(rainFilm.mul(.68).add(1));
      material.positionNode=positionLocal.add(vec3(rig.z,0,rig.z.sub(1)).mul(shift));
    }
    const {p,w}=axes(TILE*2.9,vec3(.31,.17,.53));
    const cloth=blend(weave(),p,w).r;
    const seam=smoothstep(.0,.085,abs(sin(positionLocal.y.mul(1.85))));
    const stain=surfaceNoise(positionLocal.mul(.42)).mul(.055).add(1);
    material.colorNode=materialColor.mul(cloth.mul(.6).add(.69)).mul(seam.mul(.24).add(.76)).mul(stain).mul(mix(1,albedoGain,lanternLevel));
    material.roughnessNode=cloth.mul(.1).add(.88);
  }
  return material;
}

// Group panels with identical finishes. Keep the first morph binding per sail.
// Painted hull bands have a different roughness and stay separate.
function batchPanels(asset){
  const removed=new Set(),groups=[];
  asset.scene.traverse(group=>{
    if(!/^(Sail_|Deck_planks|Hull_planking)/.test(group.name))return;
    const panels=group.children.filter(m=>m.isMesh&&/^(?:Black linen|Ivory linen|Deck plank|Hull timber) [0-9]/.test(m.material.name));
    if(panels.length>1)groups.push(panels);
  });
  for(const panels of groups){
    const [first,...rest]=panels;
    const parts=panels.map(mesh=>{
      const g=mesh.geometry;
      const colors=new Float32Array(g.attributes.position.count*3);
      for(let i=0;i<colors.length;i+=3)mesh.material.color.toArray(colors,i);
      g.setAttribute('color',new THREE.BufferAttribute(colors,3));
      return g;
    });
    first.geometry=mergeGeometries(parts);
    first.material.vertexColors=true;
    first.parent.remove(...rest);
    if(!first.morphTargetInfluences)continue;
    for(const mesh of rest)removed.add(mesh.name+'.morphTargetInfluences');
    const g=first.geometry,pos=g.attributes.position;
    const bounds=new THREE.Box3().setFromBufferAttribute(pos);
    const foreAndAft=bounds.max.x-bounds.min.x<bounds.max.z-bounds.min.z;
    const axis=foreAndAft?'getZ':'getX';
    const field=new Float32Array(pos.count*3);
    for(let i=0;i<pos.count;i++){
      const u=THREE.MathUtils.inverseLerp(foreAndAft?bounds.min.z:bounds.min.x,foreAndAft?bounds.max.z:bounds.max.x,pos[axis](i));
      field[i*3]=bounds.max.y;
      field[i*3+1]=4*u*(1-u);
      field[i*3+2]=Number(foreAndAft);
    }
    g.setAttribute('sailRig',new THREE.BufferAttribute(field,3));
  }
  for(const clip of asset.animations)clip.tracks=clip.tracks.filter(track=>!removed.has(track.name));
}

const spotCache=new WeakMap();
// 一次性升级整艘船的材质；同一材质只建一份，克隆出的敌舰共享。
export function dressShipAsset(asset,wood,worldScale){
  if(!asset||!wood)return;
  batchPanels(asset);
  const spots=lanternSpots(asset.scene);
  spotCache.set(asset.scene,spots);
  const pools=lightPools(spots);
  // 白帆船（玩家舰）整船偏浅，夜里单独压暗；敌舰都是深色船壳黑帆，保持原样。
  let pale=false;
  asset.scene.traverse(node=>{
    if(node.isMesh&&/Ivory linen/i.test(node.material?.name||''))pale=true;
  });
  const cache=new Map();
  asset.scene.traverse(node=>{
    if(!node.isMesh)return;
    const src=node.material;
    if(!src||!src.isMeshStandardMaterial)return;
    if(!cache.has(src.uuid))cache.set(src.uuid,buildMaterial(src,wood,pools,pale));
    node.material=cache.get(src.uuid);
  });
}

// —— 舰灯 ——
const lanternCore=new THREE.MeshBasicMaterial({color:0x000000,toneMapped:false,fog:false});
const lanternShade=new THREE.MeshStandardMaterial({color:'#231c14',roughness:.55,metalness:.5});
const lanternGeometry=new THREE.SphereGeometry(.2,10,8);
const shadeGeometry=new THREE.ConeGeometry(.27,.2,8);
const lanternGroups=[];
let haloMaterial=null;
function halo(){
  if(haloMaterial)return haloMaterial;
  const size=64,canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d'),gradient=ctx.createRadialGradient(32,32,0,32,32,32);
  gradient.addColorStop(0,'rgba(255,255,255,1)');gradient.addColorStop(.22,'rgba(255,255,255,.5)');gradient.addColorStop(1,'rgba(255,255,255,0)');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,size,size);
  haloMaterial=new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),color:0x000000,transparent:true,
    blending:THREE.AdditiveBlending,depthWrite:false,toneMapped:false,fog:false});
  return haloMaterial;
}
// 每盏灯 = 发光灯芯 + 灯罩 + 小光晕。
export function addLanterns(ship,scene){
  const root=ship.root,spots=spotCache.get(scene)??lanternSpots(scene),scale=scene.scale.x;
  const group=new THREE.Group();
  group.name='Ship_lanterns';group.visible=false;
  for(const at of spots){
    // 模型空间 → 根空间：整船绕 Y 轴转了 180°，再乘缩放。
    const place=new THREE.Vector3(-at.x*scale,at.y*scale,-at.z*scale);
    const core=new THREE.Mesh(lanternGeometry,lanternCore),shade=new THREE.Mesh(shadeGeometry,lanternShade),glow=new THREE.Sprite(halo());
    core.position.copy(place);shade.position.copy(place).y+=.24;glow.position.copy(place);glow.scale.setScalar(1.5);
    group.add(core,shade,glow);
  }
  root.add(group);lanternGroups.push(group);
  ship.lanterns=group;
}
export function setLanternGlow(night,wet,time){
  windTime.value=time;
  rainFilm.value=wet;
  const level=THREE.MathUtils.smoothstep(night,.22,.72);
  const t=performance.now()/1000;
  const glow=level*(.88+.12*Math.sin(t*13.7)*Math.sin(t*7.3+1.7));
  lanternLevel.value=glow;
  lanternCore.color.setRGB(3.4*glow,2.15*glow,.98*glow);
  halo().color.setRGB(.9*glow,.52*glow,.18*glow);
  const visible=level>.01;
  for(let i=lanternGroups.length-1;i>=0;i--){
    const group=lanternGroups[i];
    if(!group.parent){lanternGroups.splice(i,1);continue;}
    group.visible=visible;
  }
}
