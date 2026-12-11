import * as THREE from 'three';
import { attribute, color, float, mix, normalize, normalWorldGeometry, positionLocal, positionWorld, smoothstep, vec3 } from 'three/tsl';
import { instanceGroup } from './environment.js?v=9-release';
import { projectedSurface } from './materials.js';
import { surfaceNoise } from './surface-noise.js';

// Width and depth are local radii. Profiles share the same coast for maps, collision and all LODs.
export const outerIslands=[
  {x:-53,z:-212,width:25,depth:11,turn:.42,seed:.72,style:0,name:'双峰屿'},
  {x:129,z:-163,width:24,depth:20,turn:-.56,seed:1.89,style:1,name:'尖脊岛'},
  {x:188,z:-43,width:17,depth:9,turn:.64,seed:2.74,style:2,name:'礁帽屿'},
  {x:-153,z:102,width:34,depth:13,turn:-.34,seed:3.55,style:3,name:'长湾岛'}
];

function shore(island,a){
  const {seed,style}=island;
  return 1+.11*Math.sin(a*3+seed)+.053*Math.sin(a*7-seed)+.026*Math.sin(a*17+seed*2.7)
    -(style===3?.30:.09)*Math.max(0,Math.cos(a-seed))**8;
}
export function islandOutline(island,a,r=1){
  const radius=shore(island,a)*r;
  const u=Math.cos(a)*island.width*radius,v=Math.sin(a)*island.depth*radius;
  const c=Math.cos(island.turn),s=Math.sin(island.turn);
  return [island.x+u*c-v*s,island.z+u*s+v*c];
}

// Summits are kept low so the islands read as rocky islets rather than cones on a 25-45 m footprint.
const peakProfiles=[
  [[8.4,-.40,.04,.42,.59],[11,.40,-.09,.36,.48]],
  [[15.5,-.12,-.10,.47,.55],[6.4,.51,.22,.37,.36]],
  [[4.6,.04,.02,.81,.68],[1.3,-.42,-.28,.31,.48]],
  [[6.6,-.35,.18,.56,.55],[5,.47,-.35,.60,.51]]
];
function islandHeight(island,a,r){
  const q=r*shore(island,a),u=q*Math.cos(a),v=q*Math.sin(a);
  let form=0;
  for(const [height,x,z,width,depth] of peakProfiles[island.style]){
    form+=height*Math.exp(-(((u-x)/width)**2+((v-z)/depth)**2));
  }
  const inner=1-THREE.MathUtils.smoothstep(r,.55,1);
  const needles=Math.sin(u*20+Math.sin(v*9)+island.seed)*Math.sin(v*15-u*5);
  const joint=Math.sin(a*24+Math.sin(v*9)*.51+island.seed);
  const ledge=THREE.MathUtils.smoothstep(r,.75,.91)*(1-THREE.MathUtils.smoothstep(r,1,1.10));
  const shelf=ledge*(.64+.64*Math.sin(a*8+island.seed))*(.57+.61*joint);
  const ribs=inner*THREE.MathUtils.smoothstep(r,.22,.83)*(joint*.54+needles*.70);
  return (form+needles*.72)*inner+ribs+shelf+(1-r)*5.4;
}

export function outerElevationAt(x,z){
  for(const island of outerIslands){
    const dx=x-island.x,dz=z-island.z;
    if(Math.abs(dx)>46||Math.abs(dz)>46)continue;
    const c=Math.cos(island.turn),s=Math.sin(island.turn);
    const u=(dx*c+dz*s)/island.width,v=(-dx*s+dz*c)/island.depth;
    const a=Math.atan2(v,u),r=Math.hypot(u,v)/shore(island,a);
    if(r<1.15)return islandHeight(island,a,r);
  }
  return -8.5;
}

export function contactsOuterIsland(x,z){
  return outerElevationAt(x,z)>-.36;
}

export function createOuterDepth(){
  const size=128,data=new Uint16Array(size*size);
  const map=new THREE.DataTexture(data,size,size,THREE.RedFormat,THREE.HalfFloatType);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  const bounds=new THREE.Vector4(0,0,1,0);
  let active;
  function update(camera){
    let nearest,range=87;
    for(const island of outerIslands){
      const distance=Math.hypot(camera.x-island.x,camera.z-island.z);
      if(distance<range){range=distance;nearest=island;}
    }
    if(nearest===active)return;
    active=nearest;
    if(!active){bounds.w=0;return;}
    const extent=Math.max(active.width,active.depth)*1.46;
    bounds.set(active.x-extent,active.z-extent,extent*2,1);
    for(let iz=0;iz<size;iz++)for(let ix=0;ix<size;ix++){
      const x=bounds.x+(ix+.5)*bounds.z/size,z=bounds.y+(iz+.5)*bounds.z/size;
      data[iz*size+ix]=THREE.DataUtils.toHalfFloat(outerElevationAt(x,z));
    }
    map.needsUpdate=true;
  }
  return {map,bounds,update};
}

