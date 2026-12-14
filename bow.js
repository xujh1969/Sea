import * as THREE from 'three';
import { attribute, cameraPosition, color, float, instancedBufferAttribute, mix, normalWorldGeometry, positionWorld, smoothstep, uv, vec3 } from 'three/tsl';

import { surfaceNoise } from './surface-noise.js';

// sailing 决定船体尺度（护卫舰/机动艇）；rich 决定浪花技法，两者互不绑定。
export function createBowWater(scene,hullWash,sailing=false,rich=sailing){
  const bow=sailing?8.6:3.32, shoulder=sailing?6.1:1.47, beam=sailing?1.89:.96;
  // Keep the instance matrices below the 16 KiB uniform binding floor in WebGPU compatibility mode.
  const count=240, fade=new THREE.InstancedBufferAttribute(new Float32Array(count),1).setUsage(THREE.DynamicDrawUsage);
  const spray=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false});
  const shade=smoothstep(-.45,.85,normalWorldGeometry.dot(vec3(.42,.84,-.34)));
  spray.colorNode=mix(color('#7aa0a9'),color('#e7f1ed'),shade);
  spray.opacityNode=instancedBufferAttribute(fade)
    .mul(smoothstep(.20,.68,cameraPosition.distance(positionWorld)));
  const drops=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,1),spray,count);
  drops.frustumCulled=false;drops.renderOrder=2;drops.count=0;scene.add(drops);
  const spillLimit=24,segments=6,rows=8,stride=segments+1,verts=stride*(rows+1);
  const positions=new Float32Array(spillLimit*verts*3),opacity=new Float32Array(spillLimit*verts);
  const indices=[],coords=[];
  for(let s=0;s<spillLimit;s++)for(let j=0;j<=rows;j++)for(let i=0;i<=segments;i++){
    const p=s*verts+j*stride+i;
    coords.push(i/segments,j/rows);
    if(i&&j)indices.push(p,p-1,p-stride-1,p,p-stride-1,p-stride);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('waterDensity',new THREE.BufferAttribute(opacity,1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2));
  geometry.setIndex(indices);geometry.computeVertexNormals();geometry.setDrawRange(0,0);
  const film=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide});
  const p=positionWorld, alongEdge=uv().x.mul(2).sub(1).abs();
  const grain=surfaceNoise(p.mul(14.5));
  const breakup=surfaceNoise(p.mul(6.2).add(grain.mul(.77)));
  const white=smoothstep(-.40,.52,breakup.add(grain.mul(.53)));
  film.colorNode=mix(color('#659baa'),color('#e9f2ed'),white.mul(.74).add(.16));
  film.opacityNode=attribute('waterDensity','float').mul(white.mul(.79).add(.17))
    .mul(float(1).sub(smoothstep(.35,.98,alongEdge.add(grain.mul(.18)))));
  const lifted=new THREE.Mesh(geometry,film);
  lifted.frustumCulled=false;lifted.renderOrder=2.02;scene.add(lifted);
  const spills=[];
  let salt=29351;
  function random(){salt=(Math.imul(salt,1664525)+1013904223)>>>0;return salt/4294967296;}
  const particles=[],pose=new THREE.Object3D(),point=new THREE.Vector3(),velocity=new THREE.Vector3();
  const up=new THREE.Vector3(0,1,0);
  const banks=[{sign:-1,load:0,emission:0},{sign:1,load:0,emission:0}];
  let emission=0,energy=0;
  function reset(){
    particles.length=0;emission=0;energy=0;hullWash.value.set(0,0,0,0);drops.count=0;
    for(const bank of banks){bank.load=0;bank.emission=0;}
    spills.length=0;geometry.setDrawRange(0,0);
  }
  const smooth=THREE.MathUtils.smoothstep;
  function update({t,dt,x,z,speed,fx,fz,wave,boat,storm}){
    const rx=fz,rz=-fx;
    const touchX=x+fx*bow,touchZ=z+fz*bow;
    const bowWave=wave(touchX,touchZ);
    point.set(0,-.19,bow).applyQuaternion(boat.quaternion).add(boat.position);
    const immersion=smooth(bowWave-point.y,-.19,.59);
    const incoming=smooth(wave(touchX+fx*.95,touchZ+fz*.95)-bowWave,.015,.36);
    const impact=immersion*(.15+incoming*.85)*(.16+storm*.84);
    const motion=smooth(speed,.60,sailing?8.2:12);
    energy=THREE.MathUtils.damp(energy,motion*(.56+.44*immersion),8.4,dt);
    for(const bank of banks){
      const side=bank.sign;
      const sx=x+fx*shoulder+rx*side*beam,sz=z+fz*shoulder+rz*side*beam;
      const water=wave(sx,sz);
      const lift=wave(sx+fx*.94+rx*side*.45,sz+fz*.94+rz*side*.45)-water;
      point.set(side*(beam-.08),-.14,shoulder).applyQuaternion(boat.quaternion).add(boat.position);
      const immersion=smooth(water-point.y,-.18,.32);
      // 技法版侧浪不靠风暴开门：平静海面也按波唇抬升持续起浪。
      const strike=sailing?motion*(.14+immersion*(.36+.5*smooth(lift,-.06,.23)))
        :rich?motion*(.14+immersion*(.36+.5*smooth(lift,-.02,.2)))
        :motion*immersion*(.19+.81*smooth(lift,-.02,.2))*(.36+storm*.64);
      bank.load=THREE.MathUtils.damp(bank.load,strike, strike>bank.load?13:4.7,dt);
      bank.emission+=dt*bank.load*(sailing||rich?24+8*storm:17+32*storm);
      while(bank.emission>=1){
        bank.emission--;
        // A packet of air-filled water parts from the wave lip, expanding as it falls back.
        // 技法版用 sqrt 扇形从船首张开，射程仍按各自船长缩放。
        const fore=sailing?3.2+random()*5.4:rich?bow*.16+random()*bow*.84:.53+random()*2.17;
        const fan=rich?Math.sqrt(1-smooth(fore,-bow*.12,bow*1.14)):1-smooth(fore,-4.1,3.7);
        const across=((sailing?.58:rich?.26:.19)+fan*((sailing?2.44:2.39)+energy*.22))*side;
        const rootX=x+fx*fore+rx*across,rootZ=z+fz*fore+rz*across;
        const rootY=wave(rootX,rootZ)+energy*.17+bank.load*.40;
        const reach=(sailing?1.54:rich?1.22:1.05)+bank.load*2.2, rise=(sailing?2.42:rich?1.72:1.30)+bank.load*2.6;
        if(bank.load>.15&&spills.length<spillLimit)spills.push({x:rootX,z:rootZ,t,side,fx,fz,reach,rise,load:bank.load,speed});
        for(let i=0;i<13;i++){
          const angle=random()*Math.PI*2,radius=random()*.22;
          const spread=(random()-.5)*1.56, wind=.73+random()*.51;
          particles.push({
            x:rootX+fx*Math.cos(angle)*radius,z:rootZ+fz*Math.cos(angle)*radius,
            y:rootY+Math.sin(angle)*radius,
            vx:rx*side*reach*wind+fx*(speed*.34+spread),
            vz:rz*side*reach*wind+fz*(speed*.34+spread),
            vy:rise*wind,born:t,life:.26+random()*.33,
            size:.007+random()**2*(.019+bank.load*.037),foam:true
          });
        }
      }
    }
    hullWash.value.set(energy,motion*impact,banks[0].load,banks[1].load);
    if(energy>.09)emission+=dt*energy*(43+158*impact);
    else emission=0;
    while(emission>=1){
      emission--;
      const sign=random()<.5?-1:1;
      // Droplets lift from the same widening crest that displaces the ocean mesh.
      const fore=sailing?8.84-random()**1.6*10:rich?bow*.97-random()**1.6*bow*1.2:3.19-random()**1.6*4.1;
      const fan=rich?Math.sqrt(1-smooth(fore,-bow*.12,bow*1.14)):1-smooth(fore,-4.1,3.7);
      const lateral=sign*((sailing?.58:rich?.26:.19)+fan*((sailing?2.44:2.39)+energy*.22)+(random()-.5)*.47);
      const height=(energy*.30+motion*impact*.64)*(1-smooth(fore,sailing?8:rich?bow*.85:2.84,sailing?10:rich?bow*1.31:4.35));
      const sx=x+fx*fore+rx*lateral,sz=z+fz*fore+rz*lateral;
      const thrust=.78+energy*(.7+random()*2.35),along=speed*(.13+random()*.36);
      particles.push({x:sx,z:sz,y:wave(sx,sz)+height+.02,
        vx:thrust*sign*rx+fx*along,vz:thrust*sign*rz+fz*along,
        vy:.18+energy*(.35+random()*.76)+impact*(.4+random()*2.3),born:t,life:.19+random()*.52,
        size:.003+random()**2*.013+energy*.003});
    }
    let visible=0;
    for(let i=spills.length-1;i>=0;i--){
      const spill=spills[i],age=t-spill.t;
      if(age>.64){spills.splice(i,1);continue;}
      const lift=Math.max(0,age*(spill.rise-5.4*age));
      const spread=(sailing?.72:rich?.46:.26)+spill.load*.45+age*.34;
      const fade=smooth(age,0,.10)*(1-smooth(age,.29,.64))*Math.min(1,spill.load*3.2);
      // Sample a local water plane per small splash instead of evaluating waves at all 63 vertices.
      const base=wave(spill.x,spill.z);
      const dx=wave(spill.x+.5,spill.z)-wave(spill.x-.5,spill.z);
      const dz=wave(spill.x,spill.z+.5)-wave(spill.x,spill.z-.5);
      for(let j=0;j<=rows;j++)for(let k=0;k<=segments;k++){
        const v=j/rows,u=k/segments*2-1;
        const flight=age*(.27+.73*v);
        // The lip rolls outward, then curls down into the foam.
        const curl=rich?lift*v*v*(.56+.17*Math.sin(spill.t*8+u*4)):0;
        const drift=spill.side*(flight*spill.reach+v*v*.16+curl);
        const forward=spill.speed*flight*.29+u*spread;
        const x=spill.x+spill.fx*forward+spill.fz*drift,z=spill.z+spill.fz*forward-spill.fx*drift;
        const crown=Math.sin(Math.PI*(.10+.81*v))*(1-u*u*.51);
        const at=visible*verts+j*stride+k;
        positions[at*3]=x;positions[at*3+2]=z;
        positions[at*3+1]=base+dx*(x-spill.x)+dz*(z-spill.z)+.026+(sailing?.23:rich?.12:0)*energy*(1-v)+lift*crown*(.82+.18*Math.sin(u*8+spill.t*10));
        opacity[at]=fade*smooth(v,.02,.23)*(1-smooth(v,.65,1))*(rich?1.16:.88);
      }
      visible++;
    }
    geometry.setDrawRange(0,visible*rows*segments*6);lifted.visible=visible>0;
    geometry.attributes.position.needsUpdate=true;geometry.attributes.waterDensity.needsUpdate=true;
    let next=0;
    for(let i=0;i<particles.length;i++){
      const drop=particles[i], age=t-drop.born;
      if(age>drop.life)continue;
      const px=drop.x+drop.vx*age,pz=drop.z+drop.vz*age;
      const py=drop.y+drop.vy*age-4.905*age*age;
      if(age>.07&&py<wave(px,pz))continue;
      particles[next++]=drop;
      if(next>count)continue;
      pose.position.set(px,py,pz);
      velocity.set(drop.vx,drop.vy-age*9.81,drop.vz);
      const stretch=drop.foam?1.24:1+Math.min(3.9,velocity.length()*.35);
      pose.quaternion.setFromUnitVectors(up,velocity.normalize());
      const size=drop.size*(rich?1.32:1)*(drop.foam?1+age*.9:1);
      pose.scale.set(size,size*stretch,size);
      pose.updateMatrix();drops.setMatrixAt(next-1,pose.matrix);
      fade.array[next-1]=(drop.foam?.70:.62)*Math.min(1,age*28)*Math.min(1,(drop.life-age)*13);
    }
    particles.length=next;drops.count=Math.min(next,count);drops.visible=drops.count>0;
    drops.instanceMatrix.needsUpdate=true;fade.needsUpdate=true;
  }
  return {reset,update};
}