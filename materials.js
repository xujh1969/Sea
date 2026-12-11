import * as THREE from 'three';
import { float, normalize, normalWorldGeometry, positionWorld, texture, transformNormalToView, vec2, vec3 } from 'three/tsl';

export async function loadSurface(name){
  const loader=new THREE.TextureLoader();
  const maps=await Promise.all(['albedo','normal','roughness'].map(channel=>loader.loadAsync(new URL('./assets/'+name+'-'+channel+'.jpg',import.meta.url).href)));
  for(const map of maps){
    map.wrapS=map.wrapT=THREE.RepeatWrapping;
    map.anisotropy=8;
  }
  maps[0].colorSpace=THREE.SRGBColorSpace;
  return {albedo:maps[0],normal:maps[1],rough:maps[2]};
}

export function projectedSurface(surface,scale,offset,normalStrength,mipBias=float(0)){
  const p=positionWorld.mul(scale).add(offset);
  const n=normalWorldGeometry;
  const weights=n.abs().pow(4);
  const w=weights.div(weights.x.add(weights.y).add(weights.z).max(.0001));
  const uvX=p.zy,uvY=p.xz,uvZ=p.xy;
  const sample=(map,uv)=>texture(map,uv).bias(mipBias);
  const read=map=>sample(map,uvX).mul(w.x).add(sample(map,uvY).mul(w.y)).add(sample(map,uvZ).mul(w.z));
  const detailX=sample(surface.normal,uvX).rg.mul(2).sub(1);
  const detailY=sample(surface.normal,uvY).rg.mul(2).sub(1);
  const detailZ=sample(surface.normal,uvZ).rg.mul(2).sub(1);
  const tangent=vec3(0,detailX.y,detailX.x).mul(w.x)
    .add(vec3(detailY.x,0,detailY.y).mul(w.y))
    .add(vec3(detailZ.x,detailZ.y,0).mul(w.z));
  const perturbation=tangent.sub(n.mul(tangent.dot(n)));
  return {
    albedo:read(surface.albedo).rgb,
    roughness:read(surface.rough).r,
    normal:transformNormalToView(normalize(n.add(perturbation.mul(normalStrength))))
  };
}