import * as THREE from 'three';
import { Fn, If, cos, screenUV, atan, attribute, bumpMap, cameraPosition, color, equirectUV, exp, float, fog, fract, sin, mix, normalize, normalWorldGeometry, normalViewGeometry, positionLocal, positionWorld, smoothstep, texture, uniform, uv, vec2, vec3 } from 'three/tsl';
import { surfaceNoise as mx_noise_float } from './surface-noise.js';
import { daylightYaw, solarCloudLimits, sunDirection } from './lighting.js?v=2-start-time';
import { terrainElevationTexture, beamOcclusionTexture } from './coast-depth.js?v=45-launch';
import { populateEnvironment } from './environment.js?v=10';
import { beachWash,rockWash } from './wash.js';
import { projectedSurface } from './materials.js';
import { createDock } from './details.js?v=2';
import { islandZ, islandWidth, islandDepth, lighthouse, coastShape, coastNode, seabedColor } from './ocean.js';

const rockScale=.185;
function displacementSampler(image){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0,256,256);
  const pixels=ctx.getImageData(0,0,256,256).data;
  return (u,v)=>{
    const x=(u-Math.floor(u))*256,y=(1-(v-Math.floor(v)))*256;
    const a=Math.floor(x),b=Math.floor(y),tx=x-a,ty=y-b;
    const at=(i,j)=>pixels[((j&255)*256+(i&255))*4]/255;
    const near=THREE.MathUtils.lerp(at(a,b),at(a+1,b),tx);
    return THREE.MathUtils.lerp(near,THREE.MathUtils.lerp(at(a,b+1),at(a+1,b+1),tx),ty)-.5;
  };
}

function elevationSampler(image){
  const {width,height}=image;
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,width,height).data;
  const read=(x,y)=>{const i=(y*width+x)*4;return (pixels[i]*256+pixels[i+1])/65535;};
  return (u,v)=>{
    const x=THREE.MathUtils.clamp(u,0,.9999)*(width-1),y=THREE.MathUtils.clamp(v,0,.9999)*(height-1);
    const ix=Math.floor(x),iy=Math.floor(y);
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(read(ix,iy),read(ix+1,iy),x-ix),
      THREE.MathUtils.lerp(read(ix,iy+1),read(ix+1,iy+1),x-ix),y-iy);
  };
}

function scanSampler(image){
  const {width,height}=image;
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,width,height).data;
  return (u,v)=>{
    const i=(Math.min(height-1,Math.max(0,Math.round((1-v)*(height-1))))*width+
      Math.min(width-1,Math.max(0,Math.round(u*(width-1)))))*4;
    return {relief:pixels[i]/255-.5,covered:pixels[i+1]/255};
  };
}

