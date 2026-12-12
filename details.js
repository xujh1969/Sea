import * as THREE from 'three';
import { mergeGeometries } from './vendor/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceNoise as mx_noise_float } from './surface-noise.js';
import { projectedSurface } from './materials.js';
import { bumpMap, color, float, fwidth, mix, normalView, positionWorld, positionLocal, sin, smoothstep, uniform, vec3 } from 'three/tsl';

function block(group,material,w,h,d,x,y,z){
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
  mesh.position.set(x,y,z);group.add(mesh);return mesh;
}
function rail(group,material,radius,points){
  const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
  const mesh=new THREE.Mesh(new THREE.TubeGeometry(curve,Math.max(8,points.length*4),radius,6,false),material);
  group.add(mesh);return mesh;
}

export function createDock(scene,woodMaps){
  const dock=new THREE.Group();
  dock.position.set(15,-.94,5);scene.add(dock);
  const wood=new THREE.MeshStandardNodeMaterial();
  const p=positionWorld;
  const drift=mx_noise_float(p.mul(vec3(.61,2.9,2.66)));
  const knots=mx_noise_float(p.mul(vec3(.46,2.2,1.36)));
  const fiber=mx_noise_float(p.mul(vec3(1.08,12,28)).add(drift.mul(.85)));
  const lines=sin(p.z.mul(105).add(drift.mul(9)).add(knots.mul(5))).mul(.5).add(.5).pow(8);
  const endWear=mx_noise_float(p.mul(vec3(1.15,2.0,2.2)));
  const grey=mix(color('#483322'),color('#b99b76'),smoothstep(-.54,.63,knots.add(drift.mul(.6))));
  const faded=mix(grey,color('#a7a69a'),smoothstep(.0,.52,endWear).mul(.45));
  const soak=float(1).sub(smoothstep(.31,1.24,p.y));
  const photo=projectedSurface(woodMaps,.68,vec3(.19,.33,.07),.51);
  wood.colorNode=mix(faded,photo.albedo.mul(1.49),.67).mul(fiber.mul(.21).add(1).sub(lines.mul(.32))).mul(float(1).sub(soak.mul(.37)));
  wood.roughnessNode=photo.roughness.mul(.43).add(.47).sub(soak.mul(.15));
  wood.normalNode=mix(photo.normal,bumpMap(fiber.mul(.095).sub(lines.mul(.039)),float(.54)),.34).normalize();

  const iron=new THREE.MeshStandardMaterial({color:'#48534e',roughness:.64,metalness:.64});
  const rubber=new THREE.MeshStandardMaterial({color:'#233438',roughness:.87});
  const planks=33, pose=new THREE.Object3D();
  const boards=new THREE.InstancedMesh(new THREE.BoxGeometry(5.98,.145,.317),wood,planks);
  const screws=new THREE.InstancedMesh(new THREE.CylinderGeometry(.027,.027,.008,7),iron,planks*4);
  for(let i=0;i<planks;i++){
    const z=(i-(planks-1)/2)*.331;
    pose.position.set(Math.sin(i*8.7)*.024,1.53+Math.sin(i*4.93)*.01,z);
    pose.rotation.y=Math.sin(i*6.2)*.0025;pose.updateMatrix();boards.setMatrixAt(i,pose.matrix);
    for(let j=0;j<4;j++){
      pose.position.set((j%2===0?-1:1)*2.53,1.609,z+(j<2?-.083:.083));pose.rotation.y=0;
      pose.updateMatrix();screws.setMatrixAt(i*4+j,pose.matrix);
    }
  }
  dock.add(boards,screws);
  for(const x of [-2.57,2.57]){
    block(dock,wood,.26,.46,11.14,x,1.24,0);
    for(const z of [-4.8,-2.4,0,2.4,4.9]){
      block(dock,wood,.32,3.32,.38,x,.34,z);
      block(dock,iron,.35,.045,.41,x,2.015,z);
      block(dock,rubber,.12,.57,.32,x+(x>0?.2:-.2),.79,z);
    }
    for(const z of [-3.0,2.6,4.72]){
      block(dock,iron,.25,.094,.1,x,1.68,z);
      block(dock,iron,.075,.14,.082,x,1.76,z);
    }
  }
  for(const z of [-4.72,-1.05,2.52,4.58])block(dock,wood,5.7,.23,.28,0,1.24,z);
  block(dock,wood,5.9,.25,.22,0,1.47,5.5);
  // A short ramp rises only at the land end of the low boarding deck.
  for(let i=0;i<14;i++){
    const z=-7.35+i*.22;
    const height=1.56+(1-i/13)*.52;
    block(dock,wood,3.05,.115,.213,0,height,z);
  }
  // Static fittings share world-space textures. Keep the planks and screws instanced.
  for(const material of [wood,iron,rubber]){
    const parts=dock.children.filter(m=>!m.isInstancedMesh&&m.material===material);
    const merged=mergeGeometries(parts.map(m=>m.geometry.translate(...m.position)));
    dock.remove(...parts);
    dock.add(new THREE.Mesh(merged,material));
  }
}

