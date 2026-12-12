import * as THREE from 'three';
import { normalize, normalWorldGeometry, positionGeometry, positionLocal, sin, smoothstep, transformNormalToView, vec3 } from 'three/tsl';
import { sunDirection } from './lighting.js?v=2-start-time';
import { GLTFLoader } from './vendor/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from './vendor/examples/jsm/utils/BufferGeometryUtils.js';
import { islandZ, islandWidth, lighthouse } from './ocean.js';

export async function loadEnvironment(){
  const models=new GLTFLoader(), textures=new THREE.TextureLoader();
  const [fern,leaf,bark,branch]=await Promise.all([
    models.loadAsync('./assets/scan-fern.glb'),
    textures.loadAsync('./assets/coastal-leaves.png'),textures.loadAsync('./assets/palm-bark.jpg'),
    textures.loadAsync('./assets/coastal-branch.jpg')
  ]);
  for(const map of [leaf,bark,branch]){
    map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=8;
  }
  bark.wrapT=branch.wrapT=THREE.RepeatWrapping;
  bark.repeat.y=4.1;branch.repeat.y=2.4;
  return {fern:fern.scene,leaf,bark,branch};
}

function numberedRandom(seed){
  return ()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
}

// Ground cover is drawn by the main camera only. The water reflection pass would otherwise redraw every
// fern and shrub, which is by far the heaviest part of the frame and is invisible in a rippled reflection.
export const groundCoverLayer=4;
// WebGPU compatibility mode keeps instance matrices in a uniform buffer, and the device limit on this
// class of adapter is 16 KB, which is 256 matrices. One oversized binding invalidates the whole command
// buffer and the frame goes blank, so instances are split into chunks that stay well under the limit.
const INSTANCE_CHUNK=200;
export function instanceGroup(scene,geometry,material,transforms,layer){
  const meshes=[], pose=new THREE.Object3D(), color=new THREE.Color();
  for(let start=0;start<transforms.length;start+=INSTANCE_CHUNK){
    const list=transforms.slice(start,start+INSTANCE_CHUNK);
    const mesh=new THREE.InstancedMesh(geometry,material,list.length);
    list.forEach((t,i)=>{
      pose.position.set(t.x,t.y,t.z);
      pose.rotation.set(t.pitch||0,t.turn||0,t.roll||0);
      pose.scale.set(t.sx,t.sy,t.sz);pose.updateMatrix();
      mesh.setMatrixAt(i,pose.matrix);
      if(t.tint)mesh.setColorAt(i,color.setRGB(...t.tint));
    });
    if(layer!==undefined)mesh.layers.set(layer);
    mesh.computeBoundingSphere();scene.add(mesh);meshes.push(mesh);
  }
  return meshes;
}

const leafRects=[
  [4,5,77,263],[82,5,178,205],[182,9,255,190],[261,8,336,190],
  [352,6,422,217],[4,313,96,511],[105,287,190,511],[213,301,293,511]
];
function leafBuilder(){
  const vertices=[],uv=[],indices=[];
  const v=new THREE.Vector3(), base=new THREE.Vector3();
  function card(x,y,z,width,length,turn,pitch,roll,id){
    const rect=leafRects[id%leafRects.length];
    const rotation=new THREE.Euler(pitch,turn,roll,'YXZ');
    const k=vertices.length/3;
    base.set(x,y,z);
    for(let row=0;row<3;row++){
      const t=row/2;
      for(const side of [-1,1]){
        v.set(side*width*.5,Math.sin(t*Math.PI)*length*.09,length*t).applyEuler(rotation).add(base);
        vertices.push(v.x,v.y,v.z);
        uv.push((side<0?rect[0]:rect[2])/512,1-(t===0?rect[3]:THREE.MathUtils.lerp(rect[3],rect[1],t))/512);
      }
      if(row){
        const a=k+row*2-2;
        indices.push(a,a+2,a+1,a+1,a+2,a+3);
      }
    }
  }
  function geometry(){
    const result=new THREE.BufferGeometry();
    result.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    result.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    result.setIndex(indices);result.computeVertexNormals();
    return result;
  }
  return {card,geometry};
}

function segment(start,end,base,top){
  const direction=new THREE.Vector3().subVectors(end,start);
  const shape=new THREE.CylinderGeometry(top,base,direction.length(),7);
  const turn=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize());
  const midpoint=start.clone().lerp(end,.5);
  return shape.applyQuaternion(turn).translate(midpoint.x,midpoint.y,midpoint.z);
}

