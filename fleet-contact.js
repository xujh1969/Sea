// All dimensions are the encounter's approximate waterline extents in scene units.
const hulls=[
  {length:8.7,beam:2.20,mass:3.4,large:true},
  {length:4.7,beam:1.26,mass:1,large:false},
  {length:6.7,beam:1.76,mass:2.2,large:false},
  {length:9.3,beam:2.42,mass:3.8,large:true}
];

export function hullOverlap(a,b){
  const dx=b.x-a.x,dz=b.z-a.z,ha=hulls[a.index],hb=hulls[b.index];
  if(dx*dx+dz*dz>(ha.length+hb.length+1)**2)return 0;
  const sa=Math.sin(a.yaw),ca=Math.cos(a.yaw),sb=Math.sin(b.yaw),cb=Math.cos(b.yaw);
  const parallel=Math.abs(sa*sb+ca*cb),across=Math.abs(sa*cb-ca*sb);
  const depth=Math.min(
    ha.length+hb.length*parallel+hb.beam*across-Math.abs(dx*sa+dz*ca),
    ha.beam+hb.length*across+hb.beam*parallel-Math.abs(dx*ca-dz*sa),
    hb.length+ha.length*parallel+ha.beam*across-Math.abs(dx*sb+dz*cb),
    hb.beam+ha.length*across+ha.beam*parallel-Math.abs(dx*cb-dz*sb)
  );
  return Math.max(0,depth);
}

export function ramLosses(a,b,dx,dz){
  const sx=b.x-a.x,sz=b.z-a.z,span=Math.hypot(sx,sz);
  if(span<.001)return null;
  const nx=sx/span,nz=sz/span;
  const aSpeed=dx*nx+dz*nz,bSpeed=-b.dx*nx-b.dz*nz;
  const closing=aSpeed+bSpeed;
  if(closing<1.6)return null;
  const ha=hulls[a.index],hb=hulls[b.index];
  const impact=3+(closing-1.6)*3;
  let lossA=impact*Math.sqrt(hb.mass/ha.mass),lossB=impact*Math.sqrt(ha.mass/hb.mass);
  if(closing>=5.25){
    if(ha.large&&b.index===1&&aSpeed>4.1)lossB=100;
    if(hb.large&&a.index===1&&bSpeed>4.1)lossA=100;
  }
  return {lossA:Math.min(100,lossA),lossB:Math.min(100,lossB)};
}
