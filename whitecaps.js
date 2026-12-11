import * as THREE from 'three';
import { attribute, color, float, mix, normalWorldGeometry, positionWorld, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import { coast, waves } from './ocean.js';
import { surfaceNoise } from './surface-noise.js';

const [,kx,kz,omega]=waves[0];
const k=Math.hypot(kx,kz), nx=kx/k,nz=kz/k;
const tx=-nz,tz=nx, span=16;
const waveOrder=[0,-1,1,-2,2,-3,3];
const segmentOrder=[0,-1,1,-2,2,-3,3,-4,4,-5,5,-6,6];
const {clamp,lerp,smoothstep:ease}=THREE.MathUtils;
const profile=[
  [-1.5,.01,0],[-.76,.04,.02],[-.28,.16,.13],
  [.03,.48,.62],[.53,.47,1],[1.04,.13,.94],
  [1.43,-.44,.81],[1.82,-.71,.47],[2.50,-.94,0]
];

// The main swell predicts where to look. The summed wave field supplies the actual crest.
function summit(along,seed,wave){
  const x=tx*along,z=tz*along;
  const at=s=>wave(x+nx*s,z+nz*s);
  let station=seed,best=-Infinity;
  for(let i=-3;i<=3;i++){
    const s=seed+i*2.6,height=at(s);
    if(height>best){station=s;best=height;}
  }
  let lo=station-2.6,hi=station+2.6;
  for(let i=0;i<8;i++){
    const left=lerp(lo,hi,1/3),right=lerp(lo,hi,2/3);
    if(at(left)>at(right))hi=right;
    else lo=left;
  }
  station=(lo+hi)*.5;
  let peak=at(station);
  // Nearby short waves can split a summit. Keep the highest resolved point around the folded lip.
  for(let i=0;i<6;i++){
    const step=.42,left=at(station-step),right=at(station+step);
    if(Math.max(left,right)<=peak)break;
    station+=right>left?step:-step;
    peak=Math.max(left,right);
  }
  return {station,peak,curvature:(2*peak-at(station-1.5)-at(station+1.5))/2.25};
}

export function createWhitecaps(scene){
  const limit=22,columns=14,rows=16,stride=columns+1,vertices=stride*(rows+1);
  const xyz=new Float32Array(limit*vertices*3), blend=new Float32Array(limit*vertices*2);
  const coords=[],indices=[];
  for(let m=0;m<limit;m++)for(let j=0;j<=rows;j++)for(let i=0;i<=columns;i++){
    coords.push(i/columns,j/rows);
    const a=m*vertices+j*stride+i;
    if(i&&j)indices.push(a,a-1,a-stride-1,a,a-stride-1,a-stride);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(xyz,3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('crestBlend',new THREE.BufferAttribute(blend,2).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2));
  geometry.setIndex(indices);geometry.computeVertexNormals();geometry.setDrawRange(0,0);
  const time=uniform(0),layer=attribute('crestBlend','vec2'),uvs=uv();
  const p=positionWorld;
  const folds=surfaceNoise(p.mul(vec3(1.52,2.12,1.57)).add(vec3(time.mul(-.35),0,time.mul(-.58))));
  const bubbles=surfaceNoise(p.mul(vec3(6.2,5.35,5.6)).add(folds.mul(1.31)).sub(vec3(0,time.mul(.85),0)));
  const holes=smoothstep(-.52,.43,folds.add(bubbles.mul(.58)));
  const foam=layer.y.mul(mix(.35,1,holes));
  const normal=normalWorldGeometry.y.abs();
  const glass=mix(color('#123947'),color('#4a9696'),normal.mul(.64).add(holes.mul(.26)));
  const churn=mix(color('#82aab4'),color('#f0f1e8'),holes.mul(.62).add(normal.mul(.26)));
  const material=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide});
  material.colorNode=mix(glass,churn,foam);
  material.opacityNode=layer.x.mul(mix(.46,.92,foam))
    .mul(mix(.72,1,holes)).mul(smoothstep(0,.07,uvs.y)).mul(float(1).sub(smoothstep(.91,1,uvs.y)));
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;mesh.renderOrder=1.45;mesh.visible=false;scene.add(mesh);

  const flecks=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),
    new THREE.MeshBasicMaterial({color:'#b6d5d9',transparent:true,opacity:.57,depthWrite:false}),240);
  flecks.renderOrder=1.46;flecks.frustumCulled=false;flecks.count=0;scene.add(flecks);
  const pose=new THREE.Object3D();
  const baseLevels=new Float32Array(profile.length);
  const tracks=new Map();
  function reset(){tracks.clear();geometry.setDrawRange(0,0);flecks.count=0;}
  function draw(t,dt,storm,camera,wave){
    mesh.visible=storm>.22;
    flecks.count=0;
    if(!mesh.visible)return;
    time.value=t;
    let drawn=0;
    const alongEye=camera.x*tx+camera.z*tz, acrossEye=camera.x*nx+camera.z*nz;
    const site=Math.round(alongEye/span), crest=Math.round((k*acrossEye-omega*t-Math.PI/2)/(2*Math.PI));
    for(const [key,track] of tracks)if(t-track.last>2.8)tracks.delete(key);
    for(const waveOffset of waveOrder)for(const segmentOffset of segmentOrder){
      if(drawn>=limit)break;
      const c=crest+waveOffset,a=site+segmentOffset;
      const seed=(omega*t+Math.PI/2+c*2*Math.PI)/k;
      const along=a*span+Math.sin(a*4.67+c*1.65)*1.15;
      const distance=Math.hypot(along-alongEye,seed-acrossEye);
      if(distance>88)continue;
      const summitPoint=summit(along,seed,wave);
      if(coast(tx*along+nx*summitPoint.station,tz*along+nz*summitPoint.station)<1.17)continue;
      const key=c+':'+a;
      let track=tracks.get(key);
      if(!track){track={offset:summitPoint.station-seed,foam:0,last:t};tracks.set(key,track);}
      track.last=t;
      // Keep the same packet registered to the advancing swell. Wind changes intensity along that packet,
      // while hysteresis lets white water live through brief weakening of the underlying peak.
      const exposure=.79+.21*Math.sin(a*1.63+c*2.39);
      const active=ease(storm,.23,.86)*ease(summitPoint.peak,.48,1.16)*ease(summitPoint.curvature,.04,.18)*exposure;
      track.offset=THREE.MathUtils.damp(track.offset,summitPoint.station-seed,10,dt);
      track.foam=THREE.MathUtils.damp(track.foam,active,active>track.foam?3.9:1.25,dt);
      const strength=track.foam*(1-ease(distance,53,88));
      if(strength<.018)continue;
      const station=seed+track.offset,peak=wave(tx*along+nx*station,tz*along+nz*station);
      // Overlap neighbouring segments with tapered ends so white water travels along the crest as it breaks.
      const width=10.15+1.10*Math.sin(a*7.4+c*3.19);
      for(let i=0;i<=columns;i++){
        const s=i/columns*2-1, u=along+s*width;
        const local=i===columns/2?{station,peak}:summit(u,station,wave);
        const shift=clamp(local.station-station,-3.9,3.9);
        const crestStation=station+shift;
        const crestY=local.station===crestStation?local.peak:wave(tx*u+nx*crestStation,tz*u+nz*crestStation);
        const end=(1-ease(Math.abs(s),.48,1))*(.30+.70*ease(crestY,.28,1.03))
          *(1-ease(Math.abs(local.station-station),4.2,7.6));
        const lift=(.19+strength*1.15)*(.84+.18*Math.sin(u*1.1-t*3.4)+.1*Math.sin(u*2.7+t*1.4));
        const reach=.80+strength*.71+.08*Math.sin(u*2.3);
        for(let part=0;part<profile.length;part++){
          const stationAt=crestStation+profile[part][0]*reach;
          baseLevels[part]=wave(tx*u+nx*stationAt,tz*u+nz*stationAt);
        }
        for(let j=0;j<=rows;j++){
          const f=j/rows*8, part=Math.min(7,Math.floor(f)), w=f-part;
          const left=profile[part],right=profile[part+1];
          const offset=lerp(left[0],right[0],w)*reach;
          const x=tx*u+nx*(crestStation+offset),z=tz*u+nz*(crestStation+offset);
          const base=lerp(baseLevels[part],baseLevels[part+1],w);
          const level=crestY+lerp(left[1],right[1],w)*lift;
          const attach=ease(j/rows,.03,.27)*(1-ease(j/rows,.68,1))*ease(end,.03,.68);
          const y=lerp(base+.022,Math.max(base-.08,level),attach);
          const index=drawn*vertices+j*stride+i;
          xyz[index*3]=x;xyz[index*3+1]=y;xyz[index*3+2]=z;
          blend[index*2]=end*Math.sqrt(strength);
          blend[index*2+1]=lerp(left[2],right[2],w)*(.71+.29*strength);
        }
        if(end*strength>.21&&distance<39&&flecks.count<flecks.instanceMatrix.count){
          const life=(t*(1.3+.13*(i%4))+i*.373+a*.737+c*.51)%1;
          const age=life<0?life+1:life;
          const travel=reach*(.24+age*1.08);
          const x=tx*(u+age*.29)+nx*(crestStation+travel),z=tz*(u+age*.29)+nz*(crestStation+travel);
          pose.position.set(x,crestY+lift*.37+age*(.96-age*1.26)*strength,z);
          const size=(.027+.034*(.5+.5*Math.sin(i*6.9+a)))*Math.sin(age*Math.PI)*strength;
          pose.scale.set(size,size*.78,size);pose.updateMatrix();
          flecks.setMatrixAt(flecks.count++,pose.matrix);
        }
      }
      drawn++;
    }
    geometry.setDrawRange(0,drawn*rows*columns*6);
    geometry.attributes.position.needsUpdate=true;geometry.attributes.crestBlend.needsUpdate=true;
    geometry.computeVertexNormals();flecks.instanceMatrix.needsUpdate=true;
  }
  return {draw,reset};
}