function buildTree(seed){
  const random=numberedRandom(seed), leaves=leafBuilder(), parts=[];
  const turn=random()*Math.PI*2;
  parts.push(segment(new THREE.Vector3(0,-.15,0),new THREE.Vector3(.19,2.67,.16),.16,.066));
  for(let branch=0;branch<12;branch++){
    const a=turn+branch*2.399963, reach=.58+random()*1.2;
    const height=1.12+branch*.155+random()*.61;
    const start=new THREE.Vector3(.13,Math.min(height-.28,2.48),.11);
    const end=new THREE.Vector3(Math.cos(a)*reach,height,Math.sin(a)*reach);
    parts.push(segment(start,end,.055,.012));
    for(let j=0;j<23;j++){
      const along=.25+random()*.82,bend=random()*Math.PI*2;
      const radial=.16+random()*.55;
      const base=start.clone().lerp(end,along);
      leaves.card(base.x+Math.cos(bend)*radial,base.y+(random()-.41)*.74,base.z+Math.sin(bend)*radial,
        .246+random()*.176,.43+random()*.43,bend,(random()-.48)*1.7,(random()-.5)*.7,branch+j);
    }
  }
  return {stem:mergeGeometries(parts),leaf:leaves.geometry()};
}

function buildPalm(seed){
  const random=numberedRandom(seed), leaves=leafBuilder(), parts=[];
  const curve=new THREE.CatmullRomCurve3([
    new THREE.Vector3(0,-.16,0),new THREE.Vector3(-.22,1.56,0),new THREE.Vector3(-.14,3.37,.15),new THREE.Vector3(.37,5.17,.18)
  ]);
  const root=curve.getPoint(1);
  for(let i=0;i<9;i++)parts.push(segment(curve.getPoint(i/9),curve.getPoint((i+1)/9),.165-i*.009,.157-i*.009));
  for(let j=0;j<12;j++){
    const a=j*Math.PI/6+(random()-.5)*.22;
    const reach=1.66+random()*.71, arch=.32+random()*.47, droop=.75+random()*.78;
    const at=t=>new THREE.Vector3(
      root.x+Math.sin(a)*reach*t,
      root.y+Math.sin(t*Math.PI)*arch-t*t*droop,
      root.z+Math.cos(a)*reach*t);
    for(let i=0;i<5;i++)parts.push(segment(at(i/5),at((i+1)/5),.02-i*.003,.018-i*.003));
    for(let i=1;i<=18;i++){
      const p=at(i/19), crest=Math.sin(i/19*Math.PI)**.68;
      for(const side of [-1,1]){
        leaves.card(p.x,p.y,p.z,.105+crest*.056,.12+crest*.47,a+side*(.77+random()*.26),
          .18+1.07*(i/19)**2,side*.12,j+i);
      }
    }
  }
  return {stem:mergeGeometries(parts),leaf:leaves.geometry()};
}

function buildShrub(seed){
  // Low lumpy crowns. Overlapping displaced lobes read as a bush from any side, and solid geometry keeps
  // them from turning into black specks once the leaf cards' mip chain averages the transparent texels.
  // The lobes are closed, so a shrub on a steep slope never shows the hollow underside of a dome.
  const lobes=[[0,.1,0,1],[.62,.02,.34,.74],[-.55,.06,-.4,.68]];
  const parts=lobes.map(([x,y,z,r],k)=>{
    const geometry=new THREE.SphereGeometry(r,8,5);
    const p=geometry.attributes.position, colors=[], tone=new THREE.Color();
    for(let i=0;i<p.count;i++){
      const px=p.getX(i),py=p.getY(i),pz=p.getZ(i);
      const bump=1+.3*Math.sin(px*5.1+seed+k*1.7)*Math.cos(pz*4.3+seed*.7+k)+.2*Math.sin(py*6.3+seed*1.9+k*2.3);
      p.setXYZ(i,px*bump+x,py*bump*.62+y,pz*bump+z);
      const shade=.84+.16*THREE.MathUtils.smoothstep(py,-.2,r);
      tone.setRGB(.32*shade,.44*shade,.24*shade,THREE.SRGBColorSpace);
      colors.push(tone.r,tone.g,tone.b);
    }
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    return geometry;
  });
  const geometry=mergeGeometries(parts);
  geometry.computeVertexNormals();
  return geometry;
}

