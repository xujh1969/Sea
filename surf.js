import * as THREE from 'three';
import { attribute, color, float, instancedBufferAttribute, mix, positionWorld, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import { surfaceNoise } from './surface-noise.js';
import { createBreakers } from './breakers.js';
import { islandOutline, outerElevationAt, outerIslands } from './islands.js?v=56-strata';
import { islandWidth, islandDepth, islandZ, coastShape, coast } from './ocean.js';

export function createCoastalSpray(scene,elevationAt){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d');
  const fade=ctx.createRadialGradient(32,32,0,32,32,30);
  fade.addColorStop(0,'#efffff');
  fade.addColorStop(.26,'#efffffd8');
  fade.addColorStop(.65,'#c7e8ee55');
  fade.addColorStop(1,'#c7e8ee00');
  ctx.fillStyle=fade;ctx.fillRect(0,0,64,64);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  const mist=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({
    map:texture,color:'#cbe2e5',transparent:true,depthWrite:false,opacity:.35,side:THREE.DoubleSide
  }),240);
  mist.count=0;mist.frustumCulled=false;mist.renderOrder=2;scene.add(mist);
  // Follow the wave surface with a subdivided patch instead of a plane that intersects the swell.
  const foamLimit=36, cells=5, rowSize=cells+1, patchVertices=rowSize*rowSize;
  const foamXYZ=new Float32Array(foamLimit*patchVertices*3);
  const fadeValues=new Float32Array(foamLimit*patchVertices*2);
  const foamUV=[],foamIndices=[];
  for(let patch=0;patch<foamLimit;patch++){
    for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++){
      const k=patch*patchVertices+j*rowSize+i;foamUV.push(i/cells,j/cells);
      if(i&&j)foamIndices.push(k,k-1,k-rowSize-1,k,k-rowSize-1,k-rowSize);
    }
  }
  const foamGeo=new THREE.BufferGeometry();
  foamGeo.setAttribute('position',new THREE.BufferAttribute(foamXYZ,3).setUsage(THREE.DynamicDrawUsage));
  foamGeo.setAttribute('contactFade',new THREE.BufferAttribute(fadeValues,2).setUsage(THREE.DynamicDrawUsage));
  foamGeo.setAttribute('uv',new THREE.Float32BufferAttribute(foamUV,2));foamGeo.setIndex(foamIndices);
  foamGeo.computeVertexNormals();foamGeo.setDrawRange(0,0);
  const backwashMat=new THREE.MeshBasicNodeMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide
  });
  const backwashClock=uniform(0);
  const contact=attribute('contactFade','vec2');
  const coord=uv();
  const phase=positionWorld.x.mul(.23).add(positionWorld.z.mul(.19));
  const bends=surfaceNoise(vec3(coord.x.mul(3.8),coord.y.mul(2.1),phase.mul(.31)));
  const ribbons=surfaceNoise(vec3(coord.x.mul(11).add(bends.mul(2.2)),
    coord.y.mul(3.4).sub(backwashClock.mul(.29)),phase.mul(.16)));
  const grains=surfaceNoise(vec3(positionWorld.xz.mul(5.2),backwashClock.mul(.21)));
  const edge=coord.mul(2).sub(1).abs();
  const cover=float(1).sub(smoothstep(.37,.99,edge.x.add(bends.mul(.19))))
    .mul(float(1).sub(smoothstep(.44,.995,edge.y)));
  const density=smoothstep(contact.y.mul(.32).sub(.29),.55,ribbons.add(bends.mul(.39)).add(grains.mul(.25)));
  backwashMat.colorNode=mix(color('#7fa6a7'),color('#e7eee6'),density.mul(.76).add(.21));
  backwashMat.opacityNode=contact.x.mul(cover).mul(density);
  const backwash=new THREE.Mesh(foamGeo,backwashMat);
  backwash.frustumCulled=false;backwash.renderOrder=2;scene.add(backwash);

  let randomSeed=73631;
  const random=()=>{randomSeed=(Math.imul(randomSeed,1664525)+1013904223)>>>0;return randomSeed/4294967296;};
  const streams=createBreakers(scene,random);
  const reefs=[];
  for(let i=0;i<30;i++){
    const angle=Math.PI+.07+i*(Math.PI-.14)/29+.041*Math.sin(i*3.11);
    const scale=coastShape(angle)*(1.013+.011*Math.sin(i*5.17));
    const x=Math.cos(angle)*islandWidth*scale,z=islandZ+Math.sin(angle)*islandDepth*scale;
    const vx=coast(x+.18,z)-coast(x-.18,z);
    const vz=coast(x,z+.18)-coast(x,z-.18);
    const length=Math.hypot(vx,vz);
    reefs.push({x,z,nX:vx/length,nZ:vz/length,crest:-1.8,threshold:.64+.23*Math.sin(i*8.2)});
  }
  // Derive contact normals from the same outlines drawn on the navigation chart.
  for(const island of outerIslands)for(let i=0;i<13;i++){
    const a=(i/13*Math.PI*2)+.072*Math.sin(i*3.7+island.seed);
    const [x,z]=islandOutline(island,a);
    const [ax,az]=islandOutline(island,a-.026),[bx,bz]=islandOutline(island,a+.026);
    const length=Math.hypot(bx-ax,bz-az);
    reefs.push({x,z,nX:(bz-az)/length,nZ:(ax-bx)/length,crest:-1.8,
      threshold:.27+.21*Math.sin(i*6.3+island.seed),outer:true});
  }
  const particles=[], foam=[];
  const pose=new THREE.Object3D();
  function burst(x,z,y,nX,nZ,power,t,count,cliff=false){
    for(let i=0;i<count;i++){
      const spread=(random()-.5)*(cliff?2.4:3.9);
      const side=(random()-.5)*(cliff?2.7:1.5);
      particles.push({x:x+side*nZ,z:z-side*nX,y,t,
        vx:nX*(.61+1.67*random())*power+nZ*spread,
        vz:nZ*(.61+1.67*random())*power-nX*spread,
        vy:(1.74+random()*(cliff?4.3:4.1))*power,
        size:(.10+random()*(cliff?.67:.62))*power,ttl:cliff?.75+random()*.51:.44+random()*.45});
    }
  }
  // Locate the actual rock/water intersection along the incoming crest before spawning spray.
  function contactAt(reef,wave){
    const {x,z,nX,nZ}=reef;
    const heightAt=reef.outer?outerElevationAt:elevationAt;
    const heightError=d=>heightAt(x+d*nX,z+d*nZ)-wave(x+d*nX,z+d*nZ);
    let land=reef.outer?-5:-9,sea=reef.outer?6:10;
    if(heightError(land)<0||heightError(sea)>0)return null;
    for(let i=0;i<7;i++){
      const mid=(sea+land)*.5;
      if(heightError(mid)>0)land=mid;else sea=mid;
    }
    return {x:x+nX*sea,z:z+nZ*sea,nX,nZ};
  }
  function reset(){
    particles.length=foam.length=0;streams.reset();
    for(const reef of reefs)reef.crest=-1.8;
  }
  function update({camera,t,wave,x,z,storm}){
    for(const reef of reefs){
      const {nX,nZ}=reef;
      if(Math.hypot(reef.x-x,reef.z-z)>90){reef.crest=-1.8;continue;}
      const lift=wave(reef.x+nX*1.3,reef.z+nZ*1.3);
      const trigger=reef.threshold-storm*.42;
      if(lift>trigger&&reef.crest<=trigger){
        const slope=lift-wave(reef.x+nX*3.4,reef.z+nZ*3.4);
        const impact=.76+storm*(reef.outer?.79:.61)+Math.max(0,slope)*.43;
        const shore=contactAt(reef,wave);
        if(shore){
          const contactY=wave(shore.x,shore.z);
          burst(shore.x,shore.z,contactY-.10,nX,nZ,impact,t,storm>.5?25:13,true);
          foam.push({...shore,t,scale:impact});
          if(storm>.28||(reef.outer&&slope>.23))streams.burst(shore,contactY-.17,t,impact);
        }
      }
      reef.crest=lift;
    }
    while(particles.length>260)particles.shift();
    for(let i=particles.length-1;i>=0;i--)if(t-particles[i].t>particles[i].ttl)particles.splice(i,1);
    mist.count=Math.min(particles.length,240);mist.visible=mist.count>0;
    for(let i=0;i<mist.count;i++){
      const p=particles[i],a=t-p.t;
      const sx=p.x+a*p.vx,sz=p.z+a*p.vz;
      const y=p.y+p.vy*a-6.2*a*a;
      const size=p.size*Math.max(.015,1-a/p.ttl);
      pose.position.set(sx,y,sz);
      pose.quaternion.copy(camera.quaternion);
      pose.scale.set(size*(1+a*.9),size*(1.47+a*1.1),1);
      pose.updateMatrix();
      mist.setMatrixAt(i,pose.matrix);
    }
    streams.update(t,wave);
    while(foam.length&&t-foam[0].t>4.7)foam.shift();
    backwashClock.value=t;
    let patches=0;
    const {smoothstep}=THREE.MathUtils;
    for(let i=foam.length-1;i>=0&&patches<foamLimit;i--){
      const p=foam[i],age=t-p.t;
      if(Math.hypot(p.x-x,p.z-z)>64)continue;
      const flow=.48+age*(1.45+Math.min(.9,p.scale*.34));
      const curl=Math.sin(age*.9+p.x*.30)*age*.58;
      const cx=p.x+p.nX*flow+p.nZ*curl,cz=p.z+p.nZ*flow-p.nX*curl;
      const spread=(2.46+age*.43)*p.scale;
      const length=(1.54+age*1.73)*p.scale;
      const fade=smoothstep(age,0,.28)*(1-smoothstep(age,.75,4.7))*.52;
      const bend=Math.sin(p.x*.14+age*.73)*age*.39;
      for(let j=0;j<=cells;j++)for(let k=0;k<=cells;k++){
        const across=(k/cells-.5)*spread,along=(j/cells-.5)*length+Math.sin(k/cells*Math.PI)*bend;
        const sx=cx+p.nX*along+p.nZ*across,sz=cz+p.nZ*along-p.nX*across;
        const num=patches*patchVertices+j*rowSize+k;
        foamXYZ[num*3]=sx;foamXYZ[num*3+1]=wave(sx,sz)+.071;foamXYZ[num*3+2]=sz;
        fadeValues[num*2]=fade;
        fadeValues[num*2+1]=age/4.7;
      }
      patches++;
    }
    foamGeo.setDrawRange(0,patches*cells*cells*6);backwash.visible=patches>0;
    foamGeo.attributes.position.needsUpdate=true;
    foamGeo.attributes.contactFade.needsUpdate=true;
    mist.instanceMatrix.needsUpdate=true;
  }
  function impactAt(target,t,strength,wave){
    const reef=contactAt(target,wave);
    if(!reef)return;
    const {x,z,nX,nZ}=reef;
    const elevation=wave(x,z);
    foam.push({x,z,nX,nZ,t,scale:strength*1.12});
    burst(x,z,elevation-.13,nX,nZ,strength,t,29,true);
    streams.burst(reef,elevation-.18,t,strength);
  }
  return {update,reset,impactAt};
}

