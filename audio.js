export function createMarineAudio(button){
  let context,mix,master,noise,wind,rain,motor,enabled=false,previousBeat=0;
  button.addEventListener('click',async()=>{
    if(!context){
      context=new AudioContext();
      noise=context.createBuffer(1,context.sampleRate*3,context.sampleRate);
      const channel=noise.getChannelData(0);
      for(let i=0;i<channel.length;i++)channel[i]=Math.random()*2-1;
      master=context.createGain();master.gain.value=0;master.connect(context.destination);
      mix=context.createDynamicsCompressor();mix.connect(master);
      function atmosphere(type,frequency){
        const source=context.createBufferSource(),filter=context.createBiquadFilter(),gain=context.createGain();
        source.buffer=noise;source.loop=true;filter.type=type;filter.frequency.value=frequency;
        gain.gain.value=0;source.connect(filter).connect(gain).connect(mix);source.start();
        return {gain,filter};
      }
      wind=atmosphere('lowpass',320);rain=atmosphere('highpass',1100);
      const oscillator=context.createOscillator(),filter=context.createBiquadFilter(),gain=context.createGain();
      oscillator.type='triangle';oscillator.frequency.value=32;filter.type='lowpass';filter.frequency.value=122;
      gain.gain.value=0;oscillator.connect(filter).connect(gain).connect(mix);oscillator.start();
      motor={oscillator,gain};
    }
    await context.resume();
    enabled=!enabled;master.gain.setTargetAtTime(enabled?.56:0,context.currentTime,.11);
    button.textContent=enabled?'声音开':'声音关';button.setAttribute('aria-pressed',String(enabled));
  });
  function update({wet,storm,exposure,speed,beat,sailing=false}){
    if(!enabled)return;
    const now=context.currentTime;
    wind.gain.gain.setTargetAtTime(.13+storm*.42*exposure+speed*.012,now,.18);
    wind.filter.frequency.setTargetAtTime(240+storm*360+speed*9,now,.18);
    rain.gain.gain.setTargetAtTime(wet*(.11+storm*.05),now,.25);
    motor.gain.gain.setTargetAtTime(!sailing&&speed>.2?.036+speed*.005:0,now,.24);
    motor.oscillator.frequency.setTargetAtTime(29+speed*4.9,now,.20);
    if(previousBeat<6.48&&beat>=6.48&&storm>.47){
      const boom=context.createBufferSource(),filter=context.createBiquadFilter(),gain=context.createGain();
      boom.buffer=noise;filter.type='lowpass';filter.frequency.value=115;
      gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(.99*storm,now+.15);
      gain.gain.exponentialRampToValueAtTime(.007,now+2.7);
      boom.connect(filter).connect(gain).connect(mix);boom.start(now);
    }
    previousBeat=beat;
  }
  function waveImpact(distance,force){
    if(!enabled||distance>90)return;
    const now=context.currentTime+distance/343;
    const swell=context.createBufferSource(),thump=context.createBiquadFilter(),level=context.createGain();
    swell.buffer=noise;
    thump.type='lowpass';thump.frequency.setValueAtTime(285,now);thump.frequency.exponentialRampToValueAtTime(112,now+.76);
    level.gain.setValueAtTime(.001,now);
    level.gain.linearRampToValueAtTime(Math.min(.8, force*10/(distance+17)),now+.049);
    level.gain.exponentialRampToValueAtTime(.006,now+1.21);
    swell.connect(thump).connect(level).connect(mix);swell.start(now);
  }
  function cannonReport(distance,bearing,power){
    if(!enabled)return;
    const now=context.currentTime+.018+distance/175;
    const volume=(.56+.39*Math.sqrt(power))/(1+distance/76);
    const pan=context.createStereoPanner();
    pan.pan.value=bearing;pan.connect(mix);
    const crack=context.createBufferSource(),filter=context.createBiquadFilter(),front=context.createGain();
    crack.buffer=noise;filter.type='lowpass';
    filter.frequency.setValueAtTime(3050/(1+distance/55),now);
    filter.frequency.exponentialRampToValueAtTime(170,now+.17);
    front.gain.setValueAtTime(volume*1.20,now);
    front.gain.exponentialRampToValueAtTime(.001,now+.44);
    crack.connect(filter).connect(front).connect(pan);crack.start(now,Math.random());crack.stop(now+.45);
    const bass=context.createOscillator(),body=context.createGain();
    bass.type='sine';bass.frequency.setValueAtTime(77+power*14,now);
    bass.frequency.exponentialRampToValueAtTime(37,now+.45);
    body.gain.setValueAtTime(.001,now);
    body.gain.exponentialRampToValueAtTime(volume*.67,now+.036);
    body.gain.exponentialRampToValueAtTime(.001,now+.84);
    bass.connect(body).connect(pan);bass.start(now);bass.stop(now+.86);
    const tail=context.createBufferSource(),distant=context.createBiquadFilter(),echo=context.createGain();
    tail.buffer=noise;distant.type='lowpass';distant.frequency.value=220;
    echo.gain.setValueAtTime(.001,now+.14);
    echo.gain.exponentialRampToValueAtTime(volume*.36,now+.31);
    echo.gain.exponentialRampToValueAtTime(volume*.115,now+.98);
    echo.gain.exponentialRampToValueAtTime(.001,now+2.66);
    tail.connect(distant).connect(echo).connect(pan);tail.start(now+.14);tail.stop(now+2.68);
    tail.onended=()=>pan.disconnect();
  }
  return {update,waveImpact,cannonReport};
}
