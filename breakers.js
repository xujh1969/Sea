import * as THREE from 'three';
import { attribute, color, float, mix, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl';
import { surfaceNoise } from './surface-noise.js';

export function createBreakers(scene,random){
  // A single connected sheet rises from each impact. Its uneven rim sheds spray while the foot stays in the surf.
  const limit=26,columns=18,rows=10,stride=columns+1,vertices=stride*(rows+1);
  const xyz=new Float32Array(limit*vertices*3),opacity=new Float32Array(limit*vertices);
  const indices=[];
  for(let b=0;b<limit;b++)for(let j=1;j<=rows;j++)for(let i=1;i<=columns;i++){
    const k=b*vertices+j*stride+i;
    indices.push(k,k-1,k-stride-1,k,k-stride-1,k-stride);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(xyz,3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('sprayDensity',new THREE.BufferAttribute(opacity,1).setUsage(THREE.DynamicDrawUsage));
  // The unlit spray gets its colour from density. Supply a stable normal for both render backends.
  const normals=new Float32Array(xyz.length);
  for(let i=1;i<normals.length;i+=3)normals[i]=1;
  geo.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  geo.setIndex(indices);geo.setDrawRange(0,0);
  const time=uniform(0),p=positionWorld;
  const folds=surfaceNoise(p.mul(vec3(1.6,1.1,1.7)).add(vec3(0,time.mul(-1.9),0)));
  const bubbles=surfaceNoise(p.mul(vec3(6.3,4.7,6.1)).add(folds.mul(1.1)));
  const torn=smoothstep(-.38,.36,folds.add(bubbles.mul(.56)));
  const mat=new THREE.MeshBasicNodeMaterial({side:THREE.DoubleSide,transparent:true,depthWrite:false});
  mat.colorNode=mix(color('#67888e'),color('#d7e4de'),torn.mul(.78).add(.17));
  mat.opacityNode=attribute('sprayDensity','float').mul(mix(.16,.91,torn)).mul(float(1).add(bubbles.mul(.18)));
  const mesh=new THREE.Mesh(geo,mat);mesh.frustumCulled=false;mesh.renderOrder=2;scene.add(mesh);
  const sheets=[];
  function burst(reef,y,t,force){
    sheets.push({...reef,y,t,force,phase:random()*6.28,span:force*(1.95+random()*.77),lean:random()-.5});
    if(sheets.length>limit)sheets.shift();
  }
  function reset(){sheets.length=0;geo.setDrawRange(0,0);}
  const {smoothstep:blend,lerp}=THREE.MathUtils;
  function update(t,wave){
    time.value=t;let drawn=0;
    for(let b=sheets.length-1;b>=0;b--){
      const sheet=sheets[b],age=t-sheet.t;
      if(age>1.8){sheets.splice(b,1);continue;}
      const {x,z,nX,nZ,phase,force,span,lean}=sheet;
      for(let i=0;i<=columns;i++){
        const s=i/columns*2-1,edge=1-blend(Math.abs(s),.60,1);
        const travel=Math.max(0,age-.15*Math.abs(s-lean));
        const roll=.82+.17*Math.cos(s*4.2+phase)+.095*Math.sin(s*10.4-phase)+.055*Math.cos(s*18+phase);
        const lift=Math.max(0,(force*5.9*roll*travel-4.85*travel*travel))*(.49+.51*edge);
        const along=span*s,rx=x+nZ*along,rz=z-nX*along;
        const water=wave(rx,rz),foot=Math.min(water,sheet.y+.22);
        for(let j=0;j<=rows;j++){
          const v=j/rows;
          const drift=travel*v*force*(.48+.62*v)+Math.sin(v*Math.PI)*lift*.13;
          const shear=lean*travel*v+.10*Math.sin(s*8.7+phase+v*3.6)*v;
          const k=drawn*vertices+j*stride+i;
          xyz[k*3]=rx+nX*drift+nZ*shear;xyz[k*3+2]=rz+nZ*drift-nX*shear;
          xyz[k*3+1]=lerp(foot-.08,sheet.y+lift,v);
          opacity[k]=edge*blend(lift,.02,.55)*(1-blend(age,.79,1.70))
            *blend(v,0,.12)*(1-blend(v,.68,1))*(.56+.22*Math.sin(v*Math.PI));
        }
      }
      drawn++;
    }
    geo.attributes.position.needsUpdate=true;geo.attributes.sprayDensity.needsUpdate=true;
    geo.setDrawRange(0,drawn*rows*columns*6);mesh.visible=drawn>0;
  }
  return {burst,reset,update};
}