function canopyShade(forest,palms){
  const bounds={left:-102,right:102,far:-100,near:21};
  const width=768,height=320;
  const random=numberedRandom(11732);
  const layers=[];
  for(let i=0;i<2;i++){
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.scale(width/(bounds.right-bounds.left),height/(bounds.near-bounds.far));
    ctx.translate(-bounds.left,-bounds.far);
    layers.push(ctx);
  }
  function shade(ctx,x,z,rx,rz,angle,strength,falloff){
    ctx.save();ctx.translate(x,z);ctx.rotate(angle);ctx.scale(rx,rz);
    const fill=ctx.createRadialGradient(0,0,0,0,0,1);
    fill.addColorStop(0,'rgba(255,255,255,'+strength+')');
    fill.addColorStop(falloff,'rgba(255,255,255,'+(strength*.78)+')');
    fill.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=fill;ctx.fillRect(-1,-1,2,2);ctx.restore();
  }
  for(const [trees,isPalm] of [[forest,false],[palms,true]]){
    for(const tree of trees){
      const {x,z,sx,sy,sz,turn}=tree;
      const radius=isPalm?1.54:1.74;
      shade(layers[0],x,z,radius*sx,radius*sz,turn,isPalm?.47:.73,.35);
      shade(layers[0],x,z,.48*sx,.48*sz,0,.42,.25);
      const canopyHeight=(isPalm?4.58:2.43)*sy;
      // This displacement matches the sun vector used by the boat's dynamic shadows.
      const alongX=-canopyHeight*sunDirection[0]/sunDirection[1],alongZ=-canopyHeight*sunDirection[2]/sunDirection[1];
      const leaves=isPalm?13:18;
      for(let k=0;k<leaves;k++){
        const a=turn+k*2.399963;
        const r=(.36+random()*.75)*radius;
        const strata=.73+random()*.39;
        const cx=x+alongX*strata+Math.cos(a)*r*sx;
        const cz=z+alongZ*strata+Math.sin(a)*r*sz;
        const spread=.28+random()*.61;
        shade(layers[1],cx,cz,spread*(isPalm?1.94:1.47)*sx,spread*sz,a,.40+random()*.28,.56);
      }
      const trunk=layers[1];
      trunk.save();
      trunk.lineCap='round';trunk.lineWidth=(isPalm?.12:.18)*sx;
      trunk.strokeStyle=isPalm?'#ffffff49':'#ffffff3a';
      trunk.beginPath();trunk.moveTo(x,z);
      trunk.quadraticCurveTo(x+alongX*.50-.14,z+alongZ*.5,x+alongX*.89,z+alongZ*.89);
      trunk.stroke();trunk.restore();
    }
  }
  const [ambient,direct]=layers.map(ctx=>ctx.getImageData(0,0,width,height).data);
  const pixels=new Uint8Array(width*height*4);
  for(let i=0;i<pixels.length;i+=4){
    pixels[i]=ambient[i+3];pixels[i+1]=direct[i+3];pixels[i+3]=255;
  }
  const map=new THREE.DataTexture(pixels,width,height);
  map.magFilter=map.minFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return {map,bounds};
}

