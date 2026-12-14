import * as THREE from 'three';
import { createMissileSmoke } from './missile-smoke.js';

const cooldowns={deckgun:.94,torpedo:7.5,missile:3.5};
const machineCadence=.070;
const frameUp=new THREE.Vector3(0,1,0);

export function createBonusWeapons({scene,camera,boat,fx,launchGun,nearestEnemy,sweep,hit,report,weapon=()=>{}}){
  const moving=[],mounts=[],lingeringSmoke=[];
  const metal=new THREE.MeshStandardMaterial({color:'#35474c',metalness:.52,roughness:.48});
  const bands=new THREE.MeshStandardMaterial({color:'#bda56e',metalness:.65,roughness:.36});
  const hull=new THREE.MeshStandardMaterial({color:'#d7ddd3',roughness:.45});
  const rocketShape=new THREE.CapsuleGeometry(.18,.66,4,9);
  const flameOuter=new THREE.ConeGeometry(.14,.70,10);
  const flameInner=new THREE.ConeGeometry(.082,.46,8);
  const amber=new THREE.MeshBasicMaterial({color:new THREE.Color(2.2,.58,.08),toneMapped:false});
  const hot=new THREE.MeshBasicMaterial({color:new THREE.Color(3.2,1.38,.48),toneMapped:false});
  const heading=new THREE.Vector3(),nozzle=new THREE.Vector3(),aimOrigin=new THREE.Vector3();
  const wakeMaterial=new THREE.MeshBasicMaterial({color:'#e1fafc',transparent:true,vertexColors:true,
    depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1});
  const weaponGroup=new THREE.Group();
  boat.add(weaponGroup);
  let id='',ready=0,count=0,clock=0;

  function part(parent,geometry,material,x,y,z,turn=0){
    const mesh=new THREE.Mesh(geometry,material);
    mesh.position.set(x,y,z);mesh.rotation.x=turn;
    parent.add(mesh);
    return mesh;
  }
  function buildTurret(z,big){
    const mount=new THREE.Group();
    mount.position.set(0,2.06,z);weaponGroup.add(mount);
    part(mount,new THREE.CylinderGeometry(big?.39:.23,.43,.25,10),metal,0,.14,0);
    part(mount,new THREE.BoxGeometry(big?.66:.32,big?.45:.25,big?.58:.34),metal,0,.37,.04);
    const barrel=big?.105:.039,length=big?.96:.7;
    const pivot=new THREE.Group();
    pivot.position.y=.45;mount.add(pivot);
    part(pivot,new THREE.CylinderGeometry(barrel*.81,barrel,length,9),metal,0,0,length*.57,Math.PI/2);
    part(pivot,new THREE.CylinderGeometry(barrel*1.14,barrel*1.14,.15,9),bands,0,0,length,.5*Math.PI);
    mounts.push({mount,pivot,length});
  }
  function equip(next){
    clear();
    weaponGroup.traverse(obj=>{if(obj.isMesh)obj.geometry.dispose();});
    weaponGroup.clear();mounts.length=0;id=next;count=0;
    if(id==='machinegun'||id==='deckgun'){
      buildTurret(6.8,id==='deckgun');buildTurret(-6,id==='deckgun');
    }else if(id==='torpedo'){
      for(const x of [-1.24,1.24]){
        part(weaponGroup,new THREE.CylinderGeometry(.29,.30,1.8,10),metal,x,-.43,6.7,Math.PI/2);
        part(weaponGroup,new THREE.CylinderGeometry(.32,.32,.17,10),bands,x,-.43,7.42,Math.PI/2);
      }
    }else if(id==='missile'){
      for(const z of [-.9,.18]){
        part(weaponGroup,new THREE.BoxGeometry(.79,.61,.91),metal,1.33,2.15,z);
        part(weaponGroup,new THREE.CylinderGeometry(.26,.27,.15,10),bands,1.33,2.47,z);
      }
    }
  }
  function addWake(){
    const geometry=new THREE.BufferGeometry(),positions=new Float32Array(34*3);
    const normals=new Float32Array(34*3);
    for(let i=1;i<normals.length;i+=3)normals[i]=1;
    const colors=new Float32Array(34*4),indices=[];
    for(let i=0;i<17;i++){
      for(let j=0;j<2;j++){
        const k=(2*i+j)*4;
        colors[k]=colors[k+1]=colors[k+2]=1;
        colors[k+3]=.71*(1-i/16)**1.3;
      }
      if(i<16){
        const a=i*2;indices.push(a,a+1,a+2,a+1,a+3,a+2);
      }
    }
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color',new THREE.BufferAttribute(colors,4));
    geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
    geometry.setIndex(indices);
    const wake=new THREE.Mesh(geometry,wakeMaterial);
    wake.frustumCulled=false;wake.renderOrder=3;scene.add(wake);
    return wake;
  }
  function fire(aim){
    if(!id||ready>0)return false;
    const forward=new THREE.Vector3(Math.sin(boat.rotation.y),0,Math.cos(boat.rotation.y));
    boat.updateWorldMatrix(true,true);
    if(id==='machinegun'||id==='deckgun'){
      const {mount,pivot,length}=mounts[count%mounts.length],big=id==='deckgun';
      const origin=pivot.getWorldPosition(new THREE.Vector3());
      const at=aim?.clone()??origin.clone().addScaledVector(forward,62);
      const {direction,muzzle}=launchGun(origin,at,big,length);
      const yaw=Math.atan2(direction.x,direction.z)-boat.rotation.y;
      mount.rotation.y=yaw;pivot.rotation.x=-Math.asin(direction.y);
      fx.emit('flash',muzzle,direction.clone().multiplyScalar(big?5.1:3),big?.22:.09,big?1.22:.24);
      if(big){
        fx.emit('spark',muzzle,direction.clone().multiplyScalar(7.2),.28,.63);
        for(let i=0;i<5;i++){
          const center=muzzle.clone().addScaledVector(direction,i*.27);
          const drift=direction.clone().multiplyScalar(2+i*.53)
            .add(new THREE.Vector3((i-2)*.33,.45+i*.18,(2-i)*.33));
          fx.emit('smoke',center,drift,1.72+i*.21,.82+i*.19);
        }
      }
    }else if(id==='torpedo'){
      weapon('torpedo',.9);
      for(const x of [-1.24,1.24]){
        const position=boat.localToWorld(new THREE.Vector3(x,-.43,7.5));
        const mesh=part(scene,rocketShape,metal,position.x,position.y,position.z);
        mesh.quaternion.setFromUnitVectors(frameUp,forward);
        moving.push({kind:id,mesh,wake:addWake(),direction:forward,origin:position,age:0});
      }
    }else{
      const target=nearestEnemy(boat.position);
      if(!target){report('附近没有可锁定的敌舰');return false;}
      weapon('missile',.9);
      const position=boat.localToWorld(new THREE.Vector3(1.33,2.65,count%2?-.9:.18));
      const mesh=part(scene,rocketShape,hull,position.x,position.y,position.z);
      mesh.name='Vertical launch missile';
      const flame=part(mesh,flameOuter,amber,0,-.79,0,Math.PI);
      part(mesh,flameInner,hot,0,-.65,0,Math.PI);
      const bearing=Math.atan2(target.root.position.x-position.x,target.root.position.z-position.z);
      moving.push({kind:id,mesh,flame,smoke:createMissileSmoke(scene),target,age:0,bearing,pitch:Math.PI/2});
      fx.emit('flash',position,new THREE.Vector3(0,1.35,0),.20,.65);
    }
    count++;
    ready=id==='machinegun'?machineCadence:cooldowns[id];
    return true;
  }
  function remove(item){
    item.mesh.removeFromParent();
    if(item.wake){item.wake.removeFromParent();item.wake.geometry.dispose();}
  }
  function clear(){
    for(const item of moving){remove(item);item.smoke?.dispose();}
    for(const smoke of lingeringSmoke)smoke.dispose();
    moving.length=lingeringSmoke.length=0;ready=0;
  }
  function moveMissile(shot,dt,previous){
    const p=shot.mesh.position;
    if(!shot.target?.hull)shot.target=nearestEnemy(p);
    const target=shot.target?.root.position;
    const dx=target?target.x-p.x:0,dz=target?target.z-p.z:0;
    const distance=Math.hypot(dx,dz),climb=THREE.MathUtils.smoothstep(shot.age,.28,1.29);
    if(target&&distance>.01){
      const bearing=Math.atan2(dx,dz);
      const difference=Math.atan2(Math.sin(bearing-shot.bearing),Math.cos(bearing-shot.bearing));
      shot.bearing+=THREE.MathUtils.clamp(difference,-dt*3.7,dt*3.7);
    }
    // Animation tangent eases out of vertical flight and eases into the final approach.
    if(climb<1)shot.pitch=(1-climb)*Math.PI/2;
    else{
      const descent=THREE.MathUtils.smoothstep(shot.age,1.29,1.95)*(1-THREE.MathUtils.smoothstep(distance,30,51));
      const desired=target?Math.atan2(target.y+1.14-p.y,Math.max(distance,.1))*descent:0;
      shot.pitch=THREE.MathUtils.damp(shot.pitch,desired,6.2,dt);
    }
    const horizontal=Math.cos(shot.pitch);
    heading.set(Math.sin(shot.bearing)*horizontal,Math.sin(shot.pitch),Math.cos(shot.bearing)*horizontal);
    const cruise=target?THREE.MathUtils.lerp(18,53,THREE.MathUtils.smoothstep(distance,3,36)):53;
    const speed=THREE.MathUtils.lerp(18,cruise,climb);
    p.addScaledVector(heading,speed*dt);
    shot.mesh.quaternion.setFromUnitVectors(frameUp,heading);
    shot.flame.scale.y=1+.18*Math.sin(clock*71)+.07*Math.sin(clock*123);
    nozzle.copy(p).addScaledVector(heading,-.57);
    shot.smoke.update(clock,camera,nozzle);
    const contact=sweep(previous,p);
    if(contact)return contact;
    if(target&&Math.hypot(target.x-p.x,target.y+1.14-p.y,target.z-p.z)<1.50){
      return {target:shot.target,point:p.clone()};
    }
  }
  function update(dt,wave,trackAt){
    clock+=dt;
    ready=Math.max(0,ready-dt);
    if(trackAt&&(id==='machinegun'||id==='deckgun')){
      // 炮塔持续跟随瞄准点：360° 回转、不设限位，开火前就已对准目标方向。
      const rate=(id==='deckgun'?2.2:5.2)*dt;
      for(const {mount,pivot} of mounts){
        const origin=pivot.getWorldPosition(aimOrigin);
        const dx=trackAt.x-origin.x,dz=trackAt.z-origin.z,flat=Math.hypot(dx,dz);
        if(flat<1)continue;
        const wantYaw=Math.atan2(dx,dz)-boat.rotation.y;
        const turn=Math.atan2(Math.sin(wantYaw-mount.rotation.y),Math.cos(wantYaw-mount.rotation.y));
        mount.rotation.y+=THREE.MathUtils.clamp(turn,-rate,rate);
        const wantPitch=-Math.atan2(trackAt.y-origin.y,flat);
        pivot.rotation.x+=THREE.MathUtils.clamp(wantPitch-pivot.rotation.x,-rate,rate);
      }
    }
    for(let i=lingeringSmoke.length-1;i>=0;i--){
      if(lingeringSmoke[i].update(clock,camera))continue;
      lingeringSmoke[i].dispose();lingeringSmoke.splice(i,1);
    }
    for(let i=moving.length-1;i>=0;i--){
      const shot=moving[i],p=shot.mesh.position,previous=p.clone();
      shot.age+=dt;
      let contact;
      if(shot.kind==='torpedo'){
        const d=shot.direction,travel=shot.age*23;
        p.copy(shot.origin).addScaledVector(d,travel);
        p.y=wave(p.x,p.z)-.47;
        const attribute=shot.wake.geometry.attributes.position;
        const trailLength=Math.min(46,travel);
        for(let j=0;j<17;j++){
          const u=j/16,distance=trailLength*u;
          const x=p.x-d.x*distance,z=p.z-d.z*distance;
          const width=(.15+u*.40)*(1+Math.sin(shot.age*6+j*1.73)*.24);
          for(let side=0;side<2;side++){
            const xx=x+d.z*width*(side?1:-1),zz=z-d.x*width*(side?1:-1);
            attribute.setXYZ(j*2+side,xx,wave(xx,zz)+.075,zz);
          }
        }
        attribute.needsUpdate=true;
        contact=sweep(previous,p,'torpedo');
      }else contact=moveMissile(shot,dt,previous);
      if(contact)hit(contact,shot.kind,previous);
      if(contact||shot.age>(shot.kind==='torpedo'?8.5:9.5)){
        if(shot.smoke)lingeringSmoke.push(shot.smoke);
        remove(shot);moving.splice(i,1);
      }
    }
  }
  return {equip,clear,fire,update,get ready(){return id==='machinegun'?0:ready;},get count(){return count;}};
}