export function createRainRipples(scene){
  const count=138;
  const levels=new THREE.InstancedBufferAttribute(new Float32Array(count),1).setUsage(THREE.DynamicDrawUsage);
  const geometry=new THREE.RingGeometry(.88,1,20).rotateX(-Math.PI/2);
  const mat=new THREE.MeshBasicNodeMaterial({color:'#b0c7c9',transparent:true,depthWrite:false});
  mat.opacityNode=instancedBufferAttribute(levels);
  const rings=new THREE.InstancedMesh(geometry,mat,count);
  rings.name='Random rain ripple rings';
  rings.frustumCulled=false;rings.renderOrder=2;rings.visible=false;scene.add(rings);
  const drops=Array.from({length:count},()=>({born:-Infinity}));
  const pose=new THREE.Object3D();
  let wasRaining=false;
  function update({t,x,z,wet,wave}){
    rings.visible=wet>.075;
    if(!rings.visible){wasRaining=false;return;}
    for(let i=0;i<count;i++){
      const drop=drops[i];
      if(!wasRaining||t-drop.born>drop.life||Math.hypot(drop.x-x,drop.z-z)>25){
        const angle=Math.random()*Math.PI*2;
        const distance=Math.sqrt(Math.random())*21;
        drop.x=x+distance*Math.cos(angle);drop.z=z+distance*Math.sin(angle);
        drop.life=.24+Math.random()*.57;
        drop.born=t-(wasRaining?0:Math.random()*drop.life);
        drop.size=.045+Math.random()*.155;
      }
      const age=(t-drop.born)/drop.life;
      const radius=.011+drop.size*age;
      pose.position.set(drop.x,wave(drop.x,drop.z)+.037,drop.z);
      pose.scale.set(radius,1,radius);
      pose.updateMatrix();rings.setMatrixAt(i,pose.matrix);
      levels.array[i]=wet*Math.sin(Math.PI*age)*(.19+drop.size*.25);
    }
    wasRaining=true;
    levels.needsUpdate=true;rings.instanceMatrix.needsUpdate=true;
  }
  return {update};
}