// Retain each fitted part's dimensions while letting highlights roll over moulded edges.
function roundFitting(mesh,radius){
  mesh.geometry.computeBoundingBox();
  const box=mesh.geometry.boundingBox, size=box.getSize(new THREE.Vector3());
  const center=box.getCenter(new THREE.Vector3()), core=size.clone().multiplyScalar(.5).subScalar(radius);
  const geo=new THREE.BoxGeometry(1,1,1,8,8,8),p=geo.attributes.position,n=geo.attributes.normal;
  const point=new THREE.Vector3(), closest=new THREE.Vector3(), normal=new THREE.Vector3(),minimum=core.clone().negate();
  for(let i=0;i<p.count;i++){
    point.fromBufferAttribute(p,i).multiply(size);
    closest.copy(point).clamp(minimum,core);
    normal.copy(point).sub(closest).normalize();
    point.copy(closest).addScaledVector(normal,radius).add(center);
    p.setXYZ(i,point.x,point.y,point.z);n.setXYZ(i,normal.x,normal.y,normal.z);
  }
  mesh.geometry=geo;
}

export function refineBoat(model){
  const wet=uniform(0);
  const materials={
    hull: new THREE.MeshPhysicalNodeMaterial({roughness:.27,metalness:.045,clearcoat:1,clearcoatRoughness:.12,ior:1.49}),
    trim: new THREE.MeshPhysicalNodeMaterial({roughness:.27,metalness:.075,clearcoat:.95,clearcoatRoughness:.13}),
    deck: new THREE.MeshStandardNodeMaterial({roughness:.84}),
    glass: new THREE.MeshPhysicalNodeMaterial({roughness:.17,metalness:.20,clearcoat:1,clearcoatRoughness:.11,envMapIntensity:1.14}),
    engine: new THREE.MeshStandardNodeMaterial({roughness:.51,metalness:.16}),
    seat: new THREE.MeshStandardNodeMaterial({roughness:.75})
  };
  const p=positionLocal;
  const enamel=mx_noise_float(p.mul(54));
  const abrasion=mx_noise_float(p.mul(vec3(54,7,4.2)));
  const dirt=smoothstep(.14,.49,abrasion);
  const salt=float(1).sub(smoothstep(.23,.59,p.y)).mul(dirt);
  const keel=mx_noise_float(p.mul(vec3(5.2,26,8.0)));
  const roller=mx_noise_float(p.mul(vec3(28,15,32)));
  const footprint=fwidth(p.x).max(fwidth(p.y)).max(fwidth(p.z));
  const resolved=float(1).sub(smoothstep(.012,.052,footprint));
  const waterline=smoothstep(-.20,.17,p.y.add(keel.mul(.078)));
  const paint=mix(color('#c6cfc4'),color('#eeeade'),waterline);
  materials.hull.colorNode=mix(paint,color('#657b76'),salt.mul(.19))
    .mul(roller.mul(.033).add(1));
  materials.hull.roughnessNode=float(.25).add(dirt.mul(.08)).sub(wet.mul(.065)).sub(float(1).sub(waterline).mul(.067));
  materials.hull.clearcoatRoughnessNode=float(.118).add(salt.mul(.08)).sub(wet.mul(.039));
  const orangePeel=bumpMap(enamel.mul(resolved).mul(.0039).add(roller.mul(.0053)),float(.45));
  materials.hull.clearcoatNormalNode=orangePeel;
  materials.trim.clearcoatNormalNode=orangePeel;
  materials.trim.clearcoatRoughnessNode=float(.142).sub(wet.mul(.044));
  materials.trim.colorNode=mix(color('#9b3426'),color('#c54a30'),smoothstep(-.52,.42,roller.add(abrasion.mul(.17))));
  const ribs=sin(p.x.mul(146)).mul(.5).add(.5).pow(9);
  const ribsCross=sin(p.z.mul(36)).mul(.5).add(.5).pow(7);
  const tread=mix(.06,ribs.mul(ribsCross),float(1).sub(smoothstep(.009,.042,fwidth(p.x).max(fwidth(p.z)))));
  materials.deck.colorNode=mix(color('#25383c'),color('#53615d'),tread.mul(.54)).mul(enamel.mul(.14).add(1));
  materials.deck.normalNode=bumpMap(tread.mul(.02).add(enamel.mul(.014)),float(.51));
  const facing=normalView.z.abs();
  materials.glass.transparent=true;materials.glass.depthWrite=false;
  materials.glass.colorNode=mix(color('#536f78'),color('#233f49'),facing);
  materials.glass.opacityNode=mix(.64,.26,facing);
  materials.engine.colorNode=color('#293138').mul(enamel.mul(.12).add(1));
  materials.seat.colorNode=mix(color('#a4b4a9'),color('#dad2b5'),smoothstep(-.3,.39,abrasion));
  materials.seat.normalNode=bumpMap(enamel.mul(.025),float(.51));

  model.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const name=mesh.name.toLowerCase();
    const surface=name.includes('windscreen')?'glass':/stripe|boot|roof/.test(name)?'trim':
      name.includes('deck')?'deck':/outboard|engine/.test(name)?'engine':name.includes('seat')?'seat':'hull';
    mesh.material=materials[surface];
    if(surface==='engine'||surface==='seat'||name.includes('roof')||name.includes('cabin')){
      roundFitting(mesh,surface==='engine'?.105:surface==='seat'?.085:name.includes('roof')?.061:.052);
    }
  });

  const metal=new THREE.MeshStandardNodeMaterial({color:'#a5afae',roughness:.29,metalness:.79});
  const dark=new THREE.MeshStandardMaterial({color:'#24353c',roughness:.6,metalness:.2});
  const rubber=new THREE.MeshStandardMaterial({color:'#263234',roughness:.93});
  const navy=new THREE.MeshStandardMaterial({color:'#344955',roughness:.56});
  const safety=new THREE.MeshStandardMaterial({color:'#bc622d',roughness:.64});
  for(const side of [-1,1]){
    rail(model,rubber,.041,[[side*1.11,.50,2.66],[side*1.19,.54,.30],[side*.99,.64,-1.74],[side*.52,.86,-2.66],[0,.96,-3.29]]);
    rail(model,metal,.032,[[side*.97,.92,-.75],[side*.86,1.03,-1.49],[side*.61,1.11,-2.39],[side*.27,1.16,-2.85],[0,1.16,-2.96]]);
    for(const z of [-1.05,-1.83,-2.42]){
      const x=side*(z< -2?.58:z< -1.6?.76:.92);
      rail(model,metal,.024,[[x,.73,z],[x,.89,z],[x,1.04,z]]);
    }
    for(const z of [-1.44,.08,1.87])block(model,metal,.096,.018,.19,side*.93,.704,z);
    // Rubber window seals and a recessed helm remain visible through the tinted panes.
    block(model,rubber,.034,.034,1.25,side*.775,1.065,-.74);
    block(model,navy,.17,.34,.12,side*.48,1.24,-.38);
    for(const z of [-1.22,-.13])block(model,metal,.044,.62,.042,side*.78,1.35,z);
    block(model,dark,.034,.05,1.22,side*.785,1.646,-.68);
    block(model,metal,.027,.072,.22,side*.84,.90,-.49);
    block(model,navy,.135,.069,.43,side*.54,1.071,1.24);
    block(model,dark,.13,.063,.53,side*.72,.69,2.29);
  }
  for(const z of [-1.37,-.119]){
    block(model,metal,1.56,.039,.044,0,1.63,z);
    block(model,dark,.04,.59,.033,0,1.34,z);
  }
  block(model,dark,1.37,.075,.39,0,1.14,-1.13);
  const wheel=new THREE.Mesh(new THREE.TorusGeometry(.154,.019,7,22),rubber);
  wheel.position.set(.39,1.25,-1.005);wheel.rotation.x=-.36;model.add(wheel);
  block(model,metal,.025,.26,.024,.39,1.25,-1.002);
  block(model,navy,1.2,.021,.86,0,.712,-1.99);
  for(const x of [-.28,.3])block(model,metal,.19,.017,.05,x,.728,-1.91);

  rail(model,dark,.013,[[-.26,1.078,-1.388],[-.18,1.24,-1.392],[.06,1.45,-1.397]]);
  rail(model,metal,.028,[[.62,1.80,-1.05],[.65,2.14,-1.04],[.65,2.49,-1.02]]);
  block(model,dark,1.0,.13,.16,0,1.806,-1.06);
  for(let i=0;i<5;i++)block(model,dark,.43,.016,.021,0,.84+i*.065,3.135);
  block(model,safety,.095,.093,.24,.77,1.793,-.53);
  return wet;
}