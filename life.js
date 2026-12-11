import * as THREE from 'three';
import { coast } from './ocean.js';

export const waterLifeLayer=2;
const {damp,smoothstep}=THREE.MathUtils;

function body(profile,segments=20){
  return new THREE.LatheGeometry(profile.map(([z,r])=>new THREE.Vector2(r,z)),segments).rotateX(Math.PI/2);
}

function finGeometry(width,height,depth){
  const shape=new THREE.Shape();
  shape.moveTo(-width,0);
  shape.quadraticCurveTo(-width*.64,height*.45,width*.06,height);
  shape.quadraticCurveTo(width*.28,height*.45,width,0);
  shape.lineTo(-width,0);
  return new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:7}).translate(0,0,-depth/2);
}

export function createSeaLife(scene){
  const fishCount=42;
  const silver=new THREE.MeshStandardMaterial({color:'#9cc8c9',roughness:.32,metalness:.24});
  const finSilver=new THREE.MeshStandardMaterial({color:'#496e79',roughness:.56,side:THREE.DoubleSide});
  const fishBody=body([[-.31,.013],[-.23,.029],[-.14,.076],[-.04,.095],[.11,.09],[.22,.069],[.28,.047],[.32,.012]],18).scale(.64,1,1);
  // Dark dorsal scales, pale underside and a small eye are baked per vertex for the instanced school.
  const fishTint=[],shade=new THREE.Color(),flank=new THREE.Color('#b6c5be'),back=new THREE.Color('#426073');
  const points=fishBody.attributes.position,normals=fishBody.attributes.normal;
  for(let i=0;i<points.count;i++){
    const z=points.getZ(i),y=points.getY(i);
    shade.copy(flank).lerp(back,smoothstep(normals.getY(i),-.10,.75));
    if(z>.20&&z<.25&&y>.004&&y<.038&&Math.abs(normals.getX(i))>.72)shade.set('#243339');
    fishTint.push(shade.r,shade.g,shade.b);
  }
  fishBody.setAttribute('color',new THREE.Float32BufferAttribute(fishTint,3));
  silver.vertexColors=true;
  const fish=new THREE.InstancedMesh(fishBody,silver,fishCount);
  const fork=new THREE.Shape();
  fork.moveTo(0,.014);fork.lineTo(-.15,.115);fork.lineTo(-.091,0);fork.lineTo(-.145,-.095);fork.lineTo(0,-.015);fork.closePath();
  const caudal=new THREE.ExtrudeGeometry(fork,{depth:.008,bevelEnabled:false}).rotateY(-Math.PI/2);
  const tails=new THREE.InstancedMesh(caudal,finSilver,fishCount);
  fish.name='Shallow-water fish';
  for(const mesh of [fish,tails]){mesh.frustumCulled=false;mesh.layers.set(waterLifeLayer);scene.add(mesh);}
  const schools=[
    {x:9,z:11.5,rx:5.5,rz:2.05,phase:.2,awayX:0,awayZ:0},
    {x:27,z:12.4,rx:5.6,rz:2.2,phase:2.4,awayX:0,awayZ:0}
  ];
  const pose=new THREE.Object3D(),style=new THREE.Color();
  for(let i=0;i<fishCount;i++){
    style.setHSL(.48+(i%9)*.018,.23,.53+(i%8)*.046);
    fish.setColorAt(i,style);
  }
  const slate=new THREE.MeshStandardMaterial({color:'#536f81',roughness:.32,metalness:.06});
  
  const cetacean=body([[-1.25,.005],[-1.03,.095],[-.64,.22],[-.24,.31],[.19,.36],[.57,.29],[.81,.18],[.91,.025]]);
  // Countershading follows the body curvature, including the tail stock, without a separate belly shell.
  const skin=[],tint=new THREE.Color(),bellyTint=new THREE.Color('#c2ced0'),backTint=new THREE.Color('#485d6b');
  const positions=cetacean.attributes.position,bodyNormals=cetacean.attributes.normal;
  for(let i=0;i<positions.count;i++){
    const flank=bodyNormals.getY(i)+.12*Math.sin(positions.getZ(i)*3.7);
    tint.copy(bellyTint).lerp(backTint,smoothstep(flank,-.72,.24));skin.push(tint.r,tint.g,tint.b);
  }
  cetacean.setAttribute('color',new THREE.Float32BufferAttribute(skin,3));
  const hide=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.27});
  const dorsal=finGeometry(.25,.37,.047).rotateY(Math.PI/2);
  const pectoral=finGeometry(.30,.55,.045).rotateZ(Math.PI/2);
  const lobes=new THREE.Shape();
  lobes.moveTo(0,.12);lobes.quadraticCurveTo(.28,.14,.55,-.30);
  lobes.quadraticCurveTo(.29,-.15,.07,-.18);lobes.lineTo(0,-.11);
  lobes.lineTo(-.07,-.18);lobes.quadraticCurveTo(-.29,-.15,-.55,-.30);
  lobes.quadraticCurveTo(-.28,.14,0,.12);
  const fluke=new THREE.ExtrudeGeometry(lobes,{depth:.033,bevelEnabled:false,curveSegments:9}).rotateX(Math.PI/2);
  const rostrum=new THREE.SphereGeometry(1,14,10);
  const darkEye=new THREE.MeshBasicMaterial({color:'#121b29'});
  function dolphin(){
    const animal=new THREE.Group();
    const part=(geo,mat,x,y,z,sx=1,sy=1,sz=1)=>{
      const mesh=new THREE.Mesh(geo,mat);mesh.position.set(x,y,z);mesh.scale.set(sx,sy,sz);animal.add(mesh);return mesh;
    };
    part(cetacean,hide,0,0,0,.93,1,.98);
    part(rostrum,slate,0,-.081,.88,.118,.079,.30);
    part(dorsal,slate,0,.29,-.18);
    part(pectoral,slate,-.24,-.12,.36).rotation.z=-.35;
    part(pectoral,slate,.24,-.12,.36,-1,1,1).rotation.z=.35;
    const tail=part(fluke,slate,0,.015,-1.26);
    for(const sign of [-1,1])part(rostrum,darkEye,sign*.207,.068,.64,.035,.035,.031);
    animal.visible=false;scene.add(animal);
    return {animal,tail};
  }
  const pod=Array.from({length:3},dolphin);
  const splash=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.044,1),new THREE.MeshBasicMaterial({color:'#d3e8e8',transparent:true,opacity:.62,depthWrite:false}),36);
  splash.frustumCulled=false;splash.renderOrder=2;splash.count=0;splash.visible=false;scene.add(splash);
  let journey=null, completed=false;
  function reset(){
    for(const school of schools){school.awayX=0;school.awayZ=0;}
    journey=null;completed=false;splash.count=0;splash.visible=false;
    for(const {animal} of pod)animal.visible=false;
  }
  function update({t,dt,x,z,speed,wet,wave,heading}){
    for(let k=0;k<schools.length;k++){
      const school=schools[k], phase=t*.63+school.phase;
      const cx=school.x+Math.cos(phase)*school.rx, cz=school.z+Math.sin(phase)*school.rz;
      const dx=cx-x,dz=cz-z, distance=Math.hypot(dx,dz);
      const alarm=(1-smoothstep(distance,1.8,8.8))*(.52+smoothstep(speed,0,4)*.48);
      school.awayX=damp(school.awayX,(dx/Math.max(distance,.2))*alarm*4.2,2.4,dt);
      school.awayZ=damp(school.awayZ,((dz/Math.max(distance,.2))*.62+.38)*alarm*3.5,2.4,dt);
      const headingFish=Math.atan2(-Math.sin(phase)*school.rx+school.awayX,Math.cos(phase)*school.rz+school.awayZ);
      for(let j=0;j<fishCount/2;j++){
        const index=k*fishCount/2+j;
        const a=j*2.399963, spread=Math.sqrt(j)*.43;
        const fx=cx+school.awayX+Math.cos(a)*spread+Math.sin(t*2.1+j)*.22;
        const fz=cz+school.awayZ+Math.sin(a)*spread*.67;
        const dock=Math.abs(fx-15)<3.55&&fz<12.35;
        const safeZ=dock?12.65+Math.abs(fz-12.35)*.22:fz;
        pose.position.set(fx,wave(fx,safeZ)-.34-(j%7)*.072-wet*.24,safeZ);
        pose.rotation.set(0,headingFish+Math.sin(t*8+j)*.13,.12*Math.sin(t*5.8+j));
        pose.scale.setScalar(.78+(j%6)*.09);
        pose.updateMatrix();fish.setMatrixAt(index,pose.matrix);
        pose.translateZ(-.30*pose.scale.z);
        pose.rotateY(.38*Math.sin(t*11.4+j));
        pose.updateMatrix();tails.setMatrixAt(index,pose.matrix);
      }
    }
    fish.instanceMatrix.needsUpdate=true;tails.instanceMatrix.needsUpdate=true;
    if(!journey&&!completed&&x>80&&x<123&&z<-18&&z>-73){
      // A passing pod follows a finite safe corridor on the east side of the cape.
      const direction=Math.cos(heading)<0?-1:1;
      journey={t,x:Math.max(94,x+11),z:z+direction*9,direction};
    }
    if(!journey)return null;
    const age=t-journey.t;
    if(age>19){reset();completed=true;return null;}
    const direction=journey.direction;
    let nearest=null,nearestDistance=41;
    splash.count=0;
    pod.forEach(({animal,tail},i)=>{
      const phase=age-i*.62;
      const surfacing=Math.max(0,Math.sin(phase*1.83-.88));
      const dx=journey.x+i*1.8+Math.sin(age*.29+i*.31)*3.2;
      const dz=journey.z+direction*(age*3.06-i*3.05);
      const near=Math.hypot(dx-x,dz-z);
      const px=dx+Math.max(0,8-near)*1.12;
      const height=-.82+surfacing**2*(i===0?1.57:1.26);
      animal.position.set(px,wave(px,dz)+height,dz);
      animal.rotation.set(-Math.cos(phase*1.83-.88)*surfacing*.52,direction<0?Math.PI:0,.10*Math.sin(phase*4),'YXZ');
      animal.visible=phase>0&&coast(px,dz)>1.08;
      for(const part of animal.children)part.layers.set(height<-.27?waterLifeLayer:0);
      tail.rotation.x=.23*Math.sin(phase*7.3);
      if(!animal.visible)return;
      const relative=Math.hypot(px-x,dz-z);
      if(relative<nearestDistance&&height>-.47){nearest=animal.position;nearestDistance=relative;}
      if(surfacing>.48){
        for(let j=0;j<12;j++){
          const burst=THREE.MathUtils.clamp((1-surfacing)*1.93+(j%4)*.058,0,1);
          const angle=j*2.399963+phase*.18;
          const reach=.27+(j%5)*.11+burst*.52;
          const sx=px+Math.cos(angle)*reach,sz=dz+Math.sin(angle)*reach-direction*burst*.46;
          const leap=Math.sin(burst*Math.PI)*(.16+(j%5)*.059);
          pose.position.set(sx,wave(sx,sz)+leap,sz);
          pose.rotation.set(Math.sin(angle)*.43,angle,Math.cos(angle)*.47);
          const radius=(1-burst*.72)*(.46+(j%6)*.081);
          pose.scale.set(radius,radius*(1.2+burst*1.31),radius);
          pose.updateMatrix();splash.setMatrixAt(splash.count++,pose.matrix);
        }
      }
    });
    splash.instanceMatrix.needsUpdate=true;splash.visible=splash.count>0;
    return nearest;
  }
  return {update,reset};
}