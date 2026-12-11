// 舰船外观升级：木纹/帆布材质（舰队模型没有 UV，改用模型空间三向投影，纹理不会随船移动而滑动）与夜间舰灯。
import * as THREE from 'three';
import { abs, float, mix, normalLocal, normalize, positionLocal, sin, smoothstep, texture, transformNormalToView, uniform, vec3 } from 'three/tsl';
import { surfaceNoise } from './surface-noise.js';

const WOOD=/plank|timber|varnish|bulwark|spar/i;
const SAIL=/linen|canvas|sail/i;
// 夜间舰灯对船体的暖色补光（0=白天，1=深夜）。
const lanternLevel=uniform(0);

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

function buildMaterial(src,wood,repeat){
  const name=src.name||'';
  const woodLike=WOOD.test(name),sailLike=SAIL.test(name);
  if(!woodLike&&!sailLike)return src;
  const material=new THREE.MeshStandardNodeMaterial({name,side:src.side,roughness:src.roughness,metalness:src.metalness,
    transparent:src.transparent,opacity:src.opacity});
  material.color.copy(src.color);
  if(src.envNode)material.envNode=src.envNode;
  const base=vec3(src.color.r,src.color.g,src.color.b);
  // 舰灯亮起时船体自上而下带一层暖光，夜里也能看清船身。
  material.emissiveNode=base.mul(lanternLevel).mul(positionLocal.y.mul(.055).add(.55)).mul(.2);
  if(woodLike){
    // 木纹：保留模型原有的配色层次，只按木纹明暗调制，并带出法线起伏与粗糙度变化。
    const {p,n,w}=axes(repeat,vec3(.137,.071,.211));
    const luma=blend(wood.albedo,p,w).rgb.dot(vec3(.26,.62,.12));
    const dX=texture(wood.normal,p.zy).rg.mul(2).sub(1),dY=texture(wood.normal,p.xz).rg.mul(2).sub(1),dZ=texture(wood.normal,p.xy).rg.mul(2).sub(1);
    const tangent=vec3(0,dX.y,dX.x).mul(w.x).add(vec3(dY.x,0,dY.y).mul(w.y)).add(vec3(dZ.x,dZ.y,0).mul(w.z));
    material.colorNode=base.mul(luma.mul(2.4).add(.68).clamp(.58,1.46));
    // 粗糙度直接由木纹明暗推出（暗色木缝更糙），省掉一组三向采样。
    material.roughnessNode=luma.mul(-4).add(1).clamp(0,1).mul(.34).add(src.roughness*.62);
    material.normalNode=transformNormalToView(normalize(n.add(tangent.sub(n.mul(tangent.dot(n))).mul(.62))));
  }else{
    // 帆布：经纬织纹 + 横向拼缝 + 低频旧化斑驳。
    const {p,w}=axes(repeat*2.9,vec3(.31,.17,.53));
    const cloth=blend(weave(),p,w).r;
    const seam=smoothstep(.0,.085,abs(sin(positionLocal.y.mul(1.85))));
    const stain=surfaceNoise(positionLocal.mul(.42)).mul(.055).add(1);
    material.colorNode=base.mul(cloth.mul(.6).add(.69)).mul(mix(float(.76),float(1),seam)).mul(stain);
    material.roughnessNode=float(.95);
  }
  return material;
}

// 一次性升级整艘船的材质；同一材质只建一份，克隆出的敌舰共享。
export function dressShipAsset(asset,wood,worldScale){
  if(!asset||!wood)return;
  const repeat=worldScale/2.6;
  const cache=new Map();
  asset.scene.traverse(node=>{
    if(!node.isMesh)return;
    const src=node.material;
    if(!src||!src.isMeshStandardMaterial)return;
    if(!cache.has(src.uuid))cache.set(src.uuid,buildMaterial(src,wood,repeat));
    node.material=cache.get(src.uuid);
  });
}

// —— 舰灯 ——
const lanternCore=new THREE.MeshBasicMaterial({color:0x000000,toneMapped:false,fog:false});
const lanternGeometry=new THREE.SphereGeometry(.17,10,8);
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
function localBox(object,root){
  const inverse=new THREE.Matrix4().copy(root.matrixWorld).invert();
  const box=new THREE.Box3(),temp=new THREE.Box3();
  object.traverse(node=>{
    if(!node.isMesh)return;
    if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
    box.union(temp.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld).applyMatrix4(inverse));
  });
  return box;
}
// 艉灯、艏灯、主桅顶灯各一盏。
export function addLanterns(ship){
  const root=ship.root;
  root.updateMatrixWorld(true);
  let hull=null,tallest=null;
  root.traverse(node=>{if(!hull&&node.name.startsWith('Hull_planking'))hull=node;});
  const hullBox=hull?localBox(hull,root):localBox(root,root);
  const spots=[
    new THREE.Vector3(0,hullBox.max.y+.5,hullBox.min.z+.5),
    new THREE.Vector3(0,hullBox.min.y+(hullBox.max.y-hullBox.min.y)*.62+.35,hullBox.max.z-1.1)
  ];
  for(const mast of ship.masts){
    const box=localBox(mast,root);
    if(!tallest||box.max.y>tallest.max.y)tallest=box;
  }
  if(tallest)spots.push(new THREE.Vector3((tallest.min.x+tallest.max.x)/2,tallest.max.y+.28,(tallest.min.z+tallest.max.z)/2));
  const group=new THREE.Group();
  group.name='Ship_lanterns';group.visible=false;
  for(const at of spots){
    const core=new THREE.Mesh(lanternGeometry,lanternCore),glow=new THREE.Sprite(halo());
    core.position.copy(at);glow.position.copy(at);glow.scale.setScalar(2.3);
    group.add(core,glow);
  }
  root.add(group);lanternGroups.push(group);
  ship.lanterns=group;
}
export function setLanternGlow(night){
  const level=THREE.MathUtils.smoothstep(night,.22,.72);
  lanternLevel.value=level;
  lanternCore.color.setRGB(3.4*level,2.15*level,.98*level);
  halo().color.setRGB(1.0*level,.6*level,.22*level);
  const visible=level>.01;
  for(const group of lanternGroups)group.visible=visible;
}