function terrainPlants(scene,positions,normals,assets,time,storm){
  const random=numberedRandom(48310), forest=[],palms=[],fernSites=[];
  const leafMaterial=new THREE.MeshStandardNodeMaterial({
    map:assets.leaf, color:'#bfd09d', alphaTest:.45, side:THREE.DoubleSide, roughness:.87,
    emissive:'#263618',emissiveIntensity:.25
  });
  const woody=new THREE.MeshStandardNodeMaterial({map:assets.branch,color:'#ad9b79',roughness:.96});
  const palmStem=new THREE.MeshStandardNodeMaterial({map:assets.bark,color:'#baaf98',roughness:.94});
  const palmLeaf=new THREE.MeshStandardNodeMaterial({
    map:assets.leaf,color:'#a2b782',alphaTest:.39,side:THREE.DoubleSide,roughness:.87
  });
  const shrubMaterial=new THREE.MeshStandardNodeMaterial({vertexColors:true,roughness:.9});
  // These crowns sit high on the slopes and are seen from below, so a true geometric normal leaves every
  // underside unlit and the bushes read as black specks. Foliage scatters light, so bias the shading
  // normal upward the way a canopy does and keep a little of the crown's own colour.
  shrubMaterial.normalNode=transformNormalToView(normalize(normalWorldGeometry.add(vec3(0,1.15,0))));
  // Sample the gust in island coordinates, but anchor the bend to each individual trunk.
  const phase=positionLocal.x.mul(.19).add(positionLocal.z.mul(.115)).sub(time.mul(1.56));
  const gust=sin(phase).add(sin(phase.mul(1.71).add(time.mul(.54))).mul(.34));
  const sway=smoothstep(.22,5.1,positionGeometry.y).mul(storm.mul(.36).add(.055)).mul(gust);
  const bend=positionLocal.add(vec3(sway,0,sway.mul(.39)));
  for(const material of [leafMaterial,palmLeaf,woody,palmStem,shrubMaterial])material.positionNode=bend;
  const plantSize=(x,z)=>.69+.53*(.5+.5*Math.sin(x*.27+z*.19))+.48*random();
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1],z=positions[i+2];
    const margin=-7.3+1.91*Math.sin(x*.22)+1.37*Math.sin(x*.083);
    const grade=normals[i+1];
    const grove=.52+.24*Math.sin(x*.23+z*.37)+.20*Math.sin(z*.39-x*.31);
    // Trees stop at the foothills; the mountain ridges use a low shrub surface.
    if(z>margin || y<.64 || y>7.2 || grade<.41 || Math.abs(x)>islandWidth*.93 ||
      z<islandZ-7 || Math.hypot(x-lighthouse.x,z-lighthouse.z)<8)continue;
    const edge=z>margin-5.3;
    if(z>margin-10&&random()<.49&&fernSites.length<360&&!fernSites.some(p=>Math.hypot(x-p.x,z-p.z)<1.17)){
      const size=.81+random()*1.12;
      fernSites.push({x,y:y-.055,z,sx:size,sy:size,sz:size,turn:random()*Math.PI*2});
    }
    if(random()>.51 || forest.some(p=>Math.hypot(x-p.x,z-p.z)<2.16)||palms.some(p=>Math.hypot(x-p.x,z-p.z)<2.85))continue;
    const size=plantSize(x,z);
    const pose={x,y:y-.09,z,turn:random()*Math.PI*2,sx:size*.79,sy:size*(.61+random()*.24),sz:size*.79};
    if(edge&&random()<.39){
      palms.push({...pose,sx:size*.74,sz:size*.74,sy:size*(.70+random()*.14),roll:(random()-.5)*.18,
        tint:[.87+random()*.12,.95,.76+random()*.20]});
    }else{
      const understory=edge&&random()<.38;
      const olive=THREE.MathUtils.smoothstep(grove,.22,.72), vigor=.67+random()*.33;
      forest.push({...pose,sx:pose.sx*(understory?.72:1.10),sy:pose.sy*(understory?.57:1.18),sz:pose.sz*(understory?.79:1.08),
        tint:[vigor*(.73+olive*.28),vigor*(.92+olive*.08),vigor*(.89-olive*.27)]});
    }
  }
  // Scattered trees thin out up the lower slopes, bridging the forest belt and the shrub layer.
  const slopeCells=new Map(), slopeSpacing=4.6;
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1],z=positions[i+2];
    if(y<6.2||y>19||normals[i+1]<.56||Math.abs(x)>islandWidth*.9)continue;
    if(random()>.17*(1-THREE.MathUtils.smoothstep(y,7,19)))continue;
    const cx=Math.round(x/slopeSpacing), cz=Math.round(z/slopeSpacing);
    let taken=false;
    for(let dx=-1;dx<=1&&!taken;dx++)for(let dz=-1;dz<=1;dz++)if(slopeCells.has((cx+dx)+':'+(cz+dz))){taken=true;break;}
    if(taken)continue;
    slopeCells.set(cx+':'+cz,true);
    const size=.62+random()*.5, vigor=.7+random()*.3;
    forest.push({x,y:y-.09,z,turn:random()*Math.PI*2,sx:size*.88,sy:size*(.72+random()*.2),sz:size*.88,
      tint:[vigor*.86,vigor*.95,vigor*.8]});
  }
  // Shrubs climb the slopes above the forest belt in patches, giving the mountain real volume and a broken skyline.
  const shrubs=[], cells=new Map(), cellSize=1.4;
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1],z=positions[i+2];
    const grade=normals[i+1];
    if(y<6||y>46||grade<.47||Math.abs(x)>islandWidth*.92)continue;
    const band=THREE.MathUtils.smoothstep(y,6,9)*(1-THREE.MathUtils.smoothstep(y,32,46));
    const patch=Math.sin(x*.11+z*.07)*Math.cos(z*.13-x*.05);
    if(random()>.08+.72*band*THREE.MathUtils.smoothstep(patch,-.35,.45))continue;
    const cx=Math.round(x/cellSize), cz=Math.round(z/cellSize);
    let taken=false;
    for(let dx=-1;dx<=1&&!taken;dx++)for(let dz=-1;dz<=1;dz++)if(cells.has((cx+dx)+':'+(cz+dz))){taken=true;break;}
    if(taken)continue;
    cells.set(cx+':'+cz,true);
    const size=.45+random()*.8;
    shrubs.push({x,y:y-size*.3,z,turn:random()*Math.PI*2,sx:size*(.9+random()*.4),sy:size*(.62+random()*.3),sz:size*(.9+random()*.4),
      tint:[.8+random()*.22,.9+random()*.1,.76+random()*.2]});
  }
  instanceGroup(scene,buildShrub(2217),shrubMaterial,shrubs,groundCoverLayer);
  for(let i=0;i<3;i++){
    const model=buildTree(381+i*324);
    const locations=forest.filter((_,index)=>index%3===i);
    instanceGroup(scene,model.stem,woody,locations);
    instanceGroup(scene,model.leaf,leafMaterial,locations);
  }
  const palm=buildPalm(3418);
  instanceGroup(scene,palm.stem,palmStem,palms);
  instanceGroup(scene,palm.leaf,palmLeaf,palms);
  const fernMeshes=assets.fern.children.filter(node=>node.isMesh);
  fernMeshes.forEach((mesh,i)=>{
    mesh.material.roughness=.88;
    instanceGroup(scene,mesh.geometry,mesh.material,fernSites.filter((_,j)=>j%fernMeshes.length===i),groundCoverLayer);
  });
  return canopyShade(forest,palms);
}

