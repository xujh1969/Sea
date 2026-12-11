import * as THREE from 'three';
import { islandZ,islandWidth,islandDepth,coastShape } from './ocean.js';

export const depthBounds={left:-112,right:112,far:-100,near:22};

export function terrainElevationTexture(positions,rim,bands){
  const {left,right,far,near}=depthBounds;
  const width=384,height=224;
  const data=new Uint16Array(width*height);
  const pointY=(row,column)=>positions[(row*(rim+1)+column)*3+1];
  for(let iz=0;iz<height;iz++){
    const z=far+(iz+.5)/height*(near-far);
    const qz=(z-islandZ)/islandDepth;
    for(let ix=0;ix<width;ix++){
      const x=left+(ix+.5)/width*(right-left),qx=x/islandWidth;
      const angle=(Math.atan2(qz,qx)+2*Math.PI)%(2*Math.PI);
      const radial=Math.hypot(qx,qz)/coastShape(angle);
      const j=(radial-.001)/1.19*bands;
      let y=-8.5;
      if(j>=0&&j<bands){
        const i=angle/(2*Math.PI)*rim;
        const a=Math.floor(i),r=Math.floor(j),u=i-a,v=j-r;
        const base=pointY(r,a),other=pointY(r+1,a+1);
        // Same diagonal as the polar terrain mesh.
        y=u>v?base*(1-u)+pointY(r,a+1)*(u-v)+other*v:base*(1-v)+pointY(r+1,a)*(v-u)+other*u;
      }else if(j<0)y=pointY(0,0);
      data[iz*width+ix]=THREE.DataUtils.toHalfFloat(y);
    }
  }
  const map=new THREE.DataTexture(data,width,height,THREE.RedFormat,THREE.HalfFloatType);
  map.magFilter=map.minFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return {map,bounds:depthBounds};
}

// For each azimuth, store the highest terrain slope between the lantern and that distance.
export function beamOcclusionTexture(x,y,z,range,elevationAt){
  const directions=256, steps=144, slopes=new Uint16Array(directions*steps);
  for(let i=0;i<directions;i++){
    const a=(i+.5)/directions*Math.PI*2,dx=Math.cos(a),dz=Math.sin(a);
    let horizon=-2;
    for(let j=0;j<steps;j++){
      const distance=(j+.5)/steps*range;
      if(distance>.85)horizon=Math.max(horizon,(elevationAt(x+dx*distance,z+dz*distance)+.32-y)/distance);
      slopes[j*directions+i]=THREE.DataUtils.toHalfFloat(horizon);
    }
  }
  const texture=new THREE.DataTexture(slopes,directions,steps,THREE.RedFormat,THREE.HalfFloatType);
  texture.wrapS=THREE.RepeatWrapping;
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}
