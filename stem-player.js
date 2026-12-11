/* Segment playback for independently rendered, score-aligned instrument stems.
   loadMuseStems(songId) returns a track-ID dictionary. Each descriptor contains
   {parts:[encodedAudioOrURL|null,...], chunkSeconds, rate, channels, gain?, pan?}.
   Hosted manifests set source to "url". Offline banks contain base64 audio.
   Each non-null part is an independently decodable, gapless audio file. */
globalThis.StemPlayer = (() => {
  'use strict';

  const decoded = new Map();
  const decodeContexts = new Map();
  const cacheBudget = 32 * 1024 * 1024;
  let cachedBytes = 0;

  function check(signal) {
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  }

  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  function tempo(value) {
    const n = Number(value ?? 1);
    if (!Number.isFinite(n) || n < 0.5 || n > 1.5) throw Error('分轨播放速度须在 0.5 至 1.5 倍之间。');
    return n;
  }

  function defaultPan(id, kind) {
    if (/solo|descant/i.test(id)) return /^(T|B)/i.test(id) ? 0.08 : -0.08;
    if (kind === 'drums') return 0.08;
    if (kind !== 'choir') return 0;
    const roman = {I:-0.31, II:-0.11, III:0.11, IV:0.31};
    if (Object.hasOwn(roman, id)) return roman[id];
    const base = {S:-0.34, A:-0.14, T:0.14, B:0.34}[id.charAt(0)] ?? 0;
    return base + (id.endsWith('2') || id.endsWith('-low') ? 0.045 : 0);
  }

  function decodeContext(ctx, rate) {
    if (ctx.sampleRate === rate || typeof OfflineAudioContext === 'undefined') return ctx;
    if (!decodeContexts.has(rate)) decodeContexts.set(rate, new OfflineAudioContext(2, 1, rate));
    return decodeContexts.get(rate);
  }

  async function decodeChunk(ctx, songId, trackId, index, encoded, rate, remote, signal) {
    const key = JSON.stringify([songId, trackId, index, rate]);
    const cached = decoded.get(key);
    if (cached && cached.encoded === encoded) {
      decoded.delete(key);
      decoded.set(key, cached);
      return cached.buffer;
    }
    let audioBytes;
    if (remote) {
      const response = await fetch(encoded, {signal});
      if (!response.ok) throw Error('所选乐段的伴奏下载失败，请检查网络后重试。');
      audioBytes = await response.arrayBuffer();
    } else {
      const raw = atob(encoded);
      const bytes = new Uint8Array(raw.length);
      for (let j = 0; j < raw.length; j++) bytes[j] = raw.charCodeAt(j);
      audioBytes = bytes.buffer;
    }
    check(signal);
    const buffer = await decodeContext(ctx, rate).decodeAudioData(audioBytes);
    check(signal);
    const byteCount = buffer.length * buffer.numberOfChannels * 4;
    // Another concurrent preparation can have filled the same slot while decoding.
    cachedBytes -= decoded.get(key)?.bytes ?? 0;
    decoded.delete(key);
    decoded.set(key, {encoded, buffer, bytes:byteCount});
    cachedBytes += byteCount;
    while (cachedBytes > cacheBudget && decoded.size) {
      const oldest = decoded.keys().next().value;
      cachedBytes -= decoded.get(oldest).bytes;
      decoded.delete(oldest);
    }
    return buffer;
  }

  function addChunk(out, buffer, blockStart, blockEnd, regionStart, gains) {
    const from = Math.max(blockStart, regionStart);
    const to = Math.min(blockEnd, regionStart + out.length);
    if (to <= from) return;
    const ratio = buffer.sampleRate / out.sampleRate;
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      const g = gains[ch], target = out.getChannelData(ch);
      const source = buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1));
      let j = from - regionStart;
      if (ratio === 1) {
        const end = Math.min(to - blockStart, source.length);
        for (let i = from - blockStart; i < end; i++, j++) target[j] += source[i] * g;
      } else {
        for (let i = from - blockStart; i < to - blockStart; i++, j++) {
          const at = i * ratio, k = Math.floor(at);
          if (k >= source.length) break;
          const a = source[k], b = source[Math.min(k + 1, source.length - 1)];
          target[j] += (a + (b - a) * (at - k)) * g;
        }
      }
    }
  }

  // Coarse phase matching uses a box-filtered lower-rate guide. Stereo channels
  // always reuse the same source position, preserving the recorded stereo image.
  async function stretch(ctx, input, speed = 1, {signal} = {}) {
    const ratio = tempo(speed);
    check(signal);
    if (ratio === 1) return input;
    const rate = input.sampleRate, length = Math.max(1, Math.round(input.length / ratio));
    const output = ctx.createBuffer(input.numberOfChannels, length, rate);
    const channels = Array.from({length:input.numberOfChannels}, (_,k) => input.getChannelData(k));
    const dest = channels.map((_,k) => output.getChannelData(k));
    if (input.length < 4 || length < 4) {
      for (let c = 0; c < channels.length; c++) for (let i = 0; i < length; i++) dest[c][i] = channels[c][Math.min(input.length-1,Math.floor(i*ratio))];
      return output;
    }
    const hop = Math.min(Math.round(rate * 0.024), Math.floor(Math.min(input.length, length) / 2));
    const windowSize = hop * 2, search = Math.round(rate * 0.013);
    const stride = Math.max(1, Math.round(rate / 5000));
    // A single loud channel is a safer correlation guide than L+R for wide stereo material.
    let reference = channels[0], loudest = -1;
    for (const signalChannel of channels) {
      let energy = 0;
      for (let i = 0; i < signalChannel.length; i += 197) energy += signalChannel[i] ** 2;
      if (energy > loudest) { loudest = energy; reference = signalChannel; }
    }
    const reduced = new Float32Array(Math.ceil(input.length / stride));
    let lastYield = performance.now();
    for (let base = 0, j = 0; base < input.length; base += stride, j++) {
      let sum = 0;
      const stop = Math.min(base + stride, input.length);
      for (let i = base; i < stop; i++) sum += reference[i];
      reduced[j] = sum / (stop - base);
      if ((j & 32767) === 0 && performance.now() - lastYield > 18) {
        await pause(); check(signal); lastYield = performance.now();
      }
    }
    const fade = Float32Array.from({length:hop}, (_,i) => .5 - .5 * Math.cos(Math.PI * (i + .5) / hop));
    for (let c = 0; c < channels.length; c++) dest[c].set(channels[c].subarray(0,windowSize));
    let previous = 0;
    for (let pos = hop; pos < length; pos += hop) {
      const count = Math.min(windowSize, length - pos), overlap = Math.min(hop, count);
      const maxStart = input.length - count;
      const nominal = Math.min(maxStart, Math.round(pos * ratio));
      const lo = Math.max(0, nominal - search), hi = Math.min(maxStart, nominal + search);
      const old = previous + hop;
      let chosen = nominal;
      const overlapBins = Math.min(Math.floor(overlap / stride), reduced.length - Math.round(old / stride));
      if (overlapBins >= 8 && hi > lo) {
        const refBin = Math.round(old / stride);
        const binLo = Math.ceil(lo / stride), binHi = Math.min(Math.floor(hi / stride),reduced.length - overlapBins);
        let refEnergy = 0;
        for (let i = 0; i < overlapBins; i++) refEnergy += reduced[refBin+i] ** 2;
        if (refEnergy > 1e-9 * overlapBins) {
          let best = -Infinity;
          for (let bin = binLo; bin <= binHi; bin++) {
            let dot = 0, norm = 0;
            for (let i = 0; i < overlapBins; i++) {
              const v = reduced[bin+i]; dot += v * reduced[refBin+i]; norm += v*v;
            }
            const agreement = dot / Math.sqrt(refEnergy * norm + 1e-20) - .025 * Math.abs(bin*stride-nominal) / search;
            if (agreement > best) { best = agreement; chosen = bin * stride; }
          }
          // Refine only within one coarse bin on each side at the original rate.
          const a = Math.max(lo,chosen-stride), b = Math.min(hi,chosen+stride);
          best = -Infinity;
          const fineStep = Math.max(1,Math.floor(stride / 2));
          for (let k = a; k <= b; k++) {
            let dot = 0, norm = 0;
            for (let i = 0; i < overlap; i += fineStep) {
              const v = reference[k+i]; dot += reference[old+i] * v; norm += v*v;
            }
            const agreement = dot / Math.sqrt(norm + 1e-14);
            if (agreement > best) { best = agreement; chosen = k; }
          }
        }
      }
      for (let c = 0; c < channels.length; c++) {
        const x = channels[c], y = dest[c];
        for (let i = 0; i < overlap; i++) y[pos+i] += fade[i] * (x[chosen+i] - y[pos+i]);
        if (count > overlap) y.set(x.subarray(chosen+overlap, chosen+count), pos+overlap);
      }
      previous = chosen;
      if (performance.now() - lastYield > 15) {
        await pause(); check(signal); lastYield = performance.now();
      }
    }
    return output;
  }

  async function prepare(ctx, songId, tracks, start, end, {speed=1, signal} = {}) {
    const ratio = tempo(speed);
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) throw Error('分轨选段的起止时间无效。');
    check(signal);
    const bank = typeof globalThis.loadMuseStems === 'function'
      ? await globalThis.loadMuseStems(songId) : globalThis.MUSE_STEMS?.[songId];
    check(signal);
    if (!bank) throw Error('无法读取当前曲目的分轨音频。');
    const rate = Number(bank[tracks[0]?.id]?.rate ?? Object.values(bank)[0]?.rate);
    if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) throw Error('分轨采样率无效。');
    const regionStart = Math.round(start * rate), length = Math.max(1, Math.round((end - start) * rate));
    if (!tracks.length) return ctx.createBuffer(2, Math.max(1,Math.round(length / ratio)), rate);
    const mix = ctx.createBuffer(2, length, rate);
    let lastYield = performance.now();
    const chunks = [];
    for (const track of tracks) {
      const id = track.id, desc = bank[id], secs = Number(desc?.chunkSeconds);
      if (!desc || !Array.isArray(desc.parts) || !Number.isFinite(secs) || secs <= 0) throw Error('缺少 '+id+' 声部的分轨数据。');
      const sourceRate = Number(desc.rate);
      if (!Number.isInteger(sourceRate) || sourceRate < 8000) throw Error(id+' 声部采样率无效。');
      const gain = Number(desc.gain ?? 1) * ({piano:.78, drums:.68, other:.9}[track.kind] ?? 1);
      const pan = Number(desc.pan ?? defaultPan(id,track.kind));
      if (!Number.isFinite(gain) || !Number.isFinite(pan) || gain < 0 || Math.abs(pan)>1) throw Error(id+' 声部的混音参数无效。');
      const gains = [gain*Math.sqrt(1-pan), gain*Math.sqrt(1+pan)];
      const initial = Math.floor(regionStart / (rate * secs));
      const final = Math.floor((regionStart + length - 1) / (rate * secs));
      for (let j = initial; j <= final; j++) {
        check(signal);
        const encoded = desc.parts[j];
        if (encoded === null) continue;
        if (typeof encoded !== 'string' || !encoded) throw Error(id+' 声部缺少第 '+(j+1)+' 块音频。');
        const blockStart = Math.round(j * secs * rate), blockEnd = Math.round((j+1) * secs * rate);
        const required = j === desc.parts.length-1 ? Math.min(blockEnd,regionStart+length)-blockStart : blockEnd-blockStart;
        chunks.push({id,j,encoded,remote:desc.source==='url',blockStart,blockEnd,required,gains});
      }
    }
    const batchSize = chunks.some(c => c.remote) ? 4 : 1;
    for (let i = 0; i < chunks.length; i += batchSize) {
      check(signal);
      const batch = chunks.slice(i, i + batchSize);
      const buffers = await Promise.all(batch.map(async c => {
        try {
          return await decodeChunk(ctx,songId,c.id,c.j,c.encoded,rate,c.remote,signal);
        } catch (error) {
          check(signal);
          throw Error(c.id+' 声部第 '+(c.j+1)+' 块伴奏读取失败。'+(c.remote?'请检查网络后重试。':''), {cause:error});
        }
      }));
      check(signal);
      for (const [n,c] of batch.entries()) {
        const part = buffers[n];
        if (part.duration*rate + .004*rate < c.required) throw Error(c.id+' 声部第 '+(c.j+1)+' 块音频时长不足。');
        addChunk(mix,part,c.blockStart,c.blockEnd,regionStart,c.gains);
      }
      if (performance.now() - lastYield > 15) {
        await pause(); check(signal); lastYield = performance.now();
      }
    }
    // Only attenuate an overload. Quiet score dynamics and different passages
    // of the same instrument retain their original level.
    let peak = 0;
    for (let ch = 0; ch < 2; ch++) {
      const x = mix.getChannelData(ch);
      for (let base = 0; base < length; base += 65536) {
        const stop = Math.min(length,base+65536);
        for (let i = base; i < stop; i++) peak = Math.max(peak,Math.abs(x[i]));
        if (performance.now() - lastYield > 15) {
          await pause(); check(signal); lastYield = performance.now();
        }
      }
    }
    if (peak === 0) return ratio === 1 ? mix : ctx.createBuffer(2,Math.max(1,Math.round(length/ratio)),rate);
    const trim = Math.min(1,.96 / Math.max(.001,peak));
    const edge = Math.min(Math.floor(length / 2),Math.round(rate*.002));
    for (let ch = 0; ch < 2; ch++) {
      const x = mix.getChannelData(ch);
      if (trim < 1) for (let i = 0; i < length; i++) x[i] *= trim;
      for (let i = 0; i < edge; i++) { const g = i / edge; x[i] *= g; x[length-1-i] *= g; }
    }
    return stretch(ctx,mix,ratio,{signal});
  }

  return Object.freeze({prepare,stretch});
})();
