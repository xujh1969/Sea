import { float, fract, mix, sin, smoothstep, vec3 } from 'three/tsl';
import { surfaceNoise } from './surface-noise.js';

// Both surfaces use the same shore coordinates, so foam crosses the waterline without a gap.
export function beachWash(p,radius,time,wet){
  const x=p.x,z=p.y;
  const cross=float(1.035).sub(radius).mul(43);
  const drift=surfaceNoise(vec3(x.mul(.09),z.mul(.11),.71));
  const cycle=fract(time.mul(.218).add(drift.mul(.12)).add(x.mul(.002)));
  const surge=smoothstep(.32,.52,cycle).mul(float(1).sub(smoothstep(.55,.96,cycle)));
  const reach=mix(.85,6.7,surge).mul(mix(.91,1.18,wet)).add(drift.mul(1.4));
  const eddies=surfaceNoise(vec3(x.mul(.42).add(drift),z.mul(.62),time.mul(.34)));
  const edge=reach.sub(cross).add(eddies.mul(.84));
  const beach=smoothstep(-12,-4,z);
  const film=smoothstep(-.25,.83,edge).mul(smoothstep(-5.6,-.7,cross));
  const pulse=smoothstep(.05,.23,cycle).mul(float(1).sub(smoothstep(.50,.75,cycle)));
  const crest=mix(-11,5.3,smoothstep(.02,.61,cycle));
  const crestDistance=crest.sub(cross).add(drift.mul(1.8)).add(eddies.mul(.62));
  const breaker=float(1).sub(smoothstep(.22,2.05,crestDistance.abs())).mul(pulse)
    .mul(float(1).sub(smoothstep(-1.2,1.2,cross)).max(film));
  const flow=z.mul(2.3).add(reach.mul(1.37)).sub(time.mul(.38));
  const cells=surfaceNoise(vec3(x.mul(1.41).add(eddies.mul(1.34)),flow.add(drift.mul(2.1)),.91));
  const filaments=float(1).sub(smoothstep(.027,.19,cells.abs())).mul(smoothstep(-.58,.34,eddies.add(drift.mul(.52))).mul(.63).add(.37));
  const patches=smoothstep(-.44,.39,eddies.add(drift.mul(.4)).add(cells.mul(.33)));
  const retreat=smoothstep(.54,.72,cycle).mul(float(1).sub(smoothstep(.84,.995,cycle)));
  const backwash=retreat.mul(smoothstep(-9,-.7,cross)).mul(float(1).sub(smoothstep(.2,6.4,cross)));
  const foam=breaker.mul(patches.mul(.49).add(filaments.mul(.19)).add(.31))
    .add(film.mul(patches.mul(.17).add(filaments.mul(.29))))
    .add(backwash.mul(filaments.mul(.36).add(patches.mul(.14)))).mul(beach).clamp(0,1);
  const damp=smoothstep(-3.1,.85,edge.add(drift.mul(1.1))).mul(beach).mul(smoothstep(-7,-1,cross));
  return {covered:film.mul(beach),foam,damp};
}

// Rock run-up gathers in channels. Foam remains between impacts and stretches as the water drains.
export function rockWash(p,time,wet){
  const bays=surfaceNoise(vec3(p.mul(.145),1.83));
  const channels=surfaceNoise(vec3(p.mul(.51).add(bays.mul(.86)),2.9));
  const phase=time.mul(1.66).sub(p.x.mul(.18)).sub(p.y.mul(.22)).add(bays.mul(2.6));
  const runup=smoothstep(-.42,.94,sin(phase));
  const warp=surfaceNoise(vec3(p.mul(.62).add(channels.mul(.8)),time.mul(.29)));
  const veins=surfaceNoise(vec3(p.x.mul(2.02).add(warp.mul(1.3)),
    p.y.mul(2.32).add(warp.mul(1.7)).sub(time.mul(.54)),.47));
  const flakes=smoothstep(-.07,.41,veins.add(warp.mul(.46))).mul(smoothstep(-.45,.32,channels));
  const churn=smoothstep(-.36,.41,channels.add(warp.mul(.72)).add(bays.mul(.25)));
  const coast=float(1).sub(smoothstep(-11,-1,p.y));
  const reach=runup.mul(wet.mul(1.37).add(.55)).add(channels.mul(.43)).add(.32);
  return {coast,reach,churn,flakes,runup};
}
