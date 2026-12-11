"use strict";
globalThis.StudioAudio = (() => {
  let ctx, gain, active = [], capture = null;
  let workletReady;
  let monitorLevel = 0;
  let inputLevel = 1;
  let inputLease = null;
  async function resume(){
    if(ctx.state==='running')return ctx;
    let timeout;
    try{
      await Promise.race([ctx.resume(),new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(Error('浏览器暂停了声音。请回到当前页面，点原按钮重新开始。')),4500);
      })]);
      return ctx;
    }finally{clearTimeout(timeout);}
  }
  function open(){
    if (!ctx || ctx.state === 'closed') {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if(!Audio)throw Error('当前浏览器无法播放考核音频。请用 Safari 或 Chrome 打开。');
      ctx = new Audio({latencyHint:'interactive'});
      workletReady=null;
      gain = ctx.createGain(); gain.gain.value = .75; gain.connect(ctx.destination);
    }
    // Start a silent frame during the tap itself, before waiting for microphone permission.
    const unlock=ctx.createBufferSource();
    unlock.buffer=ctx.createBuffer(1,1,ctx.sampleRate);
    unlock.connect(ctx.destination);unlock.onended=()=>unlock.disconnect();unlock.start();
    return resume();
  }
  function volume(v){ if(gain) gain.gain.setTargetAtTime(v,ctx.currentTime,.015); }
  function monitorVolume(level){
    monitorLevel = Number.isFinite(level) ? Math.max(0, Math.min(2, level)) : 0;
    if(capture) capture.monitor.gain.setTargetAtTime(monitorLevel, ctx.currentTime, .008);
  }
  function inputGain(level){
    inputLevel = [1, 2, 4].includes(level) ? level : 1;
    if(capture) capture.preamp.gain.setTargetAtTime(inputLevel, ctx.currentTime, .012);
  }
  async function requestInput(audio, signal){
    const cancelled = () => new DOMException('已取消', 'AbortError');
    if(signal?.aborted) throw cancelled();
    if(inputLease) throw Error('麦克风正在使用中，请先结束当前试麦或录唱。');
    const stream = await navigator.mediaDevices.getUserMedia({audio, video:false});
    if(signal?.aborted || inputLease){
      for(const track of stream.getTracks()) track.stop();
      if(signal?.aborted) throw cancelled();
      throw Error('麦克风正在使用中，请先结束当前试麦或录唱。');
    }
    const lease = {stream, signal, onAbort:() => releaseInput(stream)};
    inputLease = lease;
    signal?.addEventListener('abort', lease.onAbort, {once:true});
    // Select duplex after permission: on iOS the input/output route can
    // change when the capture track opens (WebKit issue 282939).
    try{
      const session = navigator.audioSession;
      if(typeof session?.type === 'string' && session.type !== 'play-and-record'){
        const previous = session.type;
        session.type = 'play-and-record';
        lease.session = session;
        lease.previous = previous;
      }
    }catch{} // Browsers can manage routing entirely at the system level.
    return stream;
  }
  function releaseInput(stream){
    if(!stream) return;
    if(capture?.stream === stream) disconnectCapture(capture);
    for(const track of stream.getTracks()){track.onended=null;track.stop();}
    const lease = inputLease;
    if(lease?.stream !== stream) return;
    inputLease = null;
    lease.signal?.removeEventListener('abort', lease.onAbort);
    try{
      if(lease.session?.type === 'play-and-record'){
        try{ if(lease.previous === 'auto') lease.session.type = 'playback'; }
        finally{ lease.session.type = lease.previous; }
      }
    }catch{}
  }
  function play(audio,when,start,end,level=1,direct=false){
    if(!audio||end<=start||start>=audio.duration)return;
    const src=ctx.createBufferSource(), fader=ctx.createGain();
    fader.gain.value=level;src.buffer=audio;src.connect(fader);fader.connect(direct?ctx.destination:gain);
    const n=Math.min(end-start,audio.duration-start);
    if(n>.016){fader.gain.setTargetAtTime(0,when+n-.012,.003);}
    src.start(when,Math.max(0,start),n);active.push(src);
    src.onended=()=>{src.disconnect();fader.disconnect();active=active.filter(a=>a!==src);};
  }
  function click(when,accent){
    const osc=ctx.createOscillator(), g=ctx.createGain();
    osc.frequency.value=accent?1120:840;g.gain.setValueAtTime(.0001,when);g.gain.exponentialRampToValueAtTime(.13,when+.004);g.gain.exponentialRampToValueAtTime(.0001,when+.065);
    osc.connect(g);g.connect(ctx.destination);osc.start(when);osc.stop(when+.07);active.push(osc);
    osc.onended=()=>{osc.disconnect();g.disconnect();active=active.filter(a=>a!==osc);};
  }
  function pitch(when,midi,duration=.72){
    const tone=ctx.createOscillator(),envelope=ctx.createGain();
    tone.type='triangle';tone.frequency.value=440*Math.pow(2,(midi-69)/12);
    envelope.gain.setValueAtTime(0,when);envelope.gain.linearRampToValueAtTime(.18,when+.022);
    envelope.gain.setValueAtTime(.18,when+duration-.07);envelope.gain.linearRampToValueAtTime(0,when+duration);
    tone.connect(envelope);envelope.connect(ctx.destination);tone.start(when);tone.stop(when+duration);active.push(tone);
    tone.onended=()=>{tone.disconnect();envelope.disconnect();active=active.filter(a=>a!==tone);};
  }
  function stop(){for(const node of active.splice(0)){try{node.stop();}catch{}}}
  const workletCode=`
  class MicCapture extends AudioWorkletProcessor {
    constructor(){super();this.buffer=new Float32Array(1024);this.used=0;this.start=0;}
    process(inputs){const input=inputs[0]?.[0];if(!input)return true;
      let offset=0;while(offset<input.length){
        if(!this.used)this.start=(currentFrame+offset)/sampleRate;
        const n=Math.min(input.length-offset,1024-this.used);
        this.buffer.set(input.subarray(offset,offset+n),this.used);this.used+=n;offset+=n;
        if(this.used===1024){this.port.postMessage({at:this.start,data:this.buffer},[this.buffer.buffer]);this.buffer=new Float32Array(1024);this.used=0;}
      }return true;
    }
  }registerProcessor('s1-mic-capture',MicCapture);`;
  async function attach(stream,onChunk,onLost,signal){
    if(ctx.state !== 'running') await resume();
    if(signal?.aborted) throw new DOMException('已取消','AbortError');
    const input=ctx.createMediaStreamSource(stream);
    let node;
    if(ctx.audioWorklet){
      try{
        if(!workletReady){
          const u=URL.createObjectURL(new Blob([workletCode],{type:'text/javascript'}));
          workletReady=ctx.audioWorklet.addModule(u).finally(()=>URL.revokeObjectURL(u));
        }
        await workletReady;
        node=new AudioWorkletNode(ctx,'s1-mic-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
        node.port.onmessage=e=>onChunk(e.data.at,e.data.data);
      }catch{node=null;}
    }
    if(signal?.aborted){input.disconnect();node?.disconnect();throw new DOMException('已取消','AbortError');}
    if(!node){
      node=ctx.createScriptProcessor(1024,1,1);
      node.onaudioprocess=e=>onChunk(e.playbackTime-e.outputBuffer.duration,new Float32Array(e.inputBuffer.getChannelData(0)));
    }
    const preamp=ctx.createGain();preamp.gain.value=inputLevel;
    input.connect(preamp);
    const silent=ctx.createGain();silent.gain.value=0;preamp.connect(node);node.connect(silent);silent.connect(ctx.destination);
    // The test, recording and monitor share the selected input gain. The
    // monitor and accompaniment faders remain outside the scoring path.
    const monitor = ctx.createGain();
    monitor.gain.value = monitorLevel;
    preamp.connect(monitor);
    monitor.connect(ctx.destination);
    stream.getAudioTracks()[0].onended=onLost;
    const attached={stream,node,input,preamp,silent,monitor};
    capture=attached;
    return attached;
  }
  function disconnectCapture(c){
    if(c.node.port)c.node.port.onmessage=null;else c.node.onaudioprocess=null;
    c.input.disconnect();c.preamp.disconnect();c.node.disconnect();c.silent.disconnect();c.monitor.disconnect();
    if(c===capture)capture=null;
  }
  function detach(c=capture){
    if(!c)return;
    if(c!==capture) disconnectCapture(c);
    releaseInput(c.stream);
  }
  return {open,resume,volume,monitorVolume,inputGain,requestInput,releaseInput,play,click,pitch,stop,attach,detach,get ctx(){return ctx;}};
})();
