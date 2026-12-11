import * as THREE from 'three';
import {
  Fn, attribute, cameraProjectionMatrix, cameraViewMatrix, exp, mix, modelViewMatrix,
  modelWorldMatrix, normalize, positionGeometry, smoothstep, uniform, uv, varying, vec3, vec4
} from 'three/tsl';

// Anisotropic surface Gaussians sampled offline from a licensed photogrammetry mesh.
function makeGaussians(data,sky,cliff){
  const source=new Float32Array(data);
  const count=source[0],sigma=source[1];
  if(!Number.isInteger(count)||count<1||count>100000||source.length!==2+count*9||!(sigma>0)){
    throw Error('Invalid reef Gaussian data');
  }
  const geometry=new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2,2));
  geometry.instanceCount=count;
  const instanceNames=['splatCenter','splatNormal','splatColor'];
  for(const name of instanceNames){
    geometry.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(count*3),3).setUsage(THREE.DynamicDrawUsage));
  }

  const center=attribute('splatCenter','vec3'),normal=attribute('splatNormal','vec3');
  const tint=attribute('splatColor','vec3');
  const visibility=uniform(0), footprint=uniform(1);
  const material=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,fog:false,alphaTest:.018});
  material.vertexNode=Fn(()=>{
    const eyeCenter=modelViewMatrix.mul(vec4(center,1));
    const clip=cameraProjectionMatrix.mul(eyeCenter).toVar();
    const clipW=clip.w.max(.04);
    const imageCenter=clip.xy.div(clipW);
    // Project all three 3D covariance axes with the perspective Jacobian.
    const reference=mix(vec3(0,1,0),vec3(1,0,0),smoothstep(.85,.98,normal.y.abs()));
    const tangent=normalize(normal.cross(reference));
    const bitangent=normal.cross(tangent);
    const axis=(direction,scale)=>{
      const vector=cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(direction.mul(scale*sigma),0)));
      return vector.xy.sub(imageCenter.mul(vector.w)).div(clipW);
    };
    const a=axis(tangent,1),b=axis(bitangent,1.11),c=axis(normal,.24);
    const xx=a.x.pow(2).add(b.x.pow(2)).add(c.x.pow(2)).add(2e-7);
    const yy=a.y.pow(2).add(b.y.pow(2)).add(c.y.pow(2)).add(2e-7);
    const xy=a.x.mul(a.y).add(b.x.mul(b.y)).add(c.x.mul(c.y));
    // The Cholesky factor maps the unit Gaussian to the resulting screen ellipse.
    const lx=xx.sqrt().toVar(), ly=xy.div(lx).toVar();
    const kernel=positionGeometry.xy.mul(footprint.mul(2.95));
    const delta=vec3(lx.mul(kernel.x),ly.mul(kernel.x).add(yy.sub(ly.pow(2)).max(2e-7).sqrt().mul(kernel.y)),0);
    return clip.add(vec4(delta.mul(clip.w),0));
  })();
  const worldNormal=normalize(modelWorldMatrix.mul(vec4(normal,0)).xyz);
  const eyeNormal=normalize(cameraViewMatrix.mul(vec4(worldNormal,0)).xyz);
  const eyePoint=modelViewMatrix.mul(vec4(center,1)).xyz;
  const front=smoothstep(-.23,.10,eyeNormal.dot(normalize(eyePoint.negate())));
  const sunlit=worldNormal.dot(sky.sun).max(0).mul(sky.solarClear);
  const skylight=mix(.92,.13,sky.night).mul(mix(1,.70,smoothstep(.2,1.9,sky.weather)));
  const stone=mix(tint,vec3(tint.dot(vec3(.22,.69,.09))),.76).mul(vec3(.88,.97,1.03));
  const y=modelWorldMatrix.mul(vec4(center,1)).y;
  const dampRock=mix(.58,1,smoothstep(.04,1.15,y));
  const tone=cliff?vec3(.48,.60,.70):vec3(.91,.94,.98);
  material.colorNode=varying(stone.mul(skylight.add(sunlit.mul(.39)).add(sky.flash.mul(.78))).mul(dampRock)
    .mul(tone).mul(mix(vec3(1),vec3(.80,.91,1.10),sky.night)));
  const q=uv().mul(2).sub(1).mul(2.95);
  const joins=cliff?mix(.27,1,smoothstep(.38,1.10,center.x.abs()).oneMinus().mul(smoothstep(1.30,2.25,center.y).oneMinus())):1;
  material.opacityNode=exp(q.dot(q).mul(-.5)).mul(varying(front.mul(joins))).mul(visibility).mul(.93);

  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='摄影测量礁石 · Gaussian splats';mesh.renderOrder=1.6;mesh.visible=false;
  mesh.frustumCulled=false;
  const full=Array.from({length:count},(_,i)=>i);
  const reduced=full.filter(i=>i%2===0);
  const depths=new Float32Array(count);
  const previous=new THREE.Vector3(),direction=new THREE.Vector3();
  let lastBudget=0;
  function sort(camera,fullDetail){
    const order=fullDetail?full:reduced, budget=order.length;
    camera.getWorldDirection(direction);
    direction.applyAxisAngle(THREE.Object3D.DEFAULT_UP,-mesh.rotation.y);
    if(lastBudget===budget&&previous.lengthSq()&&previous.dot(direction)>.9983)return budget;
    lastBudget=budget;previous.copy(direction);geometry.instanceCount=budget;
    footprint.value=fullDetail?1:1.34;
    for(const i of order){
      const k=2+i*9;
      depths[i]=source[k]*direction.x+source[k+1]*direction.y+source[k+2]*direction.z;
    }
    order.sort((a,b)=>depths[b]-depths[a]);
    for(let channel=0;channel<3;channel++){
      const attribute=geometry.getAttribute(instanceNames[channel]);
      for(let i=0;i<budget;i++){
        const k=2+order[i]*9+channel*3;
        attribute.array[i*3]=source[k];attribute.array[i*3+1]=source[k+1];attribute.array[i*3+2]=source[k+2];
      }
      attribute.needsUpdate=true;
    }
    return budget;
  }
  return {mesh,visibility,sort};
}

export function createReefSplats(scene,sky,sites){
  const assets=new Map();
  let visibleReef;
  return function updateReefSplats(camera){
    let nearest, distance=Infinity;
    for(const site of sites){
      const range=Math.hypot(camera.position.x-site.x,camera.position.y-site.y,camera.position.z-site.z);
      if(range<distance){nearest=site;distance=range;}
    }
    if(distance<61&&!assets.has(nearest)){
      const slot={reef:null};assets.set(nearest,slot);
      fetch(new URL('./assets/'+nearest.asset,import.meta.url)).then(response=>{
        if(!response.ok)throw Error('Coastal scan unavailable: '+response.status);
        return response.arrayBuffer();
      }).then(data=>{
        const reef=makeGaussians(data,sky,nearest.asset==='cliff-splats.bin'),mesh=reef.mesh;
        mesh.position.set(nearest.x,nearest.y,nearest.z);
        mesh.rotation.y=nearest.turn;mesh.scale.setScalar(nearest.scale);
        scene.add(mesh);slot.reef=reef;
      }).catch(error=>console.warn(error));
    }
    const reef=distance<52?assets.get(nearest)?.reef:null;
    if(visibleReef&&visibleReef!==reef)visibleReef.mesh.visible=false;
    visibleReef=reef;
    if(!reef)return 0;
    reef.mesh.visible=true;
    reef.visibility.value=1-THREE.MathUtils.smoothstep(distance,38,52);
    return reef.sort(camera,distance<35&&sky.weather.value<1.54);
  };
}
