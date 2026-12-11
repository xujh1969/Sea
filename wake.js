import * as THREE from 'three';
import { attribute, color, float, mix, positionWorld, smoothstep, uniform, uv, vec3 } from 'three/tsl';

import { surfaceNoise } from './surface-noise.js';

export function createWake(scene){
  const count=105, chords=12, stride=chords+1;
  const xyz=new Float32Array(count*stride*3), state=new Float32Array(count*stride*2);
  const coords=new Float32Array(count*stride*2), indices=[];
  for(let row=0;row<count;row++){
    for(let i=0;i<=chords;i++){
      const k=row*stride+i;coords[k*2]=i/chords;coords[k*2+1]=row/(count-1);
      if(row&&i)indices.push(k,k-1,k-stride-1,k,k-stride-1,k-stride);
    }
  }
  const geometry=new THREE.BufferGeometry();
  const position=new THREE.BufferAttribute(xyz,3).setUsage(THREE.DynamicDrawUsage);
  const ageStrength=new THREE.BufferAttribute(state,2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position',position);geometry.setAttribute('wakeAgeStrength',ageStrength);
  geometry.setAttribute('uv',new THREE.BufferAttribute(coords,2));
  geometry.setIndex(indices);geometry.computeVertexNormals();geometry.setDrawRange(0,0);
  const time=uniform(0), info=attribute('wakeAgeStrength','vec2');
  const p=positionWorld, side=uv().x.mul(2).sub(1).abs();
  const fold=surfaceNoise(vec3(p.x.mul(.83),p.z.mul(.88),time.mul(.33)));
  const agitation=surfaceNoise(vec3(p.x.mul(2.14).add(fold.mul(1.18)),p.z.mul(2.52),time.mul(.57)));
  const cells=surfaceNoise(vec3(p.x.mul(4.87).add(fold.mul(1.42)),p.z.mul(5.61).add(agitation.mul(.83)),time.mul(.29)));
  const disperse=smoothstep(.04,.95,info.x);
  const cross=side.add(fold.mul(.28).mul(disperse).add(agitation.mul(.11))).abs();
  const edge=float(1).sub(smoothstep(.68,.99,cross));
  const core=float(1).sub(smoothstep(.05,.63,cross)).mul(float(1).sub(smoothstep(.16,.70,info.x)));
  const sheets=smoothstep(-.22,.46,agitation.add(fold.mul(.52)).sub(disperse.mul(.36)));
  const filaments=float(1).sub(smoothstep(.02,.21,cells.abs()))
    .mul(smoothstep(-.53,.34,fold.add(agitation.mul(.53)).sub(disperse.mul(.40))));
  const boil=core.mul(smoothstep(-.53,.31,cells.add(agitation.mul(.61)))).mul(.71);
  const white=boil.add(sheets.mul(.56)).add(filaments.mul(.53)).clamp(0,1);
  const material=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide});
  material.colorNode=mix(color('#397a80'),color('#e8f2e7'),white);
  material.opacityNode=edge.mul(white.mul(.70).add(core.mul(.19)).add(sheets.mul(.11)))
    .mul(float(1).sub(smoothstep(.11,.99,info.x))).mul(info.y);
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;mesh.renderOrder=2;scene.add(mesh);
  const path=[];
  const head={};
  const duration=5.6;
  function reset(){path.length=0;geometry.setDrawRange(0,0);}
  function update({t,x,z,speed,fx,fz,wave}){
    head.x=x-fx*3.06;head.z=z-fz*3.06;head.fx=fx;head.fz=fz;head.t=t;head.speed=speed;
    const last=path[0];
    if(speed>.6&&(!last||t-last.t>.067)){
      path.unshift({...head});
      if(path.length>=count)path.pop();
    }
    while(path.length&&t-path.at(-1).t>duration)path.pop();
    let rows=0;
    if(path.length){
      const tip=speed>.64&&Math.hypot(path[0].x-head.x,path[0].z-head.z)>.06;
      rows=path.length+Number(tip);
      for(let i=0;i<rows;i++){
        const knot=tip?(i===0?head:path[i-1]):path[i];
        const age=t-knot.t;
        const intensity=THREE.MathUtils.smoothstep(knot.speed,.6,7.8);
        const spread=.68+knot.speed*.031+(1-Math.exp(-age*.9))*(.74+knot.speed*.074)+age*.34;
        const drift=Math.sin(knot.t*2.13+knot.x*.09)*age*.22;
        const cx=knot.x-knot.fx*age*.31+knot.fz*drift;
        const cz=knot.z-knot.fz*age*.31-knot.fx*drift;
        for(let j=0;j<=chords;j++){
          const side=j/chords*2-1;
          const sx=cx+knot.fz*side*spread,sz=cz-knot.fx*side*spread;
          const k=i*stride+j;
          // A thin offset keeps the foam attached to moving crests without depth fighting.
          const lift=intensity*Math.exp(-age*1.7)*(1-side*side)*(.075+.04*Math.sin(knot.t*14+side*7));
          xyz[k*3]=sx;xyz[k*3+1]=wave(sx,sz)+.068+lift;xyz[k*3+2]=sz;
          state[k*2]=age/duration;state[k*2+1]=intensity;
        }
      }
    }
    position.needsUpdate=true;ageStrength.needsUpdate=true;mesh.visible=rows>1;
    geometry.setDrawRange(0,Math.max(0,rows-1)*chords*6);
  }
  return {reset,update};
}