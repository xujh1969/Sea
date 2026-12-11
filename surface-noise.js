import * as THREE from 'three';
import { texture3D, vec3 } from 'three/tsl';

// Periodic gradient noise sampled by the texture unit. All materials share one volume;
// the ocean warps each frequency band in world space to avoid aligned repetitions.
const cells=32, samples=3, size=cells*samples;
const gradients=new Int8Array(cells**3*3);
let seed=17027;
for(let i=0;i<gradients.length;i+=3){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const axis=(seed>>>16)%3;
  gradients[i+(axis+1)%3]=(seed&1024)?1:-1;
  gradients[i+(axis+2)%3]=(seed&2048)?1:-1;
}
const mask=cells-1;
function dot(x,y,z,dx,dy,dz){
  const i=(((z&mask)*cells+(y&mask))*cells+(x&mask))*3;
  return gradients[i]*dx+gradients[i+1]*dy+gradients[i+2]*dz;
}
const fade=t=>t*t*t*(t*(t*6-15)+10);
const lerp=(a,b,t)=>a+(b-a)*t;
const voxels=new Uint8Array(size**3);
for(let z=0;z<size;z++)for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const ix=Math.floor(x/samples),iy=Math.floor(y/samples),iz=Math.floor(z/samples);
  const u=(x%samples)/samples,v=(y%samples)/samples,w=(z%samples)/samples;
  const a=fade(u),b=fade(v),c=fade(w);
  const lower=lerp(lerp(dot(ix,iy,iz,u,v,w),dot(ix+1,iy,iz,u-1,v,w),a),
    lerp(dot(ix,iy+1,iz,u,v-1,w),dot(ix+1,iy+1,iz,u-1,v-1,w),a),b);
  const upper=lerp(lerp(dot(ix,iy,iz+1,u,v,w-1),dot(ix+1,iy,iz+1,u-1,v,w-1),a),
    lerp(dot(ix,iy+1,iz+1,u,v-1,w-1),dot(ix+1,iy+1,iz+1,u-1,v-1,w-1),a),b);
  voxels[(z*size+y)*size+x]=Math.round(Math.min(255,Math.max(0,127.5+lerp(lower,upper,c)*144)));
}
const volume=new THREE.Data3DTexture(voxels,size,size,size);
volume.format=THREE.RedFormat;
volume.wrapS=volume.wrapT=volume.wrapR=THREE.RepeatWrapping;
volume.minFilter=volume.magFilter=THREE.LinearFilter;
volume.needsUpdate=true;
export const surfaceNoise=p=>texture3D(volume,p.mul(1/cells).add(.5/size)).r.mul(2).sub(1);
export const surfaceNoise3=p=>vec3(surfaceNoise(p),surfaceNoise(p.yzx.add(9.37)),surfaceNoise(p.zxy.add(17.41)));
