import * as THREE from 'three';

const segments=8;

export function createShotTrails(scene,camera,gravity){
  const free=[];
  const material=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,
    toneMapped:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending});
  const sample=new THREE.Vector3(),view=new THREE.Vector3(),tangent=new THREE.Vector3(),side=new THREE.Vector3();
  const indexes=[];
  for(let i=0;i<segments;i++){const j=i*2;indexes.push(j,j+1,j+2,j+1,j+3,j+2);}

  function acquire(){
    if(free.length)return free.pop();
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array((segments+1)*6),3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color',new THREE.BufferAttribute(new Float32Array((segments+1)*8),4).setUsage(THREE.DynamicDrawUsage));
    const normals=new Float32Array((segments+1)*6);
    for(let i=1;i<normals.length;i+=3)normals[i]=1;
    geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
    geometry.setIndex(indexes);
    const mesh=new THREE.Mesh(geometry,material);
    mesh.frustumCulled=false;mesh.renderOrder=5;scene.add(mesh);
    return mesh;
  }
  function release(shell){
    if(!shell.trail)return;
    shell.trail.visible=false;free.push(shell.trail);shell.trail=null;
  }

  function draw(shell,dt,night){
    shell.age=(shell.age??0)+dt;
    const machine=shell.type.name==='机枪';
    const special=shell.type.special;
    const darkness=THREE.MathUtils.smoothstep(night,.33,.76);
    const opacity=special?(machine?.83:.62)+darkness*.15:darkness*.92;
    if(opacity<.025){release(shell);return;}
    const trail=shell.trail??=acquire();
    trail.visible=true;
    const positions=trail.geometry.attributes.position,colors=trail.geometry.attributes.color;
    const length=Math.min(shell.age,machine?.085:special?.17:.22);
    const width=(machine?.045:special?.065:.080)*(1+darkness*.38);
    const head=shell.mesh.position,velocity=shell.velocity;
    const fall=shell.gravity??gravity;
    for(let i=0;i<=segments;i++){
      const u=i/segments,t=u*length,span=width*(1-u*.94);
      sample.copy(head).addScaledVector(velocity,-t);sample.y-=.5*fall*t*t;
      view.subVectors(camera.position,sample);
      tangent.copy(velocity);tangent.y+=fall*t;
      side.crossVectors(view,tangent).normalize().multiplyScalar(span);
      positions.setXYZ(i*2,sample.x-side.x,sample.y-side.y,sample.z-side.z);
      positions.setXYZ(i*2+1,sample.x+side.x,sample.y+side.y,sample.z+side.z);
      const alpha=opacity*(1-u)**1.45;
      for(const v of [i*2,i*2+1])colors.setXYZW(v,1.30,.47+(1-u)*.35,.09+(1-u)*.28,alpha);
    }
    positions.needsUpdate=colors.needsUpdate=true;
  }
  release({trail:acquire()});
  return {draw,release};
}