export function islandLanternSite(island){
  let highest={x:island.x,y:0,z:island.z};
  for(let j=0;j<=7;j++)for(let i=0;i<32;i++){
    const a=i/32*Math.PI*2,r=j*.075;
    // Seat the base on the highest locally steady part of the summit.
    const y=islandHeight(island,a,r);
    if(y>highest.y){
      const [x,z]=islandOutline(island,a,r);
      highest={x,y,z};
    }
  }
  return highest;
}

const tiers=[[64,14],[96,22],[128,30]];

function seeded(seed){
  return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
}
function rockGeometry(seed){
  const geometry=new THREE.SphereGeometry(1,18,12);
  const p=geometry.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const bump=Math.sin(x*3.1+seed)*Math.cos(y*2.7+seed*1.7)*.2+Math.sin(z*4.3+seed*.6)*.13+Math.sin((x+z)*7.1+seed*2.3)*.06;
    const s=1+bump;
    p.setXYZ(i,x*s,y*s*.68,z*s);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function createOuterIslands(scene,rockMaps,sky){
  // Distant islands keep the photographed rock grain instead of flat vertex colour.
  const material=new THREE.MeshStandardNodeMaterial({roughness:.93});
  const farRock=projectedSurface(rockMaps,.32,vec3(.16,.12,.29),.5);
  // The photographed grain is finer than a pixel beyond ~40 m, so a coarse second projection carries the
  // strata and fracture pattern that keeps the rock from reading as smooth plastic at sailing distance.
  const farMacro=projectedSurface(rockMaps,.058,vec3(.41,.63,.17),.8);
  const macroLuma=farMacro.albedo.dot(vec3(.24,.65,.11)).mul(1.5).add(.62).clamp(.74,1.26);
  material.colorNode=attribute('color','vec3').mul(farRock.albedo.dot(vec3(.24,.65,.11)).mul(2.2).add(.55).clamp(.6,1.4)).mul(macroLuma);
  const stone=new THREE.Color('#74827c'), shale=new THREE.Color('#495b50');
  const leaves=new THREE.Color('#49603c'), leafShade=new THREE.Color('#293e30');
  const beach=new THREE.Color('#b7aa88'), tint=new THREE.Color(), mineral=new THREE.Color(), canopy=new THREE.Color();
  let nearMaterial;
  function detailMaterial(){
    if(nearMaterial)return nearMaterial;
    nearMaterial=new THREE.MeshStandardNodeMaterial({roughness:.88});
    const p=positionLocal;
    const patches=surfaceNoise(p.mul(vec3(.38,.24,.41)));
    const photo=projectedSurface(rockMaps,.32,vec3(.16,.12,.29),.63);
    const macro=projectedSurface(rockMaps,.058,vec3(.41,.63,.17),.8);
    const nearMacroLuma=macro.albedo.dot(vec3(.24,.65,.11)).mul(1.5).add(.62).clamp(.74,1.26);
    const sunBleached=mix(color('#66726b'),color('#a3a69a'),smoothstep(-.45,.41,patches));
    const bare=photo.albedo.dot(vec3(.24,.65,.11)).mul(2.3).add(.74).clamp(.7,1.31);
    const gentle=smoothstep(.28,.69,normalWorldGeometry.y.add(patches.mul(.19)));
    const cover=gentle.mul(smoothstep(1.8,7.2,p.y));
    const scrub=mix(color('#34482f'),color('#667752'),smoothstep(-.47,.43,patches))
      .mul(mix(1,bare,.63));
    const wetFilm=float(1).sub(smoothstep(.12,1.5,p.y.add(patches.mul(.38))));
    // Sedimentary banding: thin beds stretched along the bedding plane, warped so they never read as stripes.
    const strata=surfaceNoise(vec3(p.x.mul(.09),p.y.mul(.85),p.z.mul(.09)).add(vec3(0,patches.mul(2.2),0)));
    const bed=mix(float(.76),float(1.19),smoothstep(-.22,.22,strata));
    nearMaterial.colorNode=mix(sunBleached.mul(bare).mul(bed),scrub,cover).mul(float(1).sub(wetFilm.mul(.29))).mul(nearMacroLuma);
    nearMaterial.normalNode=normalize(photo.normal.add(macro.normal).mul(.5));
    nearMaterial.roughnessNode=mix(photo.roughness.mul(.40).add(.56),.89,cover).sub(wetFilm.mul(.25));
    return nearMaterial;
  }
  function meshAt(island,level){
    const [segments,bands]=tiers[level];
    const p=[],colors=[],indices=[];
    for(let j=0;j<=bands;j++)for(let i=0;i<=segments;i++){
      const a=i/segments*Math.PI*2,r=.001+j/bands*1.15;
      const [x,z]=islandOutline(island,a,r),y=islandHeight(island,a,r);
      const detail=.50+.24*Math.cos(a*5+y*.42+island.seed)+.16*Math.sin(x*.42+z*.57);
      const cliff=(island.style===1?.74:.32)*(.5+.5*Math.sin(a*2+island.seed));
      const greenery=THREE.MathUtils.smoothstep(y,1.4,6.1)*(1-cliff*THREE.MathUtils.smoothstep(r,.38,.84));
      mineral.copy(shale).lerp(stone,detail);
      canopy.copy(leafShade).lerp(leaves,detail);
      tint.copy(mineral).lerp(canopy,greenery);
      if(island.style===3)tint.lerp(beach,(1-THREE.MathUtils.smoothstep(y,.25,1.8))*Math.max(0,Math.cos(a-island.seed))**2);
      p.push(x-island.x,y,z-island.z);colors.push(tint.r,tint.g,tint.b);
      if(j&&i){const k=j*(segments+1)+i;indices.push(k,k-1,k-segments-2,k,k-segments-2,k-segments-1);}
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geometry.setIndex(indices);geometry.computeVertexNormals();
    return geometry;
  }
  const chalk=new THREE.MeshStandardMaterial({color:'#dfdac1',roughness:.79});
  const red=new THREE.MeshStandardMaterial({color:'#964731',roughness:.82});
  const iron=new THREE.MeshStandardMaterial({color:'#304248',roughness:.66});
  const light=new THREE.MeshStandardNodeMaterial({color:'#ded1ac',emissive:'#ffd08a'});
  light.emissiveNode=color('#ffd08a').mul(sky.night.mul(3.3).add(sky.weather.mul(.39)));
  const towerParts=[
    [1.02,1.25,1.30,-.38,iron],[.62,.92,4.8,2.3,chalk],[.72,.79,1.26,3.11,red],
    [.94,.94,.20,4.72,iron],[.55,.55,.77,5.17,light],[.13,.86,.61,5.83,red]
  ].map(([top,bottom,height,y,mat])=>({geometry:new THREE.CylinderGeometry(top,bottom,height,12),y,mat}));
  const sites=outerIslands.map(island=>{
    const mesh=new THREE.Mesh(meshAt(island,0),material);
    mesh.name=island.name;mesh.position.set(island.x,0,island.z);scene.add(mesh);
    const tower=new THREE.Group(),site=islandLanternSite(island);
    const size=[.83,.99,.71,.89][island.style];
    tower.name=island.name+'灯塔';tower.position.set(site.x,site.y,site.z);tower.scale.setScalar(size);
    for(const {geometry,y,mat} of towerParts){
      const part=new THREE.Mesh(geometry,mat);part.position.y=y;tower.add(part);
    }
    scene.add(tower);
    return {island,mesh,level:0};
  });
  // Reef rocks ring each shoreline, so the islands meet the sea with broken stone instead of a ramp.
  const reefMaterial=new THREE.MeshStandardNodeMaterial({roughness:.9});
  const reefPhoto=projectedSurface(rockMaps,.52,vec3(.13,.07,.21),.85);
  const reefWet=float(1).sub(smoothstep(.05,1.05,positionWorld.y));
  // The photographed ridge is a warm brown while the islands are grey-green stone, so only its luminance
  // is used and every rock shares one tone. Otherwise the ring reads as a patchwork of rust and slate.
  const reefLuma=reefPhoto.albedo.dot(vec3(.24,.65,.11)).mul(1.6).add(.72).clamp(.8,1.15);
  reefMaterial.colorNode=color('#77827b').mul(reefLuma).mul(float(1).sub(reefWet.mul(.25)));
  reefMaterial.normalNode=reefPhoto.normal;
  reefMaterial.roughnessNode=reefPhoto.roughness.mul(.35).add(.56).sub(reefWet.mul(.28));
  const rockShapes=[rockGeometry(1.3),rockGeometry(4.7)];
  outerIslands.forEach((island,index)=>{
    const random=seeded(9000+index*7919), rocks=[[],[]];
    const count=Math.round(30+island.width*.9);
    for(let k=0;k<count;k++){
      // Rocks stay inside the collision margin, so the hull can never drive through one.
      const a=(k+random()*.8)/count*Math.PI*2, r=.9+random()*.14;
      const [x,z]=islandOutline(island,a,r);
      const ground=islandHeight(island,a,r);
      const size=.55+random()*random()*2.1;
      rocks[k%2].push({x,y:ground-size*.26,z,sx:size*(.8+random()*.6),sy:size*(.55+random()*.5),sz:size*(.8+random()*.6),
        turn:random()*Math.PI*2,pitch:(random()-.5)*.5,roll:(random()-.5)*.5});
    }
    rocks.forEach((list,i)=>{ if(list.length)instanceGroup(scene,rockShapes[i],reefMaterial,list); });
  });
  return function updateIslands(camera){
    // Hysteresis avoids repeated swaps at a distance boundary. Build at most one replacement per update.
    for(const site of sites){
      const {island,mesh,level}=site;
      const d=Math.hypot(camera.x-island.x,camera.z-island.z);
      const next=d<(level===2?95:78)?2:d<(level>0?153:132)?1:0;
      if(level===next)continue;
      const previous=mesh.geometry;
      mesh.geometry=meshAt(island,next);
      mesh.material=next===2?detailMaterial():material;
      site.level=next;previous.dispose();
      break;
    }
    return sites.map(site=>site.level).join(',');
  };
}
