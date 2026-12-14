import * as THREE from 'three';
import { Fn, If, atan, color, cos, exp, float, fwidth, mix, modelPosition, normalize, positionLocal, reflector, sin, smoothstep, texture, uniform, varying, vec2, vec3 } from 'three/tsl';

import { surfaceNoise as mx_noise_float, surfaceNoise3 as mx_noise_vec3 } from './surface-noise.js';
import { beachWash,rockWash } from './wash.js';

export const islandZ = -41;
export const islandWidth = 83;
export const islandDepth = 43;
export const lighthouse = {x:65,z:-42};
// Most energy stays in a directional swell train. Short, oblique waves only roughen its shoulders.
export const waves = [
  [.98,.073,.158,1.21], [.52,.094,.239,1.52],
  [.18,-.088,.225,1.48], [.245,.162,.388,1.97],
  [.122,.234,.488,2.28], [.074,-.08,.59,2.45],
  [.069,.331,.679,2.73], [.044,.112,.865,2.98]
];
// Profile of the rocky headlands and coves in elliptical polar coordinates.
const shorelineHarmonics=[[.061,7,.40],[.037,16,1.13],[.022,29,-.42],[.011,53,1.61]];
// Same argument order as the shader, including shore steepening and offshore attenuation.
const transition=(low,high,value)=>THREE.MathUtils.smoothstep(value,low,high);
export function coastShape(angle){
  const rock=transition(-.16,.45,-Math.sin(angle));
  const indent=shorelineHarmonics.reduce((sum,[size,frequency,phase])=>sum+size*Math.sin(angle*frequency+phase),0);
  const cove=transition(.55,.94,Math.sin(angle))*(1-transition(.045,.58,Math.abs(Math.cos(angle)+.28)));
  return 1+.011*Math.sin(angle*5)+indent*rock-.145*cove;
}
export function coast(x,z){
  const qx=x/islandWidth,qz=(z-islandZ)/islandDepth;
  return Math.hypot(qx,qz)/coastShape(Math.atan2(qz,qx));
}
export function coastNode(x,z){
  const point=vec2(x.div(islandWidth),z.sub(islandZ).div(islandDepth));
  const angle=atan(point.y,point.x);
  const rock=smoothstep(-.16,.45,sin(angle).negate());
  let indent=float(0);
  for(const [size,frequency,phase] of shorelineHarmonics)indent=indent.add(sin(angle.mul(frequency).add(phase)).mul(size));
  // Mirror coastShape: terrain, navigation and the water shader share the same cove.
  const cove=smoothstep(.55,.94,sin(angle)).mul(float(1).sub(smoothstep(.045,.58,cos(angle).add(.28).abs())));
  const edge=sin(angle.mul(5)).mul(.011).add(1).add(indent.mul(rock)).sub(cove.mul(.145));
  return point.length().div(edge);
}
export const shelter = (x,z) => {
  const u = THREE.MathUtils.smoothstep(z, -22, 17);
  return 1-.83*u*(1-THREE.MathUtils.smoothstep(Math.abs(x),islandWidth,islandWidth+39));
};
export function waterY(x,z,t,amplitude=1) {
  const first=.033*x+.049*z-.18*t, second=-.057*x+.025*z+.12*t, third=.081*x-.052*z+.144*t;
  let shallow=0;
  if(z<13){
    const radial=Math.hypot(x/islandWidth,(z-islandZ)/islandDepth);
    // Outside this annulus every possible coastShape already yields zero shoaling.
    if(radial>.85&&radial<1.59){
      const distance=coast(x,z);
      shallow=transition(1.006,1.075,distance)*(1-transition(1.14,1.37,distance))*(1-transition(0,13,z));
    }
  }
  const group=.91+.12*Math.sin(.073*x-.045*z-.29*t);
  return amplitude*shelter(x,z)*group*(1+.32*shallow)*waves.reduce((sum,[a,kx,kz,s],i) => {
    const pulse=third+i*1.79;
    const phase=kx*x+kz*z-t*s+.71*Math.sin(first+i*1.13)+.48*Math.sin(second-i*1.57)+.29*Math.sin(pulse*.71);
    const crest=Math.sin(phase);
    const skew=(.20+.29*shallow)*(i<2?1:.54);
    return sum+a*(.85+.23*Math.sin(pulse))*(crest+skew*(crest*crest-.5));
  },0);
}

