import * as THREE from 'three';
import { abs, float, positionLocal, sin, uniform } from 'three/tsl';

const cutMaterial=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.9,side:THREE.DoubleSide});
const damageRay=new THREE.Raycaster();
const newWood=new THREE.Color('#c79257'),burnedWood=new THREE.Color('#5c3526'),inside=new THREE.Color('#1e1817');
const count=14,maxHoles=7;

function setup(ship){
  // 敌舰的节点名带序号后缀（如 Hull_planking002），用前缀匹配。
  let planks=null;
  ship.root.traverse(node=>{if(!planks&&node.name.startsWith('Hull_planking'))planks=node;});
  if(!planks)return null;
  const meshes=[];
  planks.traverse(obj=>{if(obj.isMesh)meshes.push(obj);});
  if(!meshes.length)return null;
  const cuts=Array.from({length:maxHoles},()=>uniform(new THREE.Vector4(50,50,50,0)));
  let mask=float(1).greaterThan(0);
  for(const cut of cuts){
    const d=positionLocal.sub(cut.xyz);
    const edge=abs(d.y).mul(1.52).add(abs(d.z).mul(.68))
      .add(sin(d.y.mul(27).add(d.z.mul(23))).mul(.073));
    mask=mask.and(abs(d.x).greaterThan(.74).or(edge.greaterThan(cut.w)));
  }
  const materials=meshes.map(mesh=>{
    // 克隆原材质，保留木纹/帆布等自定义节点，只叠加破口遮罩。
    const original=mesh.material,material=original.clone();
    material.maskNode=mask;
    mesh.material=material;
    return {mesh,original,material};
  });
  return {meshes,cuts,materials,marks:[]};
}

export function markHull(ship,at,source,amount){
  ship.root.updateWorldMatrix(true,true);
  const damage=ship.hullDamage??=setup(ship);
  if(!damage||damage.marks.length>=maxHoles)return;
  const frame=damage.meshes[0];
  const origin=frame.worldToLocal(source.clone());
  const point=frame.worldToLocal(at.clone());
  const side=Math.sign(origin.x)||1;
  point.x=side*18;point.y=THREE.MathUtils.clamp(point.y,-.18,1.65);
  damageRay.set(frame.localToWorld(point),new THREE.Vector3(-side,0,0).transformDirection(frame.matrixWorld));
  const collision=damageRay.intersectObjects(damage.meshes,false)[0];
  if(!collision)return;
  const center=frame.worldToLocal(collision.point.clone());
  if(damage.marks.some(mark=>mark.position.distanceToSquared(center)<.50))return;
  const face=collision.face.normal,normalX=Math.abs(face.x)>.31?face.x:side*.31;
  const r=THREE.MathUtils.clamp(.42+amount*.021,.55,1.12);
  damage.cuts[damage.marks.length].value.set(center.x,center.y,center.z,r);
  const vertices=[],colors=[],indices=[];
  for(let ring=0;ring<3;ring++){
    for(let i=0;i<count;i++){
      const angle=i/count*Math.PI*2;
      const y=Math.sin(angle),z=Math.cos(angle);
      const jitter=1+.11*Math.sin(i*7.21)+.07*Math.cos(i*4.71);
      const radius=r*jitter*[1.19,.96,.79][ring]/(Math.abs(y)*1.52+Math.abs(z)*.68);
      const py=y*radius,pz=z*radius;
      const slope=THREE.MathUtils.clamp(-(face.y*py+face.z*pz)/normalX,-.26,.26);
      vertices.push(slope+side*[.025,.018,-.32][ring],py,pz);
      const color=ring===2?inside:ring===1?burnedWood:i%3?newWood:burnedWood;
      colors.push(color.r,color.g,color.b);
      if(ring<2){
        const a=ring*count+i,b=ring*count+(i+1)%count;
        indices.push(a,b,a+count,b,b+count,a+count);
      }
    }
  }
  const bottom=vertices.length/3;
  vertices.push(-side*.46,0,0);colors.push(inside.r,inside.g,inside.b);
  for(let i=0;i<count;i++)indices.push(bottom,count*2+i,count*2+(i+1)%count);
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  const mark=new THREE.Mesh(geometry,cutMaterial);
  mark.position.copy(center);frame.add(mark);damage.marks.push(mark);
}

export function restoreHull(ship){
  const damage=ship.hullDamage;
  if(!damage)return;
  for(const mark of damage.marks){mark.removeFromParent();mark.geometry.dispose();}
  for(const {mesh,original,material} of damage.materials){mesh.material=original;material.dispose();}
  ship.hullDamage=null;
}