export function createCoast(scene,rockMaps,woodMaps,environment,rockHeight,coastalRelief,cliffRelief,cliffPhoto,grassPhoto,daylight) {
  const scan=scanSampler(cliffRelief.image);
  const sampleElevation=elevationSampler(coastalRelief.image);
  const sampleRock=displacementSampler(rockHeight.image);
  const terrain = new THREE.BufferGeometry();
  const positions=[], colors=[], indices=[], scanUVs=[], scanWeights=[];
  const rim=304, bands=84;
  const rock=new THREE.Color(), beach=new THREE.Color('#e3d2ad'), loam=new THREE.Color('#586942');
  for(let j=0;j<=bands;j++) {
    const r=.001+(j/bands)*1.19;
    for(let i=0;i<=rim;i++) {
      const a=i/rim*Math.PI*2;
      const edge=coastShape(a);
      const x=islandWidth*r*edge*Math.cos(a), z=islandZ+islandDepth*r*edge*Math.sin(a);
      // The seaward rim rises in an arc, with a low apron on the bay side.
      const inlandShift=3.7*Math.sin(x*.053+.42)+2.4*Math.sin(x*.139);
      const ridgeSide=1-THREE.MathUtils.smoothstep(z,islandZ-13+inlandShift,islandZ+24+inlandShift*.96);
      // Unequal limestone massifs share a base, with saddles between their summits.
      const summit=(cx,cz,rx,rz)=>Math.exp(-(((x-cx)/rx)**2+((z-cz)/rz)**2));
      const massifs=summit(23,-61,20,18)*46+summit(36,-65,11,13)*12+summit(-5,-69,12,13)*25
        +summit(-55,-37,18,20)*31+summit(57,-49,13,14)*17;
      const highGround=1-THREE.MathUtils.smoothstep(r,.69,1.012);
      const landFacing=THREE.MathUtils.smoothstep(z,islandZ-10,islandZ+20);
      const valleyTrack=x+.27*(z-islandZ)+3*Math.sin(z*.11);
      const ravines=Math.exp(-((valleyTrack+22)**2)/130)*6.7+Math.exp(-((valleyTrack-28)**2)/107)*5.9;
      const ravineDepth=landFacing*ravines*.7*THREE.MathUtils.smoothstep(r,.16,.47)*(1-THREE.MathUtils.smoothstep(r,.73,.97))*(1-THREE.MathUtils.smoothstep(z,-30,-13));
      const buttress=.76+.27*Math.sin(a*8+.73*Math.sin(a*3))+.16*Math.sin(a*23+1.4);
      const cliff=13.4*buttress*ridgeSide*THREE.MathUtils.smoothstep(r,.56,.84)*(1-THREE.MathUtils.smoothstep(r,.89,1.015));
      const reliefX=.49+x/212, reliefZ=.16+(z+90)/148;
      const sample=sampleElevation(reliefX,reliefZ);
      const nearby=(sampleElevation(reliefX+.021,reliefZ)+sampleElevation(reliefX-.021,reliefZ))*.5;
      const natural=THREE.MathUtils.smoothstep(sample,.010,.68);
      const threeDimensional=(sample-nearby)*11;
      const ridge=highGround*massifs+ridgeSide*highGround*(natural*8.2+threeDimensional*.55);
      const foothill=(1-THREE.MathUtils.smoothstep(r,.15,.93))*
        (2.65+landFacing*(2.2+Math.sin(x*.105+z*.042)*1.48));
      const headland=7.1*Math.exp(-((x-lighthouse.x)**2+(z-lighthouse.z)**2)/150);
      const grain=.54*Math.sin(x*.64+.9*Math.sin(z*.23))*Math.cos(z*.42-x*.17)+.29*Math.sin(x*1.18-z*.88)+.17*Math.cos(z*1.57+x*1.22);
      const intertidal=THREE.MathUtils.smoothstep(r,.87,.981)*(1-THREE.MathUtils.smoothstep(r,1.008,1.075));
      const cut=intertidal*ridgeSide*(1.38*Math.sin(a*22+.73)+.48*Math.sin(a*48));
      const original=ridge+cliff+foothill+headland+2-r*1.7+grain*(.12+.083*cliff)+cut-Math.max(r-.99,0)*30;
      const base=original-Math.min(ravineDepth,Math.max(0,original-3.65)*.82);
      // Displacement is sculpted into the continuous shell, with progressively smaller
      // relief below the cliffs so the navigable coast and wet sand still align.
      const macro=sampleRock(x*.048+z*.026,z*.057);
      const drifted=sampleRock(x*.026+macro*.38,z*.034+macro*.29);
      const fold=.41*Math.sin(x*.182+z*.107+drifted*3.1);
      const slopeMask=ridgeSide*THREE.MathUtils.smoothstep(base,1.6,7.5)*THREE.MathUtils.smoothstep(r,.34,.62);
      const signedAngle=a>Math.PI?a-Math.PI*2:a;
      const scanU=(signedAngle+1.30)/1.18,scanV=(1.004-r)/.284;
      const rimFade=THREE.MathUtils.smoothstep(scanU,0,.16)*(1-THREE.MathUtils.smoothstep(scanU,.83,1));
      const heightFade=THREE.MathUtils.smoothstep(scanV,-.04,.13)*(1-THREE.MathUtils.smoothstep(scanV,.81,1.01));
      const scanPatch=scan(scanU,scanV);
      const scanWeight=rimFade*heightFade*scanPatch.covered*THREE.MathUtils.smoothstep(base,.52,4.2);
      // Incised gullies branch down the mountain; the beach and low foreshore retain their grade.
      const drainage=x*.42+z*.16+Math.sin(z*.24+x*.047)*1.35+drifted*2.3;
      const incision=Math.pow(.5+.5*Math.cos(drainage),3.7);
      // Low ribs and channels are continuous with the cliff mesh and remain inside the navigation margin.
      const shelf=THREE.MathUtils.smoothstep(r,.88,.974)*(1-THREE.MathUtils.smoothstep(r,1.035,1.096));
      const caps=THREE.MathUtils.smoothstep(Math.abs(x),55,72)*(1-THREE.MathUtils.smoothstep(z,-10,-4));
      const rockyShore=Math.max(ridgeSide,caps);
      const seams=Math.sin(a*28+drifted*3.2)*.60+Math.sin(a*54+r*31)*.27+macro*.5;
      const beds=Math.sin((r-1)*114+2.9*drifted+Math.sin(a*19)*1.22);
      const slabs=THREE.MathUtils.smoothstep(seams,-.28,.57);
      const terrace=THREE.MathUtils.smoothstep(beds,-.38,.16);
      const tidalRelief=shelf*rockyShore*(slabs*(.35+1.5*terrace)+seams*.45-.18);
      const furrows=.81*Math.sin(a*37+drifted*1.8+base*.039)+.33*Math.sin(a*67-macro*2.3);
      const cliffGrain=furrows*THREE.MathUtils.smoothstep(r,.54,.85);
      // Small crowns break the grassy slope's profile. Sharp, staggered ribs are confined to the rock face.
      const upland=THREE.MathUtils.smoothstep(base,6.8,15);
      const crowns=sampleRock(x*.21+drifted*.32,z*.19+macro*.27);
      const hillSurface=upland*(.27*grain+1.28*crowns);
      const exposedFace=slopeMask*THREE.MathUtils.smoothstep(r,.59,.84);
      const jointCut=Math.pow(.5+.5*Math.sin(a*79+base*.074+drifted*3.9),5);
      const fractureShelf=THREE.MathUtils.smoothstep(Math.sin(base*1.42+a*18+macro*5.1),-.32,.29);
      const rockSurface=exposedFace*(drifted*fractureShelf*1.92-jointCut*.83+crowns*.68);
      const shaped=base+tidalRelief+slopeMask*(macro*1.22+drifted*.83+fold+cliffGrain)+scanPatch.relief*scanWeight*5.8
        +hillSurface+rockSurface-incision*ridgeSide*THREE.MathUtils.smoothstep(base,4,19)*(1.2+natural*.97);
      // A continuous sandy shelf crosses mean sea level and joins the offshore bed below the water.
      const beachAngle=THREE.MathUtils.smoothstep(Math.sin(a),.20,.51);
      const shoreProfile=THREE.MathUtils.smoothstep(r,.79,.97)*beachAngle;
      const crossShore=(r-1.011)*Math.hypot(islandWidth*Math.cos(a),islandDepth*Math.sin(a));
      const submergedDrop=THREE.MathUtils.smoothstep(r,1.105,1.191)*1.12;
      const beachSlope=-crossShore*.126-submergedDrop+grain*.038;
      // Bedrock shelves are part of the height field, so water depth and grounding see them too.
      const ledgeClusters=THREE.MathUtils.smoothstep(Math.sin(a*13+.48)+Math.sin(a*21+1.8)*.46,-.15,.88);
      const ledgeMask=rockyShore*ledgeClusters*THREE.MathUtils.smoothstep(r,.89,.976);
      const edgeR=1.085+seams*.018;
      const platform=Math.min(1.24+seams*.61+terrace*.56,(edgeR-r)*53)
        -(1-ledgeMask)*8.8;
      const y=Math.max(THREE.MathUtils.lerp(shaped,beachSlope,shoreProfile),platform);
      scanUVs.push(scanU,scanV);scanWeights.push(scanWeight);
      positions.push(x,y,z);
      const seam=.013*Math.sin(y*3.8+x*.16)+.015*grain;
      rock.setHSL(.56,.055,.36+seam+Math.sin(x*.16+z*.21)*.04);
      if(y>5 && cliff<7) rock.lerp(new THREE.Color('#33463c'),.43);
      const bay=1-ridgeSide;
      rock.lerp(loam,bay*(1-THREE.MathUtils.smoothstep(y,4,8)));
      rock.lerp(beach,bay*THREE.MathUtils.smoothstep(z,-13,-7));
      colors.push(rock.r,rock.g,rock.b);
      if(j&&i){const k=j*(rim+1)+i;indices.push(k,k-1,k-rim-2,k,k-rim-2,k-rim-1);}
    }
  }
  terrain.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  terrain.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  terrain.setAttribute('scanUV',new THREE.Float32BufferAttribute(scanUVs,2));
  terrain.setAttribute('scanWeight',new THREE.Float32BufferAttribute(scanWeights,1));
  terrain.setIndex(indices);
  terrain.computeVertexNormals();
  const terrainHeight=terrainElevationTexture(positions,rim,bands);
  // Trace the local horizon in the height field once. The boat's tight moving shadow map cannot resolve valleys.
  const {map:heightMap,bounds}=terrainHeight, {width,height,data}=heightMap.image;
  const heights=Float32Array.from(data,THREE.DataUtils.fromHalfFloat);
  function elevationAt(x,z){
    const ix=Math.round((x-bounds.left)/(bounds.right-bounds.left)*width-.5);
    const iz=Math.round((z-bounds.far)/(bounds.near-bounds.far)*height-.5);
    return ix<0||ix>=width||iz<0||iz>=height?-8.5:heights[iz*width+ix];
  }
  const reliefShadow=[];
  const sunLength=Math.hypot(sunDirection[0],sunDirection[2]);
  // Twelve directions and a longer step ladder give the valleys a readable ambient occlusion.
  const skyDirections=12, skySteps=[1.2,2.6,5,9,15,24,38,60];
  for(let k=0;k<positions.length;k+=3){
    const x=positions[k],y=positions[k+1],z=positions[k+2];
    let sunSlope=-1,skyCover=0;
    for(let i=0;i<skyDirections;i++){
      const a=Math.atan2(sunDirection[2],sunDirection[0])+i*Math.PI*2/skyDirections;
      let horizon=0;
      for(const step of skySteps){
        horizon=Math.max(horizon,(elevationAt(x+Math.cos(a)*step,z+Math.sin(a)*step)-y)/step);
      }
      if(i===0)sunSlope=horizon;
      skyCover+=horizon*horizon/(1+horizon*horizon);
    }
    reliefShadow.push(THREE.MathUtils.smoothstep(sunSlope,sunDirection[1]/sunLength-.12,sunDirection[1]/sunLength+.16),skyCover/skyDirections);
  }
  const reliefShadowAttr=new THREE.Float32BufferAttribute(reliefShadow,2);
  terrain.setAttribute('reliefShadow',reliefShadowAttr);
  // The direct term is retraced as the sun moves, so the mountain's shadow follows the real light.
  // Stage the new shadow in slices, publishing every vertex at the same sun angle.
  const traced=new THREE.Vector3(),pending=reliefShadowAttr.array.slice();
  const steps=[1.6,3.6,7.5,14,25,42];
  let cursor=positions.length,initial=true;
  function updateSunShadow(direction){
    if(cursor===positions.length){
      if(direction.manhattanDistanceTo(traced)<.02||Math.hypot(direction.x,direction.z)<1e-4)return;
      traced.copy(direction);cursor=0;
    }
    const length=Math.hypot(traced.x,traced.z);
    const ax=traced.x/length,az=traced.z/length,slope=traced.y/length;
    const end=initial?positions.length:Math.min(cursor+3*8192,positions.length);
    for(;cursor<end;cursor+=3){
      const x=positions[cursor],y=positions[cursor+1],z=positions[cursor+2];
      let horizon=-1;
      for(const step of steps)horizon=Math.max(horizon,(elevationAt(x+ax*step,z+az*step)-y)/step);
      pending[cursor/3*2]=THREE.MathUtils.smoothstep(horizon,slope-.12,slope+.16);
    }
    if(cursor===positions.length){
      reliefShadowAttr.array.set(pending);reliefShadowAttr.needsUpdate=true;initial=false;
    }
  }
  const stone=new THREE.MeshStandardNodeMaterial({roughness:.86,side:THREE.DoubleSide});
  const p=positionLocal;
  const shoreTime=uniform(0), stormWet=uniform(0);
  const bed=mx_noise_float(p.mul(vec3(.073,.15,.062)));
  const blocks=mx_noise_float(p.mul(vec3(.29,.45,.32)).add(bed.mul(1.6)));
  const joints=mx_noise_float(p.mul(vec3(.69,.19,.82)).add(blocks.mul(1.1)));
  const grit=mx_noise_float(p.mul(vec3(5.6,6.4,5.15)));
  const sediment=p.y.mul(1.31).add(p.x.mul(.16)).sub(p.z.mul(.21)).add(bed.mul(2.0)).add(blocks.mul(.49));
  const layer=fract(sediment);
  const seam=float(1).sub(smoothstep(.012,.16,layer)).mul(smoothstep(-.31,.29,blocks));
  const fracture=float(1).sub(smoothstep(.021,.129,joints.abs())).mul(smoothstep(.00,.31,blocks));
  const wetStreak=smoothstep(.02,.44,joints).mul(smoothstep(-.27,.18,blocks));
  const growth=smoothstep(.15,.63,normalWorldGeometry.y).mul(smoothstep(-.2,.33,bed)).mul(smoothstep(-.33,.17,blocks));
  const sandstone=attribute('color','vec3');
  const shoreRadius=coastNode(p.x,p.z);
  const wash=beachWash(p.xz,shoreRadius,shoreTime,stormWet);
  const wetSand=wash.damp.mul(.56);
  const sandMask=smoothstep(-13,-6,p.z);
  const rockSurf=rockWash(p.xz,shoreTime,stormWet);
  const splashZone=float(1).sub(smoothstep(.18,rockSurf.reach.add(1.65),p.y.add(joints.mul(.55))));
  const shoreFoam=rockSurf.coast.mul(smoothstep(.91,.988,shoreRadius)).mul(smoothstep(-.55,.09,p.y))
    .mul(float(1).sub(smoothstep(.04,rockSurf.reach,p.y.add(joints.mul(.29)))))
    .mul(rockSurf.flakes.mul(.27).add(rockSurf.churn.mul(.38))).mul(rockSurf.runup.mul(.74).add(.12));
  const moist=wetStreak.mul(stormWet).add(splashZone.mul(.85)).mul(float(1).sub(sandMask)).add(wetSand).clamp(0,1);
  const distance=cameraPosition.distance(positionWorld);
  const skylineDetail=float(1).sub(smoothstep(55,260,distance));
  const projectedRock=projectedSurface(rockMaps,rockScale,vec3(bed.mul(.56),p.x.mul(.019).sub(p.z.mul(.016)).add(bed.mul(.59)),bed.mul(.49)),
    skylineDetail.mul(.78).add(.06),smoothstep(45,280,distance).mul(2.1));
  // Neutralize the source rock's warm cast while keeping its photographic relief.
  const stoneValue=projectedRock.albedo.dot(vec3(.24,.65,.11));
  const limestoneShade=mix(color('#46535b'),color('#b6b9af'),smoothstep(-.43,.45,bed.add(blocks.mul(.25))));
  const flutes=mx_noise_float(vec3(p.x.mul(.64),p.y.mul(.10),p.z.mul(.69)).add(bed.mul(.61)));
  const fissureGrain=mx_noise_float(vec3(p.x.mul(1.57),p.y.mul(.23),p.z.mul(1.66)).add(flutes.mul(.70)));
  const bareSlope=float(1).sub(smoothstep(.31,.84,normalWorldGeometry.y));
  const thinFissures=smoothstep(.08,.48,flutes.add(fissureGrain.mul(.48))).mul(bareSlope);
  const tideRock=smoothstep(.93,1.025,shoreRadius)
    .mul(float(1).sub(smoothstep(.38,2.1,p.y.add(joints.mul(.55)))))
    .mul(float(1).sub(sandMask));
  const brokenStrata=smoothstep(.08,.36,layer).mul(smoothstep(-.27,.29,blocks.add(flutes.mul(.27))));
  const photographic=limestoneShade.mul(stoneValue.mul(3.15).add(.54).clamp(.58,1.46))
    .mul(float(1).sub(thinFissures.mul(.52).add(fracture.mul(.24)).add(seam.mul(.075))))
    .mul(fissureGrain.mul(bareSlope).mul(.23).add(1))
    .mul(mix(vec3(1),vec3(.75,.84,.69),growth.mul(.37)))
    .mul(mix(vec3(1),mix(vec3(.39,.47,.44),vec3(.71,.75,.65),brokenStrata),tideRock.mul(.84)));
  const underwater=float(1).sub(smoothstep(-2.45,-.42,p.y));
  const scanCoordinates=attribute('scanUV','vec2').clamp(0,1);
  const measuredStone=texture(cliffPhoto,scanCoordinates).rgb.dot(vec3(.24,.65,.11));
  const bakedStone=photographic.mul(mix(1,measuredStone.mul(2.4).add(.62).clamp(.68,1.23),
    attribute('scanWeight','float').mul(skylineDetail.mul(.61).add(.25))));
  // A continuous coastal transect: meadow across the ridges, exposed stone on the windward cliff.
  const seaSide=smoothstep(-.33,.44,float(islandZ).sub(p.z).div(islandDepth));
  const cliffRim=smoothstep(.54,.84,shoreRadius);
  const grade=normalWorldGeometry.y.abs();
  const exposedCliff=seaSide.mul(cliffRim).mul(float(1).sub(smoothstep(.42,.76,grade)))
    .mul(smoothstep(.82,3.15,p.y));
  const fell=smoothstep(2.7,5.25,p.y).mul(float(1).sub(sandMask));
  // Vegetation breaks into clusters on ledges, leaving the steepest seaward faces exposed.
  const ledges=smoothstep(.08,.60,grade.add(blocks.mul(.35)).add(bed.mul(.18)));
  const bareRibs=smoothstep(.12,.40,flutes.add(bed.mul(.31)))
    .mul(float(1).sub(smoothstep(.29,.53,grade))).mul(seaSide.mul(.81).add(.19))
    .mul(smoothstep(5,18,p.y));
  const grass=fell.mul(float(1).sub(smoothstep(.21,.63,exposedCliff.sub(ledges.mul(.27)))))
    .mul(float(1).sub(bareRibs.mul(.57)));
  const meadowUV=vec2(p.x.mul(.33).add(bed.mul(.69)),p.z.mul(.30).add(blocks.mul(.14)));
  const meadowDetail=texture(grassPhoto,meadowUV).bias(smoothstep(45,280,distance).mul(2.2)).rgb;
  const folds=attribute('reliefShadow','vec2');
  // Set broad meadow colors from the terrain before layering the photographed grass grain.
  const turfPatch=mx_noise_float(vec3(p.x.mul(.14),p.y.mul(.18),p.z.mul(.12)).add(bed.mul(.82)));
  const sheltered=smoothstep(.01,.16,folds.y).mul(.36);
  const lush=smoothstep(-.30,.31,bed.mul(.85).add(turfPatch.mul(.32)).add(sheltered));
  const exposed=smoothstep(-.07,.35,turfPatch.mul(.68).sub(bed.mul(.56)).add(folds.x.mul(.29)))
    .mul(float(1).sub(smoothstep(.03,.16,folds.y)).mul(.66).add(.34));
  const meadowHue=mix(mix(color('#536741'),color('#3b5238'),lush),color('#696c49'),exposed.mul(.48));
  const canopyClusters=mx_noise_float(p.mul(vec3(1.15,1.43,1.20)).add(turfPatch.mul(.49)));
  const canopyDetail=smoothstep(-.56,.53,canopyClusters.add(blocks.mul(.31)));
  const shrubCover=smoothstep(6.2,12.6,p.y);
  const closeDetail=float(1).sub(smoothstep(34,150,distance));
  // A second, angled projection retains the grass photograph's detail on steep ground.
  const turfUV=vec2(p.x.mul(.46).add(p.z.mul(.21)),p.z.mul(.40).add(p.y.mul(.38)));
  const turfPhoto=texture(grassPhoto,turfUV).bias(smoothstep(22,130,distance).mul(1.5)).rgb;
  const turfValue=turfPhoto.dot(vec3(.24,.65,.11));
  const grassGrain=meadowDetail.dot(vec3(.26,.63,.11)).mul(3.4).add(.58).clamp(.69,1.38);
  const turfGrain=turfValue.mul(4.6).add(.32).clamp(.66,1.48);
  const litter=smoothstep(-.005,.065,turfPhoto.r.sub(turfPhoto.g)).mul(smoothstep(-.38,.26,blocks));
  const leafTint=mix(meadowHue,color('#766e50'),litter.mul(closeDetail).mul(.41));
  const turf=leafTint.mul(mix(1,grassGrain,.78)).mul(mix(1,turfGrain,closeDetail.mul(.61))).mul(mix(.91,1.09,canopyDetail));
  // Low shrub crowns overlap. Dark gaps remain between lobes even under diffuse light.
  const branchCanopy=smoothstep(-.43,.65,canopyClusters.add(grit.mul(.29)).sub(blocks.mul(.21))).toVar();
  const hollows=float(1).sub(smoothstep(.11,.48,branchCanopy));
  const crownColor=mix(color('#485b3b'),mix(color('#576949'),color('#676b49'),exposed.mul(.37)),branchCanopy);
  const shelteredLeaves=mix(crownColor,leafTint,.57).mul(mix(.86,1.06,lush));
  const shrub=shelteredLeaves
    .mul(float(1).sub(hollows.mul(.041))).mul(mix(1,turfGrain,closeDetail.mul(.52)));
  const meadow=mix(turf,shrub,shrubCover).mul(float(1).sub(stormWet.mul(.13)));
  const landPalette=mix(mix(bakedStone,sandstone,.045),meadow,grass);
  const sandGrain=grit.mul(.20).add(blocks.mul(.092)).add(1);
  const groundColor=mix(landPalette,sandstone.mul(sandGrain),sandMask)
    .mul(float(1).sub(moist.mul(.38)));

  stone.emissiveNode=seabedColor(p.xz,shoreTime,stormWet).mul(underwater);
  stone.roughnessNode=mix(mix(projectedRock.roughness.mul(.39).add(.43),.88,grass),.91,sandMask).sub(moist.mul(.32));
  const relief=blocks.mul(.21).add(grit.mul(.073)).sub(flutes.mul(.12)).sub(fissureGrain.mul(.080))
    .sub(fracture.mul(.095)).sub(seam.mul(.054));
  const turfRelief=canopyClusters.mul(.13).add(grit.mul(.031)).add(turfValue.mul(.31).mul(closeDetail));
  const shrubRelief=branchCanopy.mul(.088).sub(hollows.mul(.048))
    .add(grit.mul(.044)).add(turfValue.mul(.34).mul(closeDetail));
  const closeBump=bumpMap(mix(relief,mix(turfRelief,shrubRelief,shrubCover),grass),float(.72));
  stone.normalNode=normalize(mix(normalViewGeometry,
    mix(projectedRock.normal,closeBump,sandMask.mul(.63).add(grass.mul(.35)).add(.32).clamp(0,1)),skylineDetail.mul(.78).add(.22)));
  const land=new THREE.Mesh(terrain,stone);
  scene.add(land);
  const canopy=populateEnvironment(scene,positions,terrain.getAttribute('normal').array,environment,shoreTime,stormWet);
  const {left,right,far,near}=canopy.bounds;
  const shadeUV=vec2(p.x.sub(left).div(right-left),p.z.sub(far).div(near-far)).clamp(0,1);
  const canopyLight=texture(canopy.map,shadeUV).rg;
  const canopyCover=canopyLight.x.mul(.53);
  const cast=mix(.59,.12,stormWet.max(daylight.dusk.mul(.79)).max(daylight.night)).mul(canopyLight.y);
  const shade=canopyCover.add(cast.mul(float(1).sub(canopyLight.x.mul(.54)))).clamp(0,.80);
  const groundLight=mix(vec3(1,1,1),vec3(.34,.49,.53),shade);
  const hillShade=folds.x.mul(mix(.48,.13,stormWet.max(daylight.dusk).max(daylight.night))).add(folds.y.mul(.48)).clamp(0,.72);
  const beachRunup=float(1).sub(smoothstep(.92,1.95,p.y));
  const washedSand=mix(groundColor,color('#577f74'),wash.covered.mul(beachRunup).mul(.24));
  const coastColor=mix(washedSand,color('#deebe3'),wash.foam.mul(beachRunup).max(shoreFoam));
  stone.colorNode=coastColor.mul(groundLight).mul(mix(vec3(1),vec3(.38,.49,.59),hillShade)).mul(float(1).sub(underwater));
  createDock(scene,woodMaps);
  const tower=new THREE.Group();
  const elevation=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,-1,0));
  const samples=[];
  for(let i=0;i<13;i++){
    const angle=i/12*Math.PI*2, radius=i===12?0:3.05;
    elevation.ray.origin.set(lighthouse.x+Math.cos(angle)*radius,90,lighthouse.z+Math.sin(angle)*radius);
    samples.push(elevation.intersectObject(land)[0].point.y);
  }
  const platformY=Math.max(...samples)+.25;
  const foundationDepth=platformY-Math.min(...samples)+1.4;
  tower.position.set(lighthouse.x,platformY,lighthouse.z);
  scene.add(tower);
  function cylinder(a,b,h,y,c,emissive) {
    const m=new THREE.Mesh(new THREE.CylinderGeometry(a,b,h,24),new THREE.MeshStandardMaterial({color:c,emissive:emissive||'#000000',emissiveIntensity:.8}));
    m.position.y=y;tower.add(m);return m;
  }
  const footing=cylinder(3.0,3.45,foundationDepth,-foundationDepth/2,'#675d50');
  const masonry=new THREE.MeshStandardNodeMaterial();
  const granite=projectedSurface(rockMaps,.35,vec3(.16,.28,.21),.62);
  masonry.colorNode=granite.albedo.mul(vec3(1.68,1.65,1.52));
  masonry.roughnessNode=granite.roughness.mul(.25).add(.65);masonry.normalNode=granite.normal;
  footing.material=masonry;
  cylinder(3.1,3.2,.32,-.04,'#9b9280');
  const shaft=cylinder(1.8,2.12,9.2,4.6,'#d9d7bd');
  const plaster=new THREE.MeshStandardNodeMaterial({roughness:.89});
  const runoff=mx_noise_float(positionWorld.mul(vec3(2.8,.27,2.8)));
  plaster.colorNode=mix(color('#c9c6b0'),color('#efe8d3'),smoothstep(-.46,.41,runoff))
    .mul(float(1).sub(float(1).sub(smoothstep(-4.6,-2.5,positionLocal.y)).mul(.18)));
  shaft.material=plaster;
  // A painted band is part of the tower profile and clears the taper at both ends.
  cylinder(1.871,1.957,2.4,6.65,'#9c4532');
  cylinder(2.25,2.25,.28,9.25,'#283039');
  const lantern=cylinder(1.30,1.30,1.53,10.16,'#587079');
  lantern.material.transparent=true;lantern.material.opacity=.26;lantern.material.depthWrite=false;
  const lamp=cylinder(.48,.48,1.23,10.16,'#e5d9ac','#ffc879');
  for(let i=0;i<10;i++){
    const a=i*Math.PI/5;
    const railPost=cylinder(.045,.045,.83,9.76,'#343b39');
    railPost.position.x=2.08*Math.cos(a);railPost.position.z=2.08*Math.sin(a);
    if(i%2===0){
      const mullion=cylinder(.065,.065,1.55,10.16,'#343b39');
      mullion.position.x=1.31*Math.cos(a);mullion.position.z=1.31*Math.sin(a);
    }
  }
  const railMat=new THREE.MeshStandardMaterial({color:'#38403e',roughness:.49,metalness:.29});
  for(const h of [9.78,10.16]){
    const hoop=new THREE.Mesh(new THREE.TorusGeometry(2.08,.038,6,40),railMat);
    hoop.rotation.x=Math.PI/2;hoop.position.y=h;tower.add(hoop);
  }
  cylinder(.25,1.88,1.04,11.36,'#68291d');
  const beamWet=uniform(0), beamPhase=uniform(0);
  const beacon=new THREE.Group();
  beacon.position.y=10.25;tower.add(beacon);
  const beamLength=105, beamWidth=18, beamY=platformY+beacon.position.y;
  const occlusion=beamOcclusionTexture(lighthouse.x,beamY,lighthouse.z,beamLength+3,elevationAt);
  const beamMaterial=new THREE.MeshBasicNodeMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide,
    blending:THREE.AdditiveBlending, fog:false
  });
  const beamUV=uv();
  const range=beamUV.y.mul(beamLength);
  const lateral=beamUV.x.sub(.5).mul(beamWidth);
  const beamRadius=range.mul(.059).add(.44);
  const profile=exp(lateral.div(beamRadius).pow(2).mul(-2.8));
  const falloff=exp(range.mul(-.029)).mul(float(1).sub(smoothstep(72,105,range)));
  const air=mx_noise_float(vec3(range.mul(.064).sub(beamPhase.mul(.19)),lateral.mul(.34),beamPhase.mul(.091)));
  const banks=smoothstep(-.39,.45,air).mul(.82).add(.15);
  const fromLamp=positionWorld.sub(vec3(lighthouse.x,beamY,lighthouse.z));
  const sampleDistance=fromLamp.xz.length().max(.65);
  const heading=fract(atan(fromLamp.z,fromLamp.x).div(Math.PI*2).add(1));
  const terrainHorizon=texture(occlusion,vec2(heading,sampleDistance.div(beamLength+3))).r;
  const beamClearance=fromLamp.y.div(sampleDistance).sub(terrainHorizon);
  const unoccluded=smoothstep(.002,.012,beamClearance);
  beamMaterial.colorNode=mix(color('#ffe2a8'),color('#e6ebf0'),smoothstep(0,65,range));
  beamMaterial.opacityNode=profile.mul(falloff).mul(banks).mul(unoccluded)
    .mul(float(1).sub(daylight.visibility(positionWorld.sub(cameraPosition))).pow(1.7))
    .mul(mix(.013,.097,beamWet).add(daylight.night.mul(.09)));
  for(let i=0;i<6;i++){
    const sheet=new THREE.PlaneGeometry(beamWidth,beamLength).rotateX(Math.PI/2).rotateZ(i*Math.PI/6).translate(0,0,beamLength/2+.85);
    const layer=new THREE.Mesh(sheet,beamMaterial);layer.renderOrder=2;beacon.add(layer);
  }
  return {cullPlants:canopy.cull,beacon,lamp,shoreTime,stormWet,beamWet,beamPhase,terrainHeight,elevationAt,updateSunShadow};
}
export function createSky(scene,dayPhoto,stormPhoto) {
  const flash=uniform(0),time=uniform(0),weather=uniform(0),dusk=uniform(0),night=uniform(0),morning=uniform(0);
  const sun=uniform(new THREE.Vector3(...sunDirection)),moon=new THREE.Vector3(-.34,.40,.85).normalize();
  const solarClear=float(1).sub(smoothstep(...solarCloudLimits,weather));
  const stormPanorama=texture(stormPhoto);
  stormPhoto.mapping=THREE.EquirectangularReflectionMapping;
  const material=new THREE.MeshBasicNodeMaterial({side:THREE.BackSide,depthWrite:false,fog:false});
  const radiance=(d,celestial=true)=>{
  const dAzimuth=(direction,angle)=>vec3(
    direction.x.mul(Math.cos(angle)).sub(direction.z.mul(Math.sin(angle))),
    direction.y,
    direction.z.mul(Math.cos(angle)).add(direction.x.mul(Math.sin(angle))));
  const dayUV=equirectUV(dAzimuth(d,daylightYaw));
  const stormUV=equirectUV(dAzimuth(d,.97));
  // Remove the fixed solar spot from the panorama before drawing the moving sun.
  const originalSun=smoothstep(.982,.998,d.dot(vec3(...sunDirection)));
  const nearbyDay=equirectUV(dAzimuth(normalize(d.add(vec3(.068,.19,.025))),daylightYaw));
  const day=texture(dayPhoto,mix(dayUV,nearbyDay,originalSun)).rgb.mul(1.16);
  const storm=stormPanorama.sample(vec2(stormUV.x.add(time.mul(.00019)).fract(),stormUV.y)).rgb;
  const inbound=mx_noise_float(vec3(d.x.mul(2.73),d.z.mul(2.63).sub(time.mul(.046)),d.y.mul(3.14)));
  const cold=storm.pow(1.13).mul(vec3(.207,.244,.286)).mul(smoothstep(-.53,.43,inbound).mul(.48).add(.62));
  const horizonHeight=smoothstep(-.051,.12,d.y);
  const overcast=smoothstep(.17,.78,weather);
  const stormBuild=smoothstep(1.06,1.88,weather);
  const haze=float(1).sub(horizonHeight).mul(.37);
  const daylight=mix(day,color('#9dbbc9'),haze);
  const sunny=solarClear;
  const facingSun=d.dot(sun).clamp(0,1);
  const rim=float(1).sub(smoothstep(-.014,.49,d.y));
  const afterglow=rim.mul(facingSun.pow(4.4).mul(.74).add(.26)).mul(sunny);
  const cloudLuma=daylight.dot(vec3(.2126,.7152,.0722));
  const cloudRim=smoothstep(.31,.94,cloudLuma).mul(smoothstep(.013,.23,d.y));
  const upperTint=mix(color('#413967'),color('#51458a'),smoothstep(.04,.71,d.y));
  const horizonTint=mix(color('#e73665'),color('#ff751f'),facingSun.pow(6).mul(.81).add(rim.mul(.15)));
  const twilight=mix(daylight.mul(.27).add(upperTint.mul(.48)),horizonTint,afterglow.mul(.87))
    .add(color('#f38d96').mul(cloudRim).mul(rim.mul(.46).add(.22)));
  // Two moving cloud layers are projected onto heights above the horizon. Their shapes and
  // illuminated edges evolve independently as the low sun slips behind them.
  // Soften the projection at grazing angles so distant clouds do not collapse into stripes.
  const plane=d.xz.div(d.y.mul(d.y).add(.016).sqrt());
  const drift=vec2(time.mul(.032),time.mul(-.017));
  const bend=mx_noise_float(vec3(plane.mul(.47),2.31));
  const domain=plane.mul(vec2(1.04,1.93)).add(drift).add(vec2(bend.mul(.74),bend.mul(.92)));
  const broad=mx_noise_float(vec3(domain,.71));
  const wisps=mx_noise_float(vec3(plane.mul(vec2(2.15,5.35)).sub(drift.mul(.53)),1.8));
  const layer=broad.mul(.76).add(wisps.mul(.35));
  const windward=mx_noise_float(vec3(domain.add(sun.xz.mul(.42)),.71));
  const cloudShape=smoothstep(mix(.31,-.21,dusk),.34,layer)
    .mul(smoothstep(.039,.16,d.y)).mul(smoothstep(.12,.44,dusk));
  const rimLight=smoothstep(.01,.49,layer.sub(windward)).mul(facingSun.pow(.78)).mul(sunny);
  const underside=mix(mix(color('#3d2958'),color('#903052'),afterglow.mul(.74)),color('#68769a'),morning.mul(.70));
  const cloudLight=mix(underside,mix(color('#ffc087'),color('#ffe2b1'),morning),rimLight.add(wisps.mul(.17)).clamp(0,1));
  const dayfall=mix(twilight,cloudLight,cloudShape.mul(.88));
  // Drizzle has a high, soft stratus ceiling. A storm lowers and bunches the cloud base.
  // Perspective clouds become an even horizon haze before the planar projection runs out.
  const cloudHeight=smoothstep(.050,.26,d.y);
  const stratus=smoothstep(-.57,.59,broad.mul(.70).add(wisps.mul(.32)));
  const drizzle=mix(color('#899aa4'),mix(color('#96a6ae'),color('#c2ccd0'),stratus),cloudHeight)
    .mul(mix(.94,1.11,horizonHeight));
  const stormCore=smoothstep(-.49,.44,broad.mul(.76).add(inbound.mul(.68)).sub(wisps.mul(.23)));
  // Compress hot spots baked into the storm panorama so none reads as a second sun.
  const stormPhotoDetail=cold.div(cold.dot(vec3(.2126,.7152,.0722)).mul(3.2).add(1));
  const stormDeck=mix(color('#283945'),color('#657986'),stormCore)
    .mul(mix(1,.77,smoothstep(.05,.68,d.y))).add(stormPhotoDetail.mul(.34));
  const billows=mix(color('#475e6b').mul(inbound.mul(.13).add(1)),stormDeck.mul(mix(.81,1.06,stratus)),cloudHeight);
  const rainySky=mix(drizzle,billows,stormBuild).mul(mix(1,.53,dusk));
  const background=mix(mix(daylight,dayfall,dusk.mul(sunny)),rainySky,overcast);
  const nightGradient=mix(color('#192a45'),color('#060d20'),smoothstep(-.08,.59,d.y))
    .mul(mix(1,.48,overcast)).add(rainySky.mul(overcast.mul(.037)));
  if(!celestial)return mix(background,nightGradient,night).mul(flash.mul(.85).add(1));
  const limit=smoothstep(-.001,.0028,d.y);
  const disc=smoothstep(.99959,.99981,facingSun).mul(limit).mul(smoothstep(-.014,.005,sun.y))
    .mul(sunny).mul(float(1).sub(cloudShape.mul(.92)));
  const solarGlow=mix(color('#fff1cd'),color('#ffae50'),dusk)
    .mul(disc.mul(mix(6,8,dusk)).add(facingSun.pow(49).mul(afterglow).mul(dusk.mul(1.37))));
  const moonward=d.dot(vec3(moon.x,moon.y,moon.z)).clamp(0,1);
  const moonDisc=smoothstep(.99962,.99983,moonward);
  const starUV=equirectUV(d).mul(vec2(510,255));
  const starCell=starUV.floor();
  const seed=fract(sin(starCell.dot(vec2(147.71,269.49))).mul(39223.77));
  const starSize=vec2(.23,.27).add(seed.sub(.5).mul(.35));
  const star=float(1).sub(smoothstep(.035,.155,fract(starUV).sub(starSize).length()))
    .mul(smoothstep(.982,.9998,seed)).mul(smoothstep(.025,.23,d.y)).mul(sunny.pow(2));
  const nightSky=nightGradient
    .add(color('#c8e0ff').mul(moonDisc.mul(sunny).mul(1.6).add(moonward.pow(31).mul(.12)).add(star.mul(1.22))));
  return mix(background.add(solarGlow),nightSky,night).mul(flash.mul(.85).add(1));
  };
  const visibility=(delta)=>{
    const length=delta.length();
    const stormHaze=smoothstep(.19,1.84,weather);
    const height=positionWorld.y;
    const marine=float(1).sub(smoothstep(4,48,height));
    const density=mix(.0017,.0059,stormHaze).mul(marine.mul(stormHaze).mul(.29).add(.89));
    return float(1).sub(exp(length.mul(density).pow(2).negate())).mul(.97);
  };
  // All materials see the same sky. Render its diffuse radiance once per frame;
  // keep the sky dome, sun, stars and sharp highlights at native resolution.
  const azimuth=screenUV.x.sub(.5).mul(2*Math.PI),latitude=screenUV.y.sub(.5).mul(Math.PI);
  const direction=vec3(cos(latitude).mul(cos(azimuth)),sin(latitude),cos(latitude).mul(sin(azimuth)));
  // Keep the producer independent of material compilation. A newly visible
  // material can bind the texture without rebuilding the sky pass.
  const atmosphere=new THREE.RenderTarget(1024,512,{type:THREE.HalfFloatType,depthBuffer:false});
  atmosphere.texture.wrapS=THREE.RepeatWrapping;
  const quad=new THREE.QuadMesh(new THREE.NodeMaterial());
  quad.material.fragmentNode=radiance(direction,false);
  const skyLight=d=>texture(atmosphere.texture,equirectUV(d)).rgb;
  function updateLight(renderer){
    const previous=renderer.getRenderTarget();
    renderer.setRenderTarget(atmosphere);
    quad.render(renderer);
    renderer.setRenderTarget(previous);
  }
  const fromCamera=positionWorld.sub(cameraPosition);
  const fogAmount=visibility(fromCamera);
  const fogColor=Fn(()=>{
    const skyColor=vec3(0).toVar();
    If(fogAmount.greaterThan(.009),()=>{skyColor.assign(skyLight(normalize(fromCamera)));});
    return skyColor;
  })();
  scene.fogNode=fog(fogColor,mix(0,fogAmount,smoothstep(.009,.026,fogAmount)));
  material.colorNode=radiance(normalize(positionLocal));
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(375,40,24),material);
  scene.add(mesh);
  const boltPoints=[[137,99,29],[131,81,29],[141,67,28],[129,47,28],[136,36,27],[123,16,26]];
  const branchPoints=[boltPoints[2],[153,57,28],[153,43,27]];
  const bolt=new THREE.Group();
  for(const points of [boltPoints,branchPoints]){
    const path=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)),false,'catmullrom',.06);
    bolt.add(new THREE.Mesh(new THREE.TubeGeometry(path,points.length*2,.19,5,false),
      new THREE.MeshBasicMaterial({color:'#e6f7ff',fog:false})));
  }
  bolt.visible=false;scene.add(bolt);
  return {mesh,flash,time,bolt,weather,dusk,night,morning,sun,moon,radiance:skyLight,updateLight,visibility,solarClear};
}