export function seabedColor(sand,time,wet){
  const sandRadius=coastNode(sand.x,sand.y);
  const sandNoise=mx_noise_float(vec3(sand.mul(.27),.65));
  const grainLight=mx_noise_float(vec3(sand.x.mul(1.61).add(sandNoise.mul(2.8)).sub(time.mul(.24)),sand.y.mul(1.96).add(sandNoise.mul(1.4)),1.67));
  const bands=float(1).sub(smoothstep(.027,.14,grainLight.abs())).mul(smoothstep(-.32,.37,sandNoise));
  const inBay=float(1).sub(smoothstep(1.04,1.51,sandRadius)).mul(smoothstep(-19,7,sand.y));
  return mix(color('#123d49'),mix(color('#607d6c'),color('#a0b19b'),sandNoise.mul(.66).add(.48)),inBay)
    .add(color('#e2d4a2').mul(bands.mul(inBay).mul(float(1).sub(wet)).mul(.18)));
}

// sailing 只决定船体位移/阴影尺度；rich 单独启用 sqrt 扇形、长尾洗流与高频气泡泡沫技法。
export function createOcean({map,bounds},{radiance:skyRadiance,sun,dusk,night,moon,solarClear},outerDepth,sailing=false,rich=false) {
  const outerBounds=uniform(outerDepth.bounds);
  const clock = uniform(0), flash = uniform(0), weather=uniform(0), amplitudeScale=uniform(.43), wet=uniform(0);
  const hull=uniform(new THREE.Vector4());
  const hullWash=uniform(new THREE.Vector4());
  const breaker={
    site:uniform(new THREE.Vector2()), axis:uniform(new THREE.Vector2(1,0)),
    frame:uniform(new THREE.Vector4(0,10,0,0)), curl:uniform(0)
  };
  const meshPosition=positionLocal.add(modelPosition);
  const x = meshPosition.x, z = meshPosition.z;
  const swell = (x,z) => float(1).sub(smoothstep(-22,17,z).mul(.83).mul(float(1).sub(smoothstep(islandWidth,islandWidth+39,x.abs()))));
  const shoreline=coastNode(x,z);
  const shallowApproach=smoothstep(1.006,1.075,shoreline).mul(float(1).sub(smoothstep(1.14,1.37,shoreline))).mul(float(1).sub(smoothstep(0,13,z)));
  const group=sin(x.mul(.073).sub(z.mul(.045)).sub(clock.mul(.29))).mul(.12).add(.91);
  const amplitude=swell(x,z).mul(amplitudeScale).mul(group).mul(shallowApproach.mul(.32).add(1));
  let height=float(0),slopeX=float(0),slopeZ=float(0),crestCurvature=float(0);
  // These phase offsets and their gradients also drive the visible hull response.
  const first=x.mul(.033).add(z.mul(.049)).sub(clock.mul(.18));
  const second=x.mul(-.057).add(z.mul(.025)).add(clock.mul(.12));
  const third=x.mul(.081).sub(z.mul(.052)).add(clock.mul(.144));
  for (const [i,[a,kx,kz,speed]] of waves.entries()) {
    const bendA=first.add(i*1.13), bendB=second.sub(i*1.57);
    const pulse=third.add(i*1.79);
    const weight=sin(pulse).mul(.23).add(.85).mul(a);
    const phase=x.mul(kx).add(z.mul(kz)).sub(clock.mul(speed)).add(sin(bendA).mul(.71)).add(sin(bendB).mul(.48)).add(sin(pulse.mul(.71)).mul(.29));
    const crest=sin(phase);
    const skew=shallowApproach.mul(.29).add(.20).mul(i<2?1:.54);
    const gradient=cos(phase).mul(weight).mul(crest.mul(skew).mul(2).add(1));
    height=height.add(crest.add(crest.mul(crest).sub(.5).mul(skew)).mul(weight));
    crestCurvature=crestCurvature.add(crest.mul(weight).mul((.42*kx+.91*kz)**2));
    slopeX=slopeX.add(gradient.mul(cos(bendA).mul(.71*.033).add(cos(bendB).mul(-.48*.057)).add(cos(pulse.mul(.71)).mul(.29*.71*.081)).add(kx)));
    slopeZ=slopeZ.add(gradient.mul(cos(bendA).mul(.71*.049).add(cos(bendB).mul(.48*.025)).add(cos(pulse.mul(.71)).mul(-.29*.71*.052)).add(kz)));
  }
  const relative=meshPosition.xz.sub(breaker.site);
  const coastNormal=breaker.axis;
  const projected=relative.dot(coastNormal);
  const sideways=relative.dot(vec2(coastNormal.y.negate(),coastNormal.x));
  const phase=breaker.frame.w;
  const around=sin(sideways.mul(.29).sub(phase.mul(.84))).mul(1.22)
    .add(cos(sideways.mul(.53).add(phase.mul(.46))).mul(.73)).add(sideways.abs().mul(.095));
  const d=projected.sub(breaker.frame.x).sub(around);
  const extent=mix(2.23,3.63,smoothstep(-.15,.15,d));
  const wavefront=exp(d.div(extent).pow(2).negate());
  const width=breaker.frame.y;
  const sideCover=float(1).sub(smoothstep(width.mul(.56),width,sideways.abs()));
  const envelope=sin(sideways.mul(.48).sub(phase.mul(.48))).mul(.13)
    .add(cos(sideways.mul(.77).add(phase.mul(.35))).mul(.09)).add(.91);
  const heroLift=wavefront.mul(sideCover).mul(envelope).mul(breaker.frame.z);
  const derivative=heroLift.mul(d).mul(-2).div(extent.mul(extent));
  // Displace the same mesh used by the open sea around the moving hull.
  const underHull=meshPosition.xz.sub(hull.xy);
  const ahead=underHull.dot(hull.zw);
  const across=underHull.dot(vec2(hull.w,hull.z.negate()));
  // The frigate flares quickly at the bow, then carries its beam aft.
  const fan=sailing?float(1).sub(smoothstep(-1,9.8,ahead)).sqrt()
    :rich?float(1).sub(smoothstep(-.4,3.8,ahead)).sqrt():float(1).sub(smoothstep(-4.1,3.7,ahead));
  const ridge=mix(sailing?.58:rich?.26:.19,sailing?3.02:rich?2.8:2.58,fan).add(hullWash.x.mul(.22).mul(fan));
  const widthWash=mix(.72,1.46,fan);
  const crossWash=across.abs().sub(ridge).div(widthWash);
  const envelopeWash=sailing?smoothstep(-9,-1,ahead).mul(float(1).sub(smoothstep(8,10,ahead)))
    :rich?smoothstep(-6,-1.4,ahead).mul(float(1).sub(smoothstep(3.6,5,ahead)))
    :smoothstep(-4.5,-1.4,ahead).mul(float(1).sub(smoothstep(2.84,4.35,ahead)));
  const crestEnergy=mix(hullWash.z,hullWash.w,smoothstep(-.36,.36,across));
  const strengthWash=hullWash.x.mul(.23).add(hullWash.y.mul(.44)).add(crestEnergy.mul(.31));
  const push=exp(crossWash.pow(2).negate()).mul(envelopeWash);
  const hullLift=push.mul(strengthWash);
  const crossSlope=crossWash.mul(across.sign()).mul(-2).div(widthWash).mul(hullLift);
  const combinedHeight=height.mul(amplitude).add(heroLift).add(hullLift);
  const mat=new THREE.MeshBasicNodeMaterial({transparent:true,fog:false});
  mat.positionNode=vec3(positionLocal.x,combinedHeight,positionLocal.z);
  const p = varying(meshPosition.xz);
  const h=varying(combinedHeight);
  const breakerWhite=varying(heroLift.mul(breaker.curl).mul(smoothstep(-2.8,-.5,d)).mul(float(1).sub(smoothstep(.15,1.65,d))));
  const n0=varying(vec2(slopeX,slopeZ).mul(amplitude).add(coastNormal.mul(derivative))
    .add(vec2(hull.w,hull.z.negate()).mul(crossSlope))); 
  const boatRise=varying(push);
  const boatCross=varying(crossWash);
  const boatAhead=varying(ahead);
  const bend=varying(crestCurvature.mul(amplitude));
  const r=varying(shoreline);
  const nearRock=varying(shallowApproach);
  // The two bands drift in different directions. A broad gust field breaks up their alignment.
  const drift=vec3(p.x.mul(.071).sub(clock.mul(.069)),p.y.mul(.091),.34);
  const gust=mx_noise_float(drift);
  const q=vec2(p.x.mul(.94).add(p.y.mul(.34)),p.y.mul(.94).sub(p.x.mul(.34)));
  const warp=gust.mul(2.8);
  const swellNoise=mx_noise_float(vec3(q.x.mul(.52).add(warp),q.y.mul(.93).sub(clock.mul(.41)),1.72));
  const crossWind=mx_noise_float(vec3(q.x.mul(1.63).add(clock.mul(.64)),q.y.mul(.62).sub(warp),4.7));
  const chop=mx_noise_float(vec3(q.x.mul(2.86).sub(clock.mul(1.13)),q.y.mul(4.75).add(warp),.94));
  const strengths=mix(.62,1.17,smoothstep(0,2,weather));
  const detailX=swellNoise.mul(.123).add(chop.mul(.053)).mul(strengths);
  const detailZ=crossWind.mul(.117).sub(chop.mul(.049)).mul(strengths);
  const normal=normalize(vec3(n0.x.negate().add(detailX),1,n0.y.negate().add(detailZ)));
  const eye = uniform(new THREE.Vector3());
  const toEye=eye.sub(vec3(p.x,h,p.y));
  const ray=normalize(toEye);
  const fresnel = float(1).sub(normal.dot(ray).clamp(0,1)).pow(5);
  const moonDirection=vec3(moon.x,moon.y,moon.z);
  const halfDirection=normalize(sun.add(ray));
  const spec=normal.dot(halfDirection).clamp(0,1);
  const shallow = float(1).sub(smoothstep(.99,1.72,r)).mul(smoothstep(-25,11,p.y));
  const solarVisibility=smoothstep(.001,.036,sun.y);
  const sunlight=solarClear.mul(float(1).sub(night)).mul(solarVisibility);
  const sandy=Fn(()=>{
    const result=vec3(0).toVar();
    If(shallow.greaterThan(0),()=>{
      const bottom=mx_noise_float(vec3(p.mul(.24),.8));
      const cellLight=mx_noise_float(vec3(p.x.mul(1.61).add(bottom.mul(2.4)).sub(clock.mul(.22)),p.y.mul(1.96).add(bottom.mul(1.8)),1.31));
      const caustic=float(1).sub(smoothstep(.018,.14,cellLight.abs())).mul(smoothstep(-.21,.34,bottom));
      result.assign(mix(color('#21685d'),color('#70a892'),bottom.mul(.54).add(.52)).add(color('#dad6a7').mul(caustic.mul(shallow).mul(sunlight).mul(.093))));
    });
    return result;
  })();
  const mirror=reflector({resolutionScale:.50,bounces:false,samples:0,generateMipmaps:true});
  mirror.target.rotation.x=-Math.PI/2;
  const nearHorizon=float(1).sub(smoothstep(.035,.27,ray.y.abs()));
  const range=toEye.length();
  const roughWater=smoothstep(.08,1.86,weather);
  // Larger waves shear the image vertically; unresolved ripples broaden the reflected light.
  const distortion=vec2(detailX.mul(.194).sub(n0.x.mul(.087)),detailZ.mul(.302).sub(n0.y.mul(.139)))
    .mul(mix(.90,1.52,roughWater)).mul(mix(1,.73,nearHorizon));
  const reflectionUV=mirror.uvNode.add(distortion).toVar();
  const distantReflection=smoothstep(11,82,range).toVar();
  const reflectionBlur=mix(.28,1.40,roughWater).add(nearHorizon.mul(.86))
    .add(distantReflection.mul(1.79));
  const capture=mirror.sample(reflectionUV.clamp(.004,.996)).bias(reflectionBlur).rgb;
  const edge=reflectionUV.min(float(1).sub(reflectionUV));
  const inside=smoothstep(.003,.075,edge.x.min(edge.y));
  const extent2=toEye.x.abs().max(toEye.z.abs());
  const mist=wet.mul(.87);
  const distanceHaze=smoothstep(mix(104,43,mist),mix(303,164,mist),range);
  const meshEdge=smoothstep(203,274,extent2);
  const skyMatch=distanceHaze.mul(nearHorizon.mul(.68).add(.32)).max(meshEdge);
  const edgeFade=float(1).sub(smoothstep(243,284,extent2));
  // A rough surface gathers sky beyond the planar sample. Coverage depends on angle
  // and roughness, so equally dark land and sky pixels are treated the same.
  const reflectedRay=ray.negate().reflect(normal).toVar();
  const skyDirection=normalize(mix(vec3(reflectedRay.x,reflectedRay.y.max(.004),reflectedRay.z),ray.negate(),skyMatch)).toVar();
  const skyFill=skyRadiance(skyDirection,false).toVar();
  const captureWeight=inside.mul(float(1).sub(distantReflection.mul(mix(.24,.46,roughWater))));
  const reflected=mix(skyFill,capture,captureWeight);
  const reflection=mix(.0204,.94,fresnel).mul(mix(.98,.81,roughWater));
  const neutral=mix(color('#062d3e'),sandy,shallow).mul(mix(1,.13,night));
  // Thin, drifting microfacets break a broad solar reflection into short glints.
  const facetDomain=vec3(q.x.mul(16.2).add(warp).sub(clock.mul(1.12)),q.y.mul(11.4).add(warp.mul(.74)),clock.mul(.48));
  const facets=mx_noise_vec3(facetDomain);
  const sparklingNormal=normalize(normal.add(vec3(facets.x.mul(1.11),facets.y.mul(.16),facets.z.mul(1.12))));
  const solarDot=sparklingNormal.dot(halfDirection).clamp(0,1);
  const lobe=smoothstep(.969,.9997,solarDot).pow(2.7);
  const downSun=normalize(vec3(toEye.x.negate(),.001,toEye.z.negate())).dot(normalize(vec3(sun.x,0,sun.z)));
  const sunPath=smoothstep(.05,.95,downSun);
  const glintPatch=smoothstep(-.12,.43,gust.add(swellNoise.mul(.37))).mul(.72).add(.28);
  // Average unresolved solar facets into a softer sheen at grazing angles.
  const footprint=fwidth(q.x).max(fwidth(q.y));
  const resolved=float(1).sub(smoothstep(.027,.105,footprint));
  const twinkle=mix(spec.pow(34).mul(.16),lobe,resolved).mul(glintPatch).mul(float(1).sub(smoothstep(65,158,toEye.length())));
  const sunlitSurface=sunlight;
  const moonGlitter=sparklingNormal.dot(normalize(moonDirection.add(ray))).clamp(0,1).pow(66)
    .mul(night).mul(float(1).sub(smoothstep(.18,1.74,weather)));
  const sunScintillation=twinkle.mul(sunlitSurface).mul(mix(.10,2.28,sunPath));
  const sunSheen=spec.pow(22).mul(sunlitSurface).mul(sunPath).mul(.13);
  const sunsetPath=sunPath.pow(4).mul(mix(.19,.86,spec.pow(28))).mul(sunlitSurface).mul(dusk);
  const slopeLight=n0.dot(vec2(.46,-.36)).clamp(-.33,.33).add(1);
  // Light transmitted through the thin crest is strongest looking into the sun.
  const transmissionGlow=smoothstep(.08,.95,h).mul(smoothstep(.012,.16,bend))
    .mul(sunlight).mul(sunPath.mul(.72).add(.28)).mul(float(1).sub(fresnel));
  const lit=mix(neutral.mul(slopeLight),reflected.mul(.93),reflection)
    .add(vec3(.013,.145,.121).mul(transmissionGlow))
    .add(mix(color('#fff0c7'),color('#ff993f'),dusk).mul(sunScintillation.add(sunSheen)))
    .add(color('#ff8e28').mul(sunsetPath.mul(1.45)))
    .add(color('#b5d8ff').mul(moonGlitter.mul(.27)))
    .add(color('#ffe2a6').mul(spec.pow(127).mul(sunlight.mul(.63)).add(spec.pow(366).mul(sunlight.mul(1.45)))))
    .add(color('#859da8').mul(spec.pow(18).mul(.15).mul(sunlight)));
  // Small surface flecks belong within the summit band. The spilling lip is separate geometry.
  const axialSlope=n0.dot(vec2(.42,.91));
  const feather=fwidth(axialSlope).mul(.65).clamp(.016,.085);
  const summit=float(1).sub(smoothstep(feather,feather.add(.10),axialSlope.abs()));
  const exposure=smoothstep(-.27,.43,gust.add(swellNoise.mul(.34)));
  const cap=summit.mul(smoothstep(.58,1.25,h)).mul(smoothstep(.045,.19,bend))
    .mul(mix(.59,1,exposure)).mul(smoothstep(.83,1.91,weather));
  const nearBreak=summit.mul(smoothstep(.24,.84,h)).mul(nearRock).mul(exposure);
  const holes=mx_noise_float(vec3(q.x.mul(1.87).add(crossWind.mul(.91)).sub(clock.mul(.58)),q.y.mul(2.73).add(gust),3.42));
  const froth=smoothstep(-.58,.39,holes).mul(.61).add(.39);
  const white=cap.mul(.44).add(nearBreak.mul(.36)).add(breakerWhite.mul(.29)).mul(froth).clamp(0,.79);
  const bubbleField=mx_noise_float(vec3(q.x.mul(4.3).add(holes),q.y.mul(7.6).sub(clock.mul(.89)),.82));
  const film=smoothstep(-.36,.24,bubbleField.add(holes.mul(.52)));
  const crestTint=mix(color('#8da9a8'),color('#e2ebe5'),film);
  // A hull and a low pier occlude skylight locally; include their shadow in the transmitted shallow-water light.
  const hullDelta=p.sub(hull.xy);
  const longitudinal=hullDelta.dot(hull.zw);
  const transverse=hullDelta.dot(vec2(hull.w,hull.z.negate()));
  const beam=sailing?mix(2.24,.82,smoothstep(3,9.4,longitudinal)):mix(1.30,.45,smoothstep(.15,3.3,longitudinal));
  const hullDistance=vec2(transverse.div(beam),longitudinal.div(sailing?9.38:3.15)).length();
  const hullShade=float(1).sub(smoothstep(.62,1.52,hullDistance));
  const pierDistance=p.sub(vec2(14.6,5.35)).abs().sub(vec2(2.92,5.38)).max(0).length();
  const pierShade=float(1).sub(smoothstep(.04,1.27,pierDistance));
  const contact=hullShade.max(pierShade).mul(mix(.60,.38,wet));
  const beachRadius=vec2(p.x.div(islandWidth),p.y.sub(islandZ).div(islandDepth)).length();
  // Outside the swash envelope both masks are exactly zero.
  const beach=Fn(()=>{
    const result=vec2(0).toVar();
    If(p.y.greaterThan(-12).and(beachRadius.lessThan(1.5)),()=>{
      const wash=beachWash(p,beachRadius,clock,wet);
      result.assign(vec2(wash.covered,wash.foam));
    });
    return result;
  })();
  const wash={covered:beach.x,foam:beach.y};
  // Foam at the moving intersection is strongest over shallow rock. Its broken wake extends into deeper water.
  const seaCoordinates=vec2(p.x.sub(bounds.left).div(bounds.right-bounds.left),p.y.sub(bounds.far).div(bounds.near-bounds.far));
  const sampleEdge=seaCoordinates.min(float(1).sub(seaCoordinates));
  const insideBathymetry=smoothstep(0,.024,sampleEdge.x.min(sampleEdge.y));
  const mainGround=mix(-8.5,texture(map,seaCoordinates.clamp(0,1)).r,insideBathymetry);
  const outerUV=p.sub(outerBounds.xy).div(outerBounds.z);
  const outerEdge=outerUV.min(float(1).sub(outerUV));
  const nearOuter=outerBounds.w.mul(smoothstep(.01,.055,outerEdge.x.min(outerEdge.y))).toVar();
  const ground=mix(mainGround,texture(outerDepth.map,outerUV.clamp(0,1)).r,nearOuter);
  const depth=h.sub(ground);
  const spray=Fn(()=>{
    const result=vec3(0).toVar();
    If(depth.lessThan(7.3).and(r.lessThan(1.24).or(nearOuter.greaterThan(0))),()=>{
      const surf=rockWash(p,clock,wet);
      result.assign(vec3(surf.churn,surf.flakes,surf.runup));
    });
    return result;
  })();
  const rockSurf={coast:float(1).sub(smoothstep(-11,-1,p.y)),churn:spray.x,flakes:spray.y,runup:spray.z};
  const apron=float(1).sub(smoothstep(1.055,1.24,r));
  const rockyCoast=rockSurf.coast.mul(apron).max(nearOuter);
  const foot=rockyCoast.mul(float(1).sub(smoothstep(.27,3.7,depth.add(swellNoise.mul(.44)))));
  const backflow=rockyCoast
    .mul(smoothstep(.25,1.34,depth)).mul(float(1).sub(smoothstep(1.31,7.3,depth)))
    .mul(rockSurf.churn.mul(.82).add(.18));
  const force=mix(.43,.92,smoothstep(.16,1.85,weather));
  const rockFoam=foot.mul(rockSurf.churn.mul(.46).add(rockSurf.flakes.mul(.57)).add(.05))
    .mul(rockSurf.runup.mul(.72).add(.28)).add(backflow.mul(rockSurf.flakes.mul(.20))).mul(force).clamp(0,.83);
  const aerated=mix(lit,color('#2b7b7b'),backflow.mul(force).mul(.47));
  const seaFoam=mix(aerated,crestTint,white.mul(mix(.53,1,film)));
  // Only shade spray on the displaced strip, keeping the open sea free of extra noise samples.
  const hullFoam=Fn(()=>{
    const result=float(0).toVar();
    If(boatRise.greaterThan(.001).and(hullWash.x.greaterThan(.001)),()=>{
      const churn=mx_noise_float(vec3(boatAhead.mul(4.45).add(clock.mul(5.6)),boatCross.mul(3.8).add(swellNoise.mul(.9)),3.21));
      const bubbles=(sailing||rich)?mx_noise_float(vec3(p.x.mul(18).add(holes),p.y.mul(21).add(chop),clock.mul(.8))):float(0);
      const whiteWater=smoothstep(-.20,.58,churn.add(chop.mul(.58)).add(bubbles.mul(.86)));
      result.assign(boatRise.mul(whiteWater)
        .mul(smoothstep(.029,.43,hullWash.x.mul(.49).add(hullWash.y.mul(.67))))
        .mul(smoothstep(sailing?-7:rich?-5.2:-3.7,.24,boatAhead)).mul(rich?.90:.72));
    });
    return result;
  })();
  const swashColor=mix(mix(seaFoam,color('#5e9584'),wash.covered.mul(.19)),mix(color('#dbe9e2'),color('#536578'),night),wash.foam.max(rockFoam).max(hullFoam));
  const nearby=swashColor.mul(float(1).sub(contact)).mul(flash.mul(.75).add(1));
  // Use exactly the same sky radiance at a given viewing direction on both sides of the horizon.
  mat.colorNode=mix(nearby,skyFill,skyMatch);

  // Rocky slopes meet the water closely. Let the sand retain its wider translucent edge.
  const transitionZone=mix(smoothstep(.045,.67,depth.add(swellNoise.mul(.105))),
    smoothstep(-.08,.27,depth),rockyCoast);
  // Transmitted bottom light travels farther at low viewing angles or through turbid storm water.
  const column=h.sub(ground.max(-2.65)).max(.02);
  const pathLength=column.div(normal.dot(ray).clamp(.23,1));
  const transmission=exp(pathLength.mul(mix(-.19,-.82,smoothstep(.12,1.85,weather))));
  const opacity=float(1).sub(shallow.mul(transmission).mul(float(1).sub(fresnel)));
  mat.opacityNode=mix(opacity,1,contact.max(wash.covered.mul(.32).add(wash.foam.max(rockFoam).mul(.56)))).mul(transitionZone).mul(edgeFade);
  // Recycle a window of metre-scale tiles around the camera. Wave phase remains in world coordinates.
  const mesh=new THREE.Group(), tileSize=68, tileRadius=4;
  const nearGeometry=new THREE.PlaneGeometry(tileSize,tileSize,68,68).rotateX(-Math.PI/2);
  const farGeometry=new THREE.PlaneGeometry(tileSize,tileSize,17,17).rotateX(-Math.PI/2);
  for(const geometry of [nearGeometry,farGeometry]){
    geometry.computeBoundingSphere();geometry.boundingSphere.radius+=6;
  }
  for(let tz=-tileRadius;tz<=tileRadius;tz++)for(let tx=-tileRadius;tx<=tileRadius;tx++){
    const geometry=Math.max(Math.abs(tx),Math.abs(tz))===tileRadius?farGeometry:nearGeometry;
    const tile=new THREE.Mesh(geometry,mat);tile.renderOrder=1;
    tile.position.set(tx*tileSize,0,tz*tileSize);
    mesh.add(tile);
  }
  function followCamera(camera){
    mesh.position.set(Math.round(camera.x/tileSize)*tileSize,0,Math.round(camera.z/tileSize)*tileSize);
  }
  const floorMaterial=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false});
  floorMaterial.colorNode=seabedColor(positionLocal.xz,clock,wet);
  floorMaterial.opacityNode=float(1).sub(smoothstep(1.44,1.94,coastNode(positionLocal.x,positionLocal.z)));
  // The bottom is fully transparent beyond 1.94 times the maximum coast radius.
  const seabed=new THREE.Mesh(new THREE.PlaneGeometry(islandWidth*4.6,islandDepth*4.6)
    .rotateX(-Math.PI/2).translate(0,0,islandZ),floorMaterial);
  seabed.position.y=-2.65;seabed.renderOrder=.3;
  return {mesh,followCamera,hull,hullWash,breaker,reflectionSource:mirror,mirror:mirror.target,bottom:seabed,clock,flash,eye,weather,amplitude:amplitudeScale,wet};
}