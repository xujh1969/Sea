import * as THREE from 'three';
import { attribute, cameraPosition, color, float, mix, mx_noise_float, normalWorldGeometry, normalize, positionWorld, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';
import { coast, coastShape, islandDepth, islandWidth, islandZ } from './ocean.js';
import { sunDirection } from './lighting.js?v=2-start-time';

const {smoothstep:ease,lerp}=THREE.MathUtils;
const angle=-.57;
const radius=coastShape(angle)*1.009;
const anchorX=islandWidth*Math.cos(angle)*radius, anchorZ=islandZ+islandDepth*Math.sin(angle)*radius;
const normalX=coast(anchorX+.2,anchorZ)-coast(anchorX-.2,anchorZ);
const normalZ=coast(anchorX,anchorZ+.2)-coast(anchorX,anchorZ-.2);
const unit=Math.hypot(normalX,normalZ);
const nx=normalX/unit,nz=normalZ/unit;
const tx=-nz,tz=nx;
const impactTime=5.45, waveLife=8.5;

// The curl samples the ocean reflection and must stay outside that reflection pass.
export const breakerSurfaceLayer=3;

export function createHeroWave(scene,mirror,breaker){
  breaker.site.value.set(anchorX,anchorZ);breaker.axis.value.set(nx,nz);
  const columns=34,rows=28,stride=columns+1,vertexCount=(rows+1)*stride;
  const data=new Float32Array(vertexCount*3),blendValues=new Float32Array(vertexCount*2);
  const coords=[],indices=[];
  for(let j=0;j<=rows;j++)for(let i=0;i<=columns;i++){
    coords.push(i/columns,j/rows);
    if(i&&j){const a=j*stride+i;indices.push(a,a-1,a-stride-1,a,a-stride-1,a-stride);}
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(data,3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('breakBlend',new THREE.BufferAttribute(blendValues,2).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2));geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const flow=uniform(0),stormLevel=uniform(0),edgeData=attribute('breakBlend','vec2');
  const p=positionWorld;
  const detail=mx_noise_float(p.mul(vec3(1.45,2.9,1.60)).add(vec3(flow.mul(.36),0,flow.mul(.22))));
  const churn=mx_noise_float(p.mul(vec3(3.96,4.56,3.33)).add(vec3(0,flow.mul(.76),0)));
  const mapped=mirror.sample(mirror.uvNode.add(vec2(detail.mul(.027),churn.mul(.018))).clamp(.009,.991)).rgb;
  const n=normalize(normalWorldGeometry.mul(vec3(1,1,1)).add(vec3(detail.mul(.088),0,churn.mul(.14))));
  const direction=normalize(cameraPosition.sub(p));
  const reflectivity=float(1).sub(n.dot(direction).abs().clamp(0,1)).pow(4).mul(.71).add(.16);
  const lamp=normalize(vec3(...sunDirection).add(direction));
  const sunlight=n.dot(lamp).abs().pow(38).mul(float(1).sub(stormLevel)).mul(.21);
  const crestSuds=edgeData.y.mul(smoothstep(-.43,.53,detail.add(churn.mul(.35))));
  const translucent=mix(color('#0c3946'),color('#315951'),smoothstep(.28,.75,uv().y).mul(.45).mul(float(1).sub(crestSuds)));
  const face=mix(translucent,mapped,reflectivity).add(color('#e6f2eb').mul(sunlight));
  const material=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide});
  material.colorNode=mix(face,color('#dbe9e5'),crestSuds.mul(.90));
  material.opacityNode=edgeData.x.mul(mix(.81,.99,crestSuds));
  const surface=new THREE.Mesh(geometry,material);
  surface.layers.set(breakerSurfaceLayer);
  surface.renderOrder=1.3;surface.frustumCulled=false;surface.visible=false;
  scene.add(surface);
  let start=Infinity,lastEnd=-Infinity,distance=0,rise=0,curl=0,width=0,phase=0,active=false;
  const sectionX=new Float32Array(9),sectionY=new Float32Array(9);
  const contacts=[-7.4,-4.25,-.35,3.31,6.58].map((along,i)=>{
    const baseX=anchorX+tx*along,baseZ=anchorZ+tz*along;
    let land=-14,sea=14;
    for(let pass=0;pass<16;pass++){
      const mid=(land+sea)*.5;
      if(coast(baseX+nx*mid,baseZ+nz*mid)>1.015)sea=mid;
      else land=mid;
    }
    const outward=(land+sea)*.5;
    return {x:baseX+nx*outward,z:baseZ+nz*outward,nX:nx,nZ:nz,
      when:THREE.MathUtils.clamp((24.8-outward)/4.28+(i-2)*.12,4.68,6.16),
      gain:1-.145*Math.abs(i-2),primary:i===2,hit:false};
  });
  function reset(){
    start=Infinity;lastEnd=-Infinity;active=false;surface.visible=false;
    breaker.frame.value.z=0;breaker.curl.value=0;
  }
  function beginFrame(t,storm,x,z,hitRock){
    if(Number.isFinite(start)&&t-start>waveLife){start=Infinity;lastEnd=t;}
    const inRange=Math.hypot(x-anchorX,z-anchorZ)<67;
    if(!Number.isFinite(start)&&inRange&&storm>.64&&t-lastEnd>8.1){
      start=t+.73;
      for(const contact of contacts)contact.hit=false;
    }
    phase=t-start;
    active=phase>=0&&phase<=waveLife;
    surface.visible=false;
    if(!active){breaker.frame.value.z=0;breaker.curl.value=0;return;}
    distance=Math.max(.42,24.8-phase*4.28);
    width=10.8-2.94*ease(phase,4.1,8.08);
    const develops=ease(phase,.1,4.35);
    const falls=1-ease(phase,impactTime-.14,7.99);
    rise=(.85+develops*1.89)*falls*(.74+storm*.27);
    curl=ease(phase,3.46,5.28)*(1-ease(phase,5.38,6.31));
    breaker.frame.value.set(distance,width,rise,phase);breaker.curl.value=curl;
    surface.visible=curl>.035;
    sectionX.set([7.2,4.65,2.65,1.04,-.19-.37*curl,-1.25-1.31*curl,-2.79+.9*curl,-4.55,-6.6]);
    sectionY.set([0,.065,.273,.64,1.0,.63+.264*curl,.20+.207*curl,.055,0]);
    for(const contact of contacts){
      if(contact.hit||phase<contact.when)continue;
      contact.hit=true;
      hitRock(contact,t,(1.11+storm*.54)*contact.gain,contact.primary);
    }
  }
  function liftAcross(s){
    return (1-ease(Math.abs(s),width*.56,width))*(.91+.13*Math.sin(s*.48-phase*.48)+.09*Math.cos(s*.77+phase*.35));
  }
  function advanceAcross(s){
    return Math.sin(s*.29-phase*.84)*1.22+Math.cos(s*.53+phase*.46)*.73+Math.abs(s)*.095;
  }
  function heightAt(x,z){
    if(!active)return 0;
    const dx=x-anchorX,dz=z-anchorZ;
    const along=dx*tx+dz*tz;
    if(Math.abs(along)>width)return 0;
    const depth=dx*nx+dz*nz-distance-advanceAcross(along);
    const extent=lerp(2.23,3.63,ease(depth,-.15,.15));
    return Math.exp(-((depth/extent)**2))*rise*liftAcross(along);
  }
  function draw(t,storm,baseWave){
    if(!surface.visible)return;
    flow.value=t;stormLevel.value=storm;
    for(let i=0;i<=columns;i++){
      const side=(i/columns*2-1)*width;
      const edge=1-ease(Math.abs(side),width*.65,width);
      const lift=liftAcross(side);
      const offset=advanceAcross(side);
      for(let j=0;j<=rows;j++){
        const s=(j/rows)*8,k=Math.min(7,Math.floor(s)),w=s-k,f=j/rows;
        const cross=lerp(sectionX[k],sectionX[k+1],w);
        const height=lerp(sectionY[k],sectionY[k+1],w);
        const d=distance+cross+offset;
        const x=anchorX+nx*d+tx*side,z=anchorZ+nz*d+tz*side;
        const heightAtBase=baseWave(x,z);
        const liftOnWater=heightAt(x,z);
        const index=j*stride+i;
        data[index*3]=x;data[index*3+1]=heightAtBase+.057+Math.max(liftOnWater-.07,height*rise*lift);data[index*3+2]=z;
        const cover=ease(f,.33,.505)*(1-ease(f,.72,.87))*ease(rise,.15,1.1)*edge*ease(curl,.035,.56);
        const crest=ease(f,.34,.487)*(1-ease(f,.59,.80));
        blendValues[index*2]=cover;
        blendValues[index*2+1]=crest*edge*(.11+curl*.70)*ease(rise,.29,1.45);
      }
    }
    geometry.attributes.position.needsUpdate=true;geometry.attributes.breakBlend.needsUpdate=true;
    geometry.computeVertexNormals();
  }
  return {reset,beginFrame,heightAt,draw};
}