export function populateEnvironment(scene,positions,normals,assets,time,storm){
  const start=scene.children.length;
  const canopy=terrainPlants(scene,positions,normals,assets,time,storm);
  // Randomly distributed batches span the island. Compact visible plants in place,
  // keeping a conservative allowance for wind and the mirrored view across y=0.
  const frustum=new THREE.Frustum(),vp=new THREE.Matrix4(),matrix=new THREE.Matrix4();
  const batches=scene.children.slice(start).filter(m=>m.isInstancedMesh).map(mesh=>{
    const geometry=mesh.geometry;
    geometry.computeBoundingSphere();
    const bounds=Array.from({length:mesh.count},(_,i)=>{
      mesh.getMatrixAt(i,matrix);
      const sphere=geometry.boundingSphere.clone().applyMatrix4(matrix);
      sphere.radius+=.75;
      return sphere;
    });
    mesh.boundingSphere.radius+=.75;
    return {mesh,bounds,matrices:mesh.instanceMatrix.array.slice(),colors:mesh.instanceColor?.array.slice(),
      reflected:mesh.layers.isEnabled(0),indices:new Int32Array(mesh.count).fill(-1)};
  });
  canopy.cull=camera=>{
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem);
    for(const {mesh,bounds,matrices,colors,reflected,indices} of batches){
      let count=0,changed=false;
      for(let i=0;i<bounds.length;i++){
        const sphere=bounds[i];
        if(!frustum.intersectsSphere(sphere)){
          if(!reflected)continue;
          sphere.center.y*=-1;
          const seen=frustum.intersectsSphere(sphere);
          sphere.center.y*=-1;
          if(!seen)continue;
        }
        if(indices[count]!==i){
          indices[count]=i;changed=true;
          mesh.instanceMatrix.array.set(matrices.subarray(i*16,i*16+16),count*16);
          if(colors)mesh.instanceColor.array.set(colors.subarray(i*3,i*3+3),count*3);
        }
        count++;
      }
      mesh.count=count;mesh.visible=count>0;
      if(changed){
        mesh.instanceMatrix.needsUpdate=true;
        if(colors)mesh.instanceColor.needsUpdate=true;
      }
    }
  };
  return canopy;
}