// 真实音效清单：放在 sound/ 目录，与 index.html/play.html 同级。
// 首次开启声音（用户手势）后才 fetch + decodeAudioData，避免编码/解码开销影响加载。
const SAMPLES={
  'cannon':'火炮.mp3',       // 主炮齐射 / 舰炮开火
  'shipgun':'舰炮.mp3',      // 己方被命中 / 近距舰炮
  'machinegun':'机枪.mp3',   // 机枪连射
  'missile':'导弹.mp3',      // 导弹发射
  'torpedo':'鱼雷.mp3',      // 鱼雷发射
  'hull':'船体爆炸.mp3',     // 船体爆炸 / 击沉
  'splash':'爆炸水花.mp3',   // 落水 / 撞礁水花
};

export function createMarineAudio(button){
  let context,mix,master,noise,wind,rain,motor,enabled=true,previousBeat=0;
  let buffers=null,loading=null;
  // 每种音效的最小重触发间隔（秒），防止齐射/连射时同一采样叠加成爆音。
  const gap={cannon:.055,shipgun:.075,machinegun:.055,missile:.25,torpedo:.25,hull:.18,splash:.12};
  // 连射武器只取采样起音的一段（秒）。机枪采样前约 50ms 是静音，需留出足够的出声窗口。
  const trim={machinegun:.26,shipgun:.34};
  const lastPlayed=Object.create(null);
  function initSamples(){
    if(loading)return loading;
    // 拉取单个采样；429 限流或瞬时失败时退避重试几次，最终失败才退回合成音。
    async function fetchBuffer(file,attempt=0){
      const response=await fetch(`./sound/${encodeURIComponent(file)}`);
      if(!response.ok){
        if(attempt>=2||response.status!==429&&response.status<500)throw new Error(String(response.status));
        await new Promise(resolve=>setTimeout(resolve,600+600*attempt));
        return fetchBuffer(file,attempt+1);
      }
      return context.decodeAudioData(await response.arrayBuffer());
    }
    loading=Promise.all(Object.entries(SAMPLES).map(async([key,file])=>{
      try{
        buffers[key]=await fetchBuffer(file);
      }catch(error){
        // 单个音效失败不应拖垮整个音频系统，缺的会退回合成音。
        console.warn('[Sea] 音效载入失败：'+file,error);
      }
    }));
    return loading;
  }
  // 播放真实采样，复用现有的混音链（压缩器→master）与空间化参数。
  // 返回调用方是否应跳过合成回退：采样已加载则返回 true（被节流时也返回 true，保持静默），
  // 只有采样未加载才返回 false，让调用方回退到合成音。
  function playSample(name,{volume=1,pan=0,start=0,rate=1,loop=false,cut=false}={}){
    if(!buffers||!buffers[name])return false;
    const now=context.currentTime;
    if(!loop){
      const previous=lastPlayed[name];
      if(previous!==undefined&&now-previous<gap[name])return true;
    }
    lastPlayed[name]=now;
    const source=context.createBufferSource(),gain=context.createGain();
    source.buffer=buffers[name];source.playbackRate.value=rate;source.loop=loop;
    gain.gain.value=volume;
    let tail=gain;
    if(pan){
      const panner=context.createStereoPanner();panner.pan.value=pan;
      gain.connect(panner);tail=panner;
    }
    tail.connect(mix);source.connect(gain);
    const when=start||now;
    source.start(when);
    // 连射武器截短播放：给一个短促的起音而非完整长采样，并做淡出防爆音。
    const limit=cut?trim[name]:0;
    if(limit){
      gain.gain.setValueAtTime(volume,when);
      gain.gain.setValueAtTime(volume,when+Math.max(.01,limit-.06));
      gain.gain.linearRampToValueAtTime(.0001,when+limit);
      source.stop(when+limit+.01);
    }
    return true;
  }
  function start(){
    if(context)return;
    context=new AudioContext();
    buffers=Object.create(null);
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
    initSamples();
  }
  function applyState(){
    if(!context)return;
    if(context.state==='suspended')context.resume();
    master.gain.setTargetAtTime(enabled?.56:0,context.currentTime,.11);
    button.textContent=enabled?'声音开':'声音关';button.setAttribute('aria-pressed',String(enabled));
  }
  // 默认开启声音：浏览器要求首次用户手势后才能启动 AudioContext，
  // 因此在任意首次点击/按键时解锁音频，而不必先去点声音按钮。
  const unlock=()=>{start();applyState();};
  document.addEventListener('pointerdown',unlock,{once:true,passive:true});
  document.addEventListener('keydown',unlock,{once:true});
  button.addEventListener('click',()=>{
    start();
    enabled=!enabled;
    applyState();
  });
  // 雷声用合成的窄带噪声即可；素材里的“船体爆炸”留给真正的击沉/爆炸。
  function thunder(now,storm){
    const boom=context.createBufferSource(),filter=context.createBiquadFilter(),gain=context.createGain();
    boom.buffer=noise;filter.type='lowpass';filter.frequency.value=115;
    gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(.99*storm,now+.15);
    gain.gain.exponentialRampToValueAtTime(.007,now+2.7);
    boom.connect(filter).connect(gain).connect(mix);boom.start(now);
  }
  function update({wet,storm,exposure,speed,beat,sailing=false}){
    if(!enabled||!context)return;
    const now=context.currentTime;
    wind.gain.gain.setTargetAtTime(.13+storm*.42*exposure+speed*.012,now,.18);
    wind.filter.frequency.setTargetAtTime(240+storm*360+speed*9,now,.18);
    rain.gain.gain.setTargetAtTime(wet*(.11+storm*.05),now,.25);
    motor.gain.gain.setTargetAtTime(!sailing&&speed>.2?.036+speed*.005:0,now,.24);
    motor.oscillator.frequency.setTargetAtTime(29+speed*4.9,now,.20);
    if(previousBeat<6.48&&beat>=6.48&&storm>.47)thunder(now,storm);
    previousBeat=beat;
  }
  function waveImpact(distance,force){
    if(!enabled||!context||distance>90)return;
    const now=context.currentTime+distance/343;
    const volume=Math.min(.8,force*10/(distance+17));
    if(playSample('splash',{volume:volume*1.3,start:now,rate:.92+Math.random()*.16}))return;
    const swell=context.createBufferSource(),thump=context.createBiquadFilter(),level=context.createGain();
    swell.buffer=noise;
    thump.type='lowpass';thump.frequency.setValueAtTime(285,now);thump.frequency.exponentialRampToValueAtTime(112,now+.76);
    level.gain.setValueAtTime(.001,now);
    level.gain.linearRampToValueAtTime(volume,now+.049);
    level.gain.exponentialRampToValueAtTime(.006,now+1.21);
    swell.connect(thump).connect(level).connect(mix);swell.start(now);
  }
  // 舰炮/主炮开火：距离延迟+方位声像+按威力调音量，优先用“火炮”采样。
  function cannonReport(distance,bearing,power){
    if(!enabled||!context)return;
    const now=context.currentTime+.018+distance/175;
    const volume=(.56+.39*Math.sqrt(power))/(1+distance/76);
    if(playSample('cannon',{volume:volume*.95,pan:bearing,start:now,rate:.94+Math.random()*.12}))return;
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
  // 船体爆炸 / 击沉：真实“船体爆炸”采样，按距离延迟与衰减。
  function hullExplosion(distance=0,power=1){
    if(!enabled||!context)return;
    const now=context.currentTime+.02+distance/175;
    const volume=(.62+.30*Math.sqrt(power))/(1+distance/82);
    playSample('hull',{volume,start:now,rate:.94+Math.random()*.12});
  }
  // 己方被命中：小音量的船体爆炸，近距、无延迟。
  function impact(power=.42){
    if(!enabled||!context)return;
    playSample('hull',{volume:.42+.18*power,pan:0,rate:1.04+Math.random()*.1});
  }
  // 奖励武器发射音：距离按武器自身（玩家船上）算，基本无延迟。
  // machinegun/shipgun 传 cut=true，只放起音，避免连发时叠成一堵声墙。
  function weapon(name,volume=1,rate=1){
    if(!enabled||!context)return;
    playSample(name,{volume,pan:0,rate,cut:name==='machinegun'||name==='shipgun'});
  }
  return {update,waveImpact,cannonReport,hullExplosion,impact,weapon,
    get ready(){return !!buffers&&Object.keys(buffers).length===Object.keys(SAMPLES).length;}};
}
