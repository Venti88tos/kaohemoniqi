"use strict";
globalThis.StudioAudio = (() => {
  let ctx, gain, active = [], capture = null;
  let workletReady;
  let monitorLevel = 0;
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
    monitorLevel = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    if(capture) capture.monitor.gain.setTargetAtTime(monitorLevel, ctx.currentTime, .008);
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
    const silent=ctx.createGain();silent.gain.value=0;input.connect(node);node.connect(silent);silent.connect(ctx.destination);
    // Monitor the dry microphone directly. The capture processor and backing
    // fader have separate paths so neither changes what is recorded or scored.
    const monitor = ctx.createGain();
    monitor.gain.value = monitorLevel;
    input.connect(monitor);
    monitor.connect(ctx.destination);
    stream.getAudioTracks()[0].onended=onLost;
    const attached={stream,node,input,silent,monitor};
    capture=attached;
    return attached;
  }
  function detach(c=capture){
    if(!c)return;
    for(const tr of c.stream.getTracks()){tr.onended=null;tr.stop();}
    if(c.node.port)c.node.port.onmessage=null;else c.node.onaudioprocess=null;
    c.input.disconnect();c.node.disconnect();c.silent.disconnect();c.monitor.disconnect();
    if(c===capture)capture=null;
  }
  return {open,resume,volume,monitorVolume,play,click,pitch,stop,attach,detach,get ctx(){return ctx;}};
})();
