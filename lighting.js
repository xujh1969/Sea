// World +X is east, -Z is north; compass bearings increase clockwise from north.
function sunVector(bearing,elevation){
  const azimuth=bearing*Math.PI/180, level=Math.cos(elevation);
  return [Math.sin(azimuth)*level,Math.sin(elevation),-Math.cos(azimuth)*level];
}
export const sunDirection=sunVector(224,.662);
export const daylightYaw=1.285+Math.atan2(-.483,.625)-Math.atan2(sunDirection[2],sunDirection[0]);
export const solarCloudLimits=[.20,.77];

// Real seconds, displayed hour, dusk, darkness, sun elevation and compass bearing.
const day=[
  [0,13.5,0,0,.662,224],[85,16.5,0,0,.53,252],
  [108,17.8,.56,0,.21,264],[128,18.55,1,.12,.035,271],
  [143,20.5,.38,.82,-.18,279],[154,23,0,1,-.29,296],
  [171,28.5,0,1,-.29,434],[179,29.5,.52,.63,-.076,444],
  [187,30.10,1,.16,.022,450],[195,31,.69,.02,.103,459],
  [203,33,.12,0,.27,489],[211,37.5,0,0,.662,584]
];

export const sunriseStart=179;
const dayLength=day.at(-1)[0];

export function daylightAt(seconds){
  const time=((seconds%dayLength)+dayLength)%dayLength;
  const next=day.findIndex(frame=>frame[0]>time);
  const a=day[next-1],b=day[next];
  const progress=(time-a[0])/(b[0]-a[0]);
  const eased=progress*progress*(3-2*progress);
  const interpolate=i=>a[i]+(b[i]-a[i])*eased;
  const hour=a[1]+(b[1]-a[1])*progress;
  return {hour,morning:hour>24&&time>=171,dusk:interpolate(2),night:interpolate(3),
    direction:sunVector(interpolate(5),interpolate(4))};
}

// Cycle seconds for a displayed hour. The cycle runs from 13:30 to 13:30 the next day, so hours
// below 13.5 belong to the following morning.
export function secondsAtHour(hour){
  let target=hour;
  if(target<day[0][1])target+=24;
  const last=day.at(-1);
  if(target>=last[1])return last[0];
  for(let i=1;i<day.length;i++){
    const a=day[i-1],b=day[i];
    if(target<=b[1])return a[0]+(b[0]-a[0])*(target-a[1])/(b[1]-a[1]);
  }
  return 0;
}
