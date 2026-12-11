import * as THREE from 'three';

const capacity=82;
const across=[-1,-.56,0,.56,1];
const spacing=.80, lifetime=2.4;
const left=new THREE.Vector3(), along=new THREE.Vector3(), sight=new THREE.Vector3();
const previous=new THREE.Vector3(), current=new THREE.Vector3(), next=new THREE.Vector3();

export function createMissileSmoke(scene){
  const geometry=new THREE.BufferGeometry();
  const position=new THREE.BufferAttribute(new Float32Array(capacity*across.length*3),3).setUsage(THREE.DynamicDrawUsage);
  const color=new THREE.BufferAttribute(new Float32Array(capacity*across.length*4),4).setUsage(THREE.DynamicDrawUsage);
  const normals=new Float32Array(capacity*across.length*3),indices=[];
  for(let i=1;i<normals.length;i+=3)normals[i]=1;
  for(let row=1;row<capacity;row++){
    for(let col=1;col<across.length;col++){
      const a=(row-1)*across.length+col-1,b=a+across.length;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
  }
  geometry.setAttribute('position',position);
  geometry.setAttribute('color',color);
  geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  geometry.setIndex(indices);
  geometry.setDrawRange(0,0);
  const material=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,
    side:THREE.DoubleSide,fog:true});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='Continuous missile smoke';mesh.frustumCulled=false;mesh.renderOrder=5;scene.add(mesh);
  const samples=[];

  function add(nozzle,time){
    if(!samples.length)samples.push({point:nozzle.clone(),time});
    let last=samples.at(-1),distance=last.point.distanceTo(nozzle);
    while(distance>=spacing){
      const portion=spacing/distance;
      last={point:last.point.clone().lerp(nozzle,portion),time:THREE.MathUtils.lerp(last.time,time,portion)};
      samples.push(last);distance-=spacing;
    }
  }
  function shifted(out,sample,time){
    const age=time-sample.time;
    out.copy(sample.point);
    out.x+=age*.43+Math.sin(sample.time*4.8)*age*.10;
    out.y+=age*.25;
    out.z-=age*.20;
  }
  function update(time,camera,nozzle=null){
    if(nozzle)add(nozzle,time);
    while(samples.length&&(time-samples[0].time>lifetime||samples.length>capacity-1))samples.shift();
    if(!samples.length){geometry.setDrawRange(0,0);return false;}
    const count=samples.length+(nozzle?1:0);
    const head=nozzle?{point:nozzle,time}:null;
    const at=i=>i<samples.length?samples[i]:head;
    for(let i=0;i<count;i++){
      const sample=at(i),age=time-sample.time;
      shifted(current,sample,time);
      shifted(previous,at(Math.max(0,i-1)),time);
      shifted(next,at(Math.min(count-1,i+1)),time);
      along.subVectors(next,previous);sight.subVectors(camera.position,current);
      left.crossVectors(sight,along).normalize();
      const eddy=1+.10*Math.sin(sample.time*21+age*2.6)+.08*Math.sin(sample.time*13-age*2);
      const width=(.12+Math.sqrt(age)*.66)*eddy;
      const opacity=.88*(1-age/lifetime)**1.27*(.91+.09*Math.sin(sample.time*16+age));
      const gray=.018+.068*age/lifetime;
      for(let j=0;j<across.length;j++){
        const offset=width*across[j],v=i*across.length+j;
        position.setXYZ(v,current.x+left.x*offset,current.y+left.y*offset,current.z+left.z*offset);
        color.setXYZW(v,gray,gray*.92,gray*.86,opacity*(1-Math.abs(across[j])**1.7));
      }
    }
    position.needsUpdate=color.needsUpdate=true;
    geometry.setDrawRange(0,(count-1)*(across.length-1)*6);
    return true;
  }
  function dispose(){
    mesh.removeFromParent();
    geometry.dispose();material.dispose();
  }
  return {update,dispose};
}
