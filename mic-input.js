'use strict';
globalThis.MicInput = (() => {
  const el = id => document.getElementById(id);
  let listed = false, listSerial = 0;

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
        throw Error('所选麦克风不可用，请重新连接，或在声音设置中选择系统默认。');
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
    return stream;
  }

  function sync(busy){
    for(const id of ['inputDevice','inputProcessing']) el(id).disabled = busy;
  }

  function init(){
    const settings = el('soundSettings');
    settings.addEventListener('toggle', () => {
      if(settings.open) void refreshDevices();
    });
    const gain = el('inputGain');
    gain.onchange = () => StudioAudio.inputGain(Number(gain.value));
    gain.onchange();
    el('inputDevice').onchange = () => {
      el('micSourceLabel').textContent = '开始录唱后显示';
    };
    navigator.mediaDevices?.addEventListener?.('devicechange',()=>{if(listed) void refreshDevices();});
  }
  return {init,sync,acquire};
})();
