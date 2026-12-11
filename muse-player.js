'use strict';
// The backing is a performance of each written part, rendered in MuseSounds.
// The guide uses the six key zones of MuseScore's Harmon Mute Trumpet preset.
globalThis.ScorePlayer = (() => {
  const decoded = new Map();
  const rate = 32000;
  function abort(signal) { if (signal?.aborted) throw new DOMException('已取消', 'AbortError'); }
  function sample(zone) {
    if (!decoded.has(zone)) {
      const raw = atob(zone.pcm), pcm = new Float32Array(raw.length/2);
      for (let i=0; i<pcm.length; i++) {
        const v = raw.charCodeAt(i*2) | (raw.charCodeAt(i*2+1)<<8);
        pcm[i] = (v>=32768 ? v-65536 : v)/32768;
      }
      const end = Math.min(pcm.length-1, Math.round(zone.rate * zone.loopEnd));
      const start = Math.max(0,Math.min(end-1, Math.round(zone.rate * zone.loopStart)));
      let power = 0;
      for (let i=start; i<end; i++) power += pcm[i] * pcm[i];
      decoded.set(zone, {pcm, sampleRate:zone.rate, loopEnd:end, loopStart:start,
        gain:Math.min(8, .20/Math.max(.018, Math.sqrt(power/Math.max(1,end-start))))});
    }
    return decoded.get(zone);
  }
  async function trumpet(track, start, end, speed, signal) {
    const output = new Float32Array(Math.max(1, Math.ceil((end - start) / speed * rate)));
    let lastYield = performance.now();
    for (const note of track.notes) {
      if (note.t >= end) break;
      const zone = HARMON_PRESET.zones.find(z => note.m >= z.low && note.m <= z.high);
      if (!zone || note.t + note.d + zone.release * speed <= start) continue;
      const {pcm,sampleRate,loopStart,loopEnd,gain} = sample(zone);
      abort(signal);
      const onset = (note.t - start) * rate / speed;
      const releaseAt = onset + note.d * rate / speed;
      const first = Math.max(0, Math.ceil(onset));
      const stop = Math.min(output.length, Math.ceil(releaseAt + zone.release * rate));
      const step = sampleRate / rate * 2 ** ((note.m-zone.root+zone.cents/100)/12);
      let pos = (first - onset) * step;
      const loop = zone.loop && loopEnd > loopStart + 1;
      const velocity = Math.max(0, Math.min(1, note.v ?? .75));
      const amplitude = gain * velocity;
      const attack = Math.max(1, zone.attack * rate);
      const decay = Math.exp(-8 / (rate * zone.release));
      let releaseLevel = Math.exp(-8 * Math.max(0,first-releaseAt)/(rate*zone.release));
      for (let i = first; i < stop; i++) {
        if (loop && pos >= loopEnd) pos = loopStart + (pos-loopStart) % (loopEnd-loopStart);
        const j = Math.floor(pos);
        if (j >= pcm.length - 1) break;
        const v = pcm[j] + (pos - j) * (pcm[j+1] - pcm[j]);
        output[i] += v * amplitude * Math.min(1, (i-onset)/attack) * releaseLevel;
        if (i >= releaseAt) releaseLevel *= decay;
        pos += step;
      }
      if (performance.now() - lastYield > 25) {
        await new Promise(resolve => setTimeout(resolve,0)); abort(signal); lastYield = performance.now();
      }
    }
    return output;
  }
  async function prepare(ctx, tracks, start, end, {songId,lead,speed=1,signal}={}) {
    abort(signal);
    const [bed, melody] = await Promise.all([
      StemPlayer.prepare(ctx,songId,tracks,start,end,{speed,signal}),
      lead ? trumpet(lead,start,end,speed,signal) : null
    ]);
    abort(signal);
    if (!melody) return bed;
    const length = bed.length;
    const resample = rate / bed.sampleRate;
    let peak = 0;
    // A centered guide with the same accompaniment kept 12 dB below its exam mix.
    for (let ch = 0; ch < bed.numberOfChannels; ch++) {
      const output = bed.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const p = i * resample, a = Math.floor(p), f = p-a;
        const leadSample = (melody[a] || 0)*(1-f) + (melody[a+1] || 0)*f;
        output[i] = output[i] * .25 + leadSample;
        peak = Math.max(peak, Math.abs(output[i]));
      }
    }
    if (peak > .96) for (let ch = 0; ch < bed.numberOfChannels; ch++) {
      const output = bed.getChannelData(ch), trim = .96/peak;
      for (let i = 0; i < length; i++) output[i] *= trim;
    }
    return bed;
  }
  return Object.freeze({prepare});
})();
