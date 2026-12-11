'use strict';
globalThis.MicInput = (() => {
  const el = id => document.getElementById(id);
  let probe = null, recording = false, changed, listed = false, listSerial = 0;
  let lastPaint = 0;

  async function refreshDevices(){
    const devices = navigator.mediaDevices;
    if(!devices?.enumerateDevices) return;
    const serial = ++listSerial;
    try{
      const sources = (await devices.enumerateDevices()).filter(d =>
        d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
      if(serial !== listSerial) return;
      const select = el('inputDevice'), selected = select.value;
      const options = [new Option('系统默认', '')];
      for(const [i,d] of sources.entries()) options.push(new Option(d.label || '麦克风 '+(i+1), d.deviceId));
      if(selected && !sources.some(d => d.deviceId === selected)){
        const missing = new Option('此前所选麦克风（未连接）', selected);
        missing.disabled = true;
        options.push(missing);
      }
      select.replaceChildren(...options);
      select.value = selected;
    }catch{} // Some browsers expose only the current input.
  }

  async function acquire(signal){
    const device = el('inputDevice').value;
    const audio = el('inputProcessing').value === 'raw'
      ? {channelCount:1, echoCancellation:false, noiseSuppression:false, autoGainControl:false}
      : {};
    // A capture-buffer preference for live monitoring. The OS still controls
    // the Bluetooth transport and may pick a different latency.
    if(el('monitorEnabled').checked && navigator.mediaDevices?.getSupportedConstraints?.().latency){
      audio.latency = {ideal:0.01};
    }
    if(device) audio.deviceId = {exact:device};
    let stream;
    try{
      stream = await StudioAudio.requestInput(Object.keys(audio).length ? audio : true, signal);
    }catch(e){
      if(device && ['OverconstrainedError','NotFoundError'].includes(e.name)){
        void refreshDevices();
        throw Error('所选麦克风不可用，请重新连接，或在麦克风输入设置中选择系统默认。');
      }
      throw e;
    }
    const track = stream.getAudioTracks()[0];
    if(!track || track.readyState === 'ended'){
      StudioAudio.releaseInput(stream);
      throw Error('麦克风已断开，请重新选择输入。');
    }
    const reported = track.getSettings?.().deviceId;
    if(device && reported && reported !== device){
      StudioAudio.releaseInput(stream);
      throw Error('浏览器没有切换到所选麦克风，请重新选择，或在系统声音设置中切换输入。');
    }
    el('micSourceLabel').textContent = track.label || '浏览器未提供设备名称';
    listed = true;
    void refreshDevices();
    lastPaint = 0;
    return stream;
  }

  function level(samples){
    let sum = 0, peak = 0;
    for(const x of samples){ sum += x*x; peak = Math.max(peak, Math.abs(x)); }
    const rms = Math.sqrt(sum / Math.max(1, samples.length));
    const now = performance.now();
    if(now - lastPaint >= 80){
      const db = 20 * Math.log10(Math.max(.001,rms));
      el('micMeter').value = Math.min(100,Math.max(0, (db+60)*100/60));
      lastPaint = now;
    }
    return {rms,peak};
  }

  function sync(isRecording){
    recording = isRecording;
    const occupied = !!probe || recording;
    for(const id of ['inputDevice','inputProcessing']) el(id).disabled = occupied;
    el('testMic').disabled = recording || !navigator.mediaDevices?.getUserMedia;
    el('testMic').textContent = probe ? '停止试麦' : '试麦 5 秒';
    if(!occupied) el('micMeter').value = 0;
  }

  function stopProbe(message){
    if(!probe) return;
    const active = probe;
    probe = null;
    clearTimeout(active.timer);
    active.abort.abort();
    el('micInputStatus').textContent = message || '试麦已停止。';
    changed();
  }

  function report(p){
    if(!p.samples) return '没有收到音频采样。请重选麦克风，或检查系统的输入设备。';
    if(p.gaps) return '试麦检测到输入采样中断。请换一个麦克风，持续唱同一个音再比较。';
    if(p.loudest < .0006) return '几乎没有输入。请检查上方的实际输入，展开设置重选麦克风。';
    if(p.loudest < .025) return '收音偏轻。可把输入增益调到 2 倍再试，或改用设备内置麦克风。';
    if(p.peak >= .99) return '收音峰值已到上限。可调低输入增益，或离麦克风稍远些再试。';
    return '已收到声音。若持续音听起来断续，可切换收音方式，再试同一句。';
  }

  async function startProbe(){
    if(probe){ stopProbe(); return; }
    if(recording) return;
    const p = {abort:new AbortController(),samples:0,loudest:0,peak:0,gaps:0,end:null,awaiting:true};
    probe = p;
    el('micInputStatus').textContent = '请允许麦克风，然后持续唱一个音。';
    changed();
    try{
      const [ctx,stream] = await Promise.all([StudioAudio.open(),acquire(p.abort.signal)]);
      if(probe !== p) return;
      p.awaiting = false;
      if(document.hidden){stopProbe('页面已切到后台，试麦已停止。');return;}
      await StudioAudio.attach(stream,(at,data)=>{
        if(probe !== p) return;
        const {rms,peak} = level(data);
        p.loudest = Math.max(p.loudest,rms);
        p.peak = Math.max(p.peak,peak);
        if(p.end !== null && at > p.end+.08) p.gaps++;
        p.end = at+data.length/ctx.sampleRate;
        p.samples += data.length;
      },()=>{if(probe===p) stopProbe('麦克风已断开，试麦已停止。');},p.abort.signal);
      if(probe !== p) return;
      el('micInputStatus').textContent = '请持续唱一个音，看输入电平是否随声音变化。';
      p.timer = setTimeout(()=>{if(probe===p) stopProbe(report(p));},5000);
    }catch(e){
      if(probe===p) stopProbe(e.name==='NotAllowedError'?'未获得麦克风权限。请在浏览器的网站设置中允许麦克风后再试。':e.message);
    }
  }

  function init(onChange){
    changed = onChange;
    el('testMic').onclick = startProbe;
    const gain = el('inputGain');
    gain.onchange = () => StudioAudio.inputGain(Number(gain.value));
    gain.onchange();
    el('inputDevice').onchange = () => {
      el('micSourceLabel').textContent = '等待试麦或录唱确认';
      el('micInputStatus').textContent = '';
    };
    navigator.mediaDevices?.addEventListener?.('devicechange',()=>{if(listed) void refreshDevices();});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden && probe && !probe.awaiting) stopProbe('页面已切到后台，试麦已停止。');
    });
    window.addEventListener('pagehide',()=>stopProbe());
  }
  return {init,sync,acquire,level,get busy(){return !!probe;}};
})();
