/* Local monophonic pitch tracking and score comparison. Times are in seconds. */
(() => {
  'use strict';

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const limitScore = v => Math.round(clamp(v, 0, 100));
  const voiced = sample => Number.isFinite(sample.m);
  const median = values => {
    if (!values.length) return null;
    const ordered = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(ordered.length / 2);
    return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
  };

  function firstAt(items, time) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (items[mid].t < time) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  function detect(buffer, sampleRate) {
    if (!buffer || !Number.isFinite(sampleRate) || sampleRate < 4000) return null;
    const stride = Math.max(1, Math.floor(sampleRate / 11500));
    const rate = sampleRate / stride;
    const size = Math.min(Math.floor(buffer.length / stride), Math.round(rate * 0.07));
    const maxLag = Math.min(Math.ceil(rate / 43), Math.floor(size / 2));
    const minLag = Math.max(2, Math.floor(rate / 1450));
    if (maxLag < minLag + 3) return null;
    const data = new Float32Array(size);
    let pos = buffer.length - size * stride;
    let sum = 0;
    let squares = 0;
    for (let i = 0; i < size; i++) {
      let value = 0;
      for (let j = 0; j < stride; j++) value += buffer[pos++];
      value /= stride;
      data[i] = value;
      squares += value * value;
      sum += value;
    }
    if (squares / size - (sum / size) ** 2 < 0.0035 ** 2) return null;

    // YIN cumulative mean normalized difference, with the same window for each lag.
    const yin = new Float64Array(maxLag + 1);
    const window = size - maxLag;
    let cumulative = 0;
    for (let lag = 1; lag <= maxLag; lag++) {
      let diff = 0;
      for (let j = 0; j < window; j++) {
        const delta = data[j] - data[j + lag];
        diff += delta * delta;
      }
      cumulative += diff;
      yin[lag] = cumulative ? diff * lag / cumulative : 1;
    }
    let best = minLag;
    let chosen = 0;
    for (let lag = minLag; lag < maxLag; lag++) {
      if (yin[lag] < yin[best]) best = lag;
      if (yin[lag] < 0.145 && yin[lag] <= yin[lag + 1]) {
        chosen = lag;
        break;
      }
    }
    if (!chosen && yin[best] < 0.19) chosen = best;
    if (!chosen || chosen <= 1 || chosen >= maxLag) return null;

    // If the second harmonic dominates, a much deeper minimum one octave lower
    // gives stronger evidence of the fundamental than the first trough.
    const refinedLag = i => {
      const left = yin[i - 1], center = yin[i], right = yin[i + 1];
      const curvature = left - 2 * center + right;
      return i + (curvature > 0 ? clamp((left - right) / (2 * curvature), -0.5, 0.5) : 0);
    };
    const residual = lag => {
      const whole = Math.floor(lag);
      const fraction = lag - whole;
      let error = 0;
      for (let j = 0; j < window - 1; j++) {
        const delayed = data[j + whole] * (1 - fraction) + data[j + whole + 1] * fraction;
        error += (data[j] - delayed) ** 2;
      }
      return error / (window - 1);
    };
    const twice = chosen * 2;
    if (yin[chosen] > 0.055 && twice + 2 < maxLag) {
      let alternative = twice - 2;
      for (let i = twice - 1; i <= twice + 2; i++) {
        if (yin[i] < yin[alternative]) alternative = i;
      }
      const firstError = residual(refinedLag(chosen));
      const variance = squares / size - (sum / size) ** 2;
      if (firstError > 0.045 * variance && residual(refinedLag(alternative)) < firstError * 0.28) chosen = alternative;
    }
    const hz = rate / refinedLag(chosen);
    return hz >= 44 && hz <= 1450 ? 69 + 12 * Math.log2(hz / 440) : null;
  }

  function noteName(midi) {
    if (!Number.isFinite(midi)) return '—';
    const n = Math.round(midi);
    const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
    return names[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
  }

  function prepareFrames(frames, start, end) {
    const sorted = frames.filter(f => Number.isFinite(f.t) && f.t >= start - 0.65 && f.t <= end + 0.65)
      .slice().sort((a, b) => a.t - b.t);
    const data = sorted.filter((f, i) => !i || f.t > sorted[i - 1].t);
    const differences = [];
    for (let i = 1; i < data.length; i++) {
      const d = data[i].t - data[i - 1].t;
      if (d < 0.13) differences.push(d);
    }
    const step = clamp(median(differences) || 0.025, 0.005, 0.065);
    const samples = data.map((f, i) => {
      // A stopped capture must leave a hole in coverage, not a held pitch.
      const left = Math.min(i ? (f.t - data[i - 1].t) / 2 : step / 2, step * 0.85);
      const right = Math.min(i + 1 < data.length ? (data[i + 1].t - f.t) / 2 : step / 2, step * 0.85);
      return { t: f.t, m: voiced(f) ? f.m : null, rms: f.rms, left: f.t - left, right: f.t + right };
    });
    return { samples, step };
  }

  function extractEvents(samples, step) {
    const candidates = [];
    const releases = [];
    let lastVoice = null;
    const gap = Math.max(0.046, step * 1.48);
    for (const s of samples) {
      if (!voiced(s)) continue;
      if (!lastVoice || s.left - lastVoice.right > gap) {
        if (lastVoice) releases.push(lastVoice.right);
        candidates.push({ t: s.left, type: 'attack', after: s.m, strength: 1 });
      }
      lastVoice = s;
    }
    if (lastVoice) releases.push(lastVoice.right);

    // Slurred notes have no silence at the boundary. Look for stable pitch
    // changes across it. A dip in RMS can expose a repeated, rearticulated note.
    const reach = Math.max(step * 2.1, 0.078);
    for (let i = 1; i < samples.length; i++) {
      const s = samples[i];
      if (!voiced(s) || !voiced(samples[i - 1]) || s.left - samples[i - 1].right > gap) continue;
      const t = s.left;
      const before = [];
      const after = [];
      const beforeRms = [];
      const afterRms = [];
      for (let j = i - 1; j >= 0 && samples[j].t >= t - reach; j--) {
        if (voiced(samples[j])) before.push(samples[j].m);
        if (Number.isFinite(samples[j].rms)) beforeRms.push(samples[j].rms);
      }
      for (let j = i; j < samples.length && samples[j].t <= t + reach; j++) {
        if (voiced(samples[j])) after.push(samples[j].m);
        if (Number.isFinite(samples[j].rms)) afterRms.push(samples[j].rms);
      }
      if (!before.length || !after.length) continue;
      const mean = vals => vals.reduce((v, x) => v + x, 0) / vals.length;
      const a = mean(before);
      const b = mean(after);
      const change = b - a;
      if (Math.abs(change) > 0.72) {
        candidates.push({ t, type: 'step', delta: change, after: b, strength: Math.abs(change) });
      }
      if (beforeRms.length > 1 && afterRms.length > 1 && s.rms > 0) {
        const low = Math.min(s.rms, samples[i - 1].rms);
        const flank = Math.min(Math.max(...beforeRms), Math.max(...afterRms));
        if (flank > 0.007 && low < flank * 0.48) {
          candidates.push({ t, type: 'accent', after: b, strength: 1 - low / flank });
        }
      }
    }

    // Retain the strongest point of each change. Independent attacks take precedence.
    candidates.sort((a, b) => {
      const rank = item => item.type === 'attack' ? 100 : item.type === 'step' ? Math.min(80, item.strength) : item.strength;
      return rank(b) - rank(a) || a.t - b.t;
    });
    const events = [];
    const spacing = Math.max(0.066, step * 1.55);
    const buckets = new Map();
    for (const e of candidates) {
      const bucket = Math.floor(e.t / spacing);
      let nearby = false;
      for (let k = bucket - 1; k <= bucket + 1; k++) {
        if ((buckets.get(k) || []).some(other => Math.abs(other.t - e.t) < spacing)) nearby = true;
      }
      if (nearby) continue;
      events.push(e);
      if (!buckets.has(bucket)) buckets.set(bucket, []);
      buckets.get(bucket).push(e);
    }
    return { events: events.sort((a, b) => a.t - b.t), releases };
  }

  function matchOnsets(notes, events) {
    // Sparse monotone alignment. An observed onset can belong to only one note.
    // The Fenwick tree stores the best path ending at an earlier event.
    const tree = Array(events.length + 1).fill(null);
    const query = count => {
      let best = null;
      for (let k = count; k > 0; k -= k & -k) {
        if (tree[k] && (!best || tree[k].value > best.value)) best = tree[k];
      }
      return best;
    };
    const update = path => {
      for (let k = path.j + 1; k < tree.length; k += k & -k) {
        if (!tree[k] || path.value > tree[k].value) tree[k] = path;
      }
    };
    notes.forEach((n, i) => {
      const prev = notes[i - 1];
      const next = notes[i + 1];
      const nearest = Math.min(prev ? n.t - prev.t : 1, next ? next.t - n.t : 1);
      const window = clamp(nearest * 0.76, 0.21, 0.52);
      const repeated = prev && n.m === prev.m;
      const pending = [];
      for (let j = firstAt(events, n.t - window); j < events.length && events[j].t <= n.t + window; j++) {
        const e = events[j];
        // Light vibrato is insufficient evidence of a new onset on the same pitch.
        if (e.type === 'step' && repeated && e.strength < 1.55) continue;
        const timing = Math.abs(e.t - n.t);
        const nearPitch = Math.max(0, 1 - Math.abs(n.m - e.after) / 3);
        let cue = 0.22;
        if (e.type === 'attack') cue = 0.42;
        if (e.type === 'step' && prev && Math.sign(n.m - prev.m) === Math.sign(e.delta)) cue = 0.40;
        const reward = 0.13 + 0.80 * Math.exp(-0.5 * (timing / 0.125) ** 2) + 0.26 * nearPitch + cue;
        const parent = query(j);
        pending.push({ i, j, value: reward + (parent ? parent.value : 0), parent });
      }
      pending.forEach(update);
    });
    const result = Array(notes.length).fill(null);
    for (let path = query(events.length); path; path = path.parent) result[path.i] = events[path.j].t;
    return result;
  }

  const inTune = absCents => clamp(100 - Math.max(0, absCents - 20) * 0.67, 0, 100);
  const accuracy = (error, tolerance, fail) => 100 * clamp(1 - (Math.abs(error) - tolerance) / (fail - tolerance), 0, 1);

  function evaluateNote(n, i, notes, starts, samples, step, releases) {
    const actual = starts[i];
    const start = actual ?? n.t;
    const predictedEnd = start + n.d;
    const next = notes[i + 1];
    const nextStart = starts[i + 1];
    const legato = next && Math.abs(next.t - n.t - n.d) <= 0.09;
    let end = null;
    let bestDistance = Infinity;
    const range = clamp(n.d * 0.65, 0.16, 0.55);
    let lo = 0;
    let hi = releases.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (releases[mid] < predictedEnd - range) lo = mid + 1;
      else hi = mid;
    }
    for (let j = lo; j < releases.length && releases[j] <= predictedEnd + range; j++) {
      const r = releases[j];
      if (r <= start + Math.min(0.04, n.d * 0.3)) continue;
      if (Number.isFinite(nextStart) && r > nextStart + step * 0.6) continue;
      const distance = Math.abs(r - predictedEnd);
      if (distance < bestDistance) { bestDistance = distance; end = r; }
    }
    if (legato && Number.isFinite(nextStart) && nextStart > start && end === null) end = nextStart;
    const stop = Math.min(predictedEnd, Number.isFinite(nextStart) && nextStart > start ? nextStart : Infinity,
      end === null ? Infinity : end);
    const trim = Math.min(0.045, n.d * 0.12);
    const core = [];
    const all = [];
    let voicedTime = 0;
    for (let j = Math.max(0, firstAt(samples, start) - 1); j < samples.length && samples[j].left < stop; j++) {
      const s = samples[j];
      if (!voiced(s)) continue;
      voicedTime += Math.max(0, Math.min(s.right, stop) - Math.max(s.left, start));
      if (s.t < start || s.t >= stop) continue;
      const cents = (s.m - n.m) * 100;
      all.push(cents);
      if (s.t >= start + trim && s.t < stop - trim) core.push(cents);
    }
    const coverage = clamp(voicedTime / n.d, 0, 1);
    const pitches = core.length >= 2 ? core : all;
    const center = median(pitches);
    let pitch = 0;
    if (center !== null) {
      const frameQuality = pitches.reduce((s, c) => s + inTune(Math.abs(c)), 0) / pitches.length;
      pitch = 0.64 * inTune(Math.abs(center)) + 0.36 * frameQuality;
    }
    const offset = actual === null ? null : actual - n.t;
    const duration = end === null || actual === null ? null : end - actual - n.d;
    const onsetTolerance = clamp(n.d * 0.12, 0.040, 0.070);
    const onsetScore = offset === null ? 0 : accuracy(offset, onsetTolerance, clamp(n.d * 0.65, 0.18, 0.35));
    const durationTolerance = clamp(n.d * 0.13, 0.055, 0.15);
    const durationScore = duration === null ? coverage * 65 : accuracy(duration, durationTolerance, Math.max(0.16, n.d * 0.65));
    const rhythm = 0.74 * onsetScore + 0.26 * durationScore;
    const flags = [];
    if (coverage < 0.27 || center === null) {
      flags.push('漏唱');
    } else {
      if (coverage < 0.67) flags.push('发声不完整');
      if (Math.abs(center) >= 42) flags.push(center > 0 ? '音高偏高' : '音高偏低');
      if (offset === null) flags.push('起音不清');
      else if (Math.abs(offset) > Math.max(0.075, onsetTolerance * 1.35)) flags.push(offset < 0 ? '抢拍' : '拖拍');
      if (duration !== null && Math.abs(duration) > durationTolerance * 1.5) flags.push(duration < 0 ? '收音偏早' : '收音偏晚');
    }
    return {
      bar: n.b, t: n.t, m: n.m, coverage: limitScore(100 * coverage),
      pitch: limitScore(pitch), rhythm: limitScore(rhythm),
      cents: center === null ? null : Math.round(center),
      offsetMs: offset === null ? null : Math.round(offset * 1000),
      durationMs: duration === null ? null : Math.round(duration * 1000), flags
    };
  }

  function summarizeIssues(details) {
    const groups = new Map();
    const severity = {'漏唱': 6, '发声不完整': 4, '音高偏高': 4, '音高偏低': 4, '抢拍': 3, '拖拍': 3, '起音不清': 2, '收音偏早': 2, '收音偏晚': 2};
    for (const n of details) {
      for (const label of n.flags) {
        const key = String(n.bar) + '/' + label;
        if (!groups.has(key)) groups.set(key, {bar: n.bar, label, t: n.t, notes: []});
        groups.get(key).notes.push(n);
      }
    }
    return Array.from(groups.values(), g => {
      const count = g.notes.length;
      let detail = '';
      if (g.label.startsWith('音高')) {
        const cents = Math.round(median(g.notes.map(n => Math.abs(n.cents))));
        detail = count + ' 个音' + (g.label.endsWith('高') ? '偏高' : '偏低') + '约 ' + cents + ' 音分';
      } else if (g.label === '抢拍' || g.label === '拖拍') {
        const ms = Math.round(median(g.notes.map(n => Math.abs(n.offsetMs))));
        detail = count + ' 个音起唱' + (g.label === '抢拍' ? '提前' : '推迟') + '约 ' + ms + ' 毫秒';
      } else if (g.label.startsWith('收音')) {
        const ms = Math.round(median(g.notes.map(n => Math.abs(n.durationMs))));
        detail = count + ' 个音的时值' + (g.label.endsWith('早') ? '缩短' : '延长') + '约 ' + ms + ' 毫秒';
      } else if (g.label === '漏唱') detail = count + ' 个音缺少可识别的歌声';
      else if (g.label === '发声不完整') detail = count + ' 个音仅唱出部分时值';
      else detail = count + ' 个音未检测到清晰的起音';
      return {bar: g.bar, label: g.label, detail, count, t: g.t};
    }).sort((a, b) => (severity[b.label] * Math.sqrt(b.count)) - (severity[a.label] * Math.sqrt(a.count)) || a.t - b.t);
  }

  function checkRests(notes, samples, start, end) {
    const issues = [];
    let extraTime = 0, previousEnd = start;
    for (let i = 0; i <= notes.length; i++) {
      const nextStart = i < notes.length ? notes[i].t : end;
      // Leave room for note attacks, releases and pitch-window latency.
      const left = previousEnd + 0.16, right = nextStart - 0.16;
      if (right - left >= 0.30) {
        let onset = null, previous = null, voicedTime = 0, stableTime = 0;
        const finish = () => {
          // Brief sounds and erratic pitch estimates during a breath are common.
          if (voicedTime >= 0.30 && stableTime >= voicedTime * 0.65) {
            const bar = (notes[i - 1] || notes[0]).b;
            issues.push({bar, t: onset, label: '休止时发声', count: 1,
              detail: '休止期间检测到约 ' + voicedTime.toFixed(1) + ' 秒的连续歌声'});
            extraTime += voicedTime;
          }
          onset = previous = null;
          voicedTime = stableTime = 0;
        };
        for (let j = firstAt(samples, left); j < samples.length && samples[j].t < right; j++) {
          const s = samples[j];
          if (!voiced(s) || (Number.isFinite(s.rms) && s.rms < 0.006)) continue;
          if (previous && s.left - previous.right > 0.065) finish();
          if (onset === null) onset = s.t;
          const observed = Math.max(0, Math.min(right, s.right) - Math.max(left, s.left));
          voicedTime += observed;
          if (previous && Math.abs(s.m - previous.m) <= 1.5) stableTime += observed;
          previous = s;
        }
        finish();
      }
      if (i < notes.length) previousEnd = Math.max(previousEnd, notes[i].t + notes[i].d);
    }
    return {issues, extraTime};
  }

  function score(notes, frames, options = {}) {
    const start = Number.isFinite(options.start) ? options.start : -Infinity;
    const end = Number.isFinite(options.end) ? options.end : Infinity;
    const selected = notes.filter(n => Number.isFinite(n.t) && Number.isFinite(n.m) && n.d > 0 &&
      n.t >= start - 0.000001 && n.t < end - 0.000001)
      .map(n => ({ ...n, d: Math.min(n.d, end - n.t) })).sort((a,b) => a.t - b.t);
    const empty = {total: 0, pitch: 0, rhythm: 0, coverage: 0, sungNotes: 0, noteCount: selected.length, issues: [], noteResults: []};
    if (!selected.length) return empty;
    const finalNote = selected[selected.length - 1];
    const begin = Number.isFinite(start) ? start : selected[0].t;
    const stop = Number.isFinite(end) ? end : finalNote.t + finalNote.d;
    const capture = prepareFrames(frames, begin, stop);
    const samples = capture.samples.filter(s => s.t >= start && s.t < end), step = capture.step;
    const {events, releases} = extractEvents(samples, step);
    const starts = matchOnsets(selected, events);
    const noteResults = selected.map((n, i) => evaluateNote(n, i, selected, starts, samples, step, releases));
    let pitchSum = 0, rhythmSum = 0, observedWeight = 0, totalWeight = 0, sungNotes = 0;
    selected.forEach((n, i) => {
      const r = noteResults[i];
      const weight = Math.sqrt(n.d);
      const observed = weight * r.coverage / 100;
      totalWeight += weight;
      observedWeight += observed;
      pitchSum += r.pitch * observed;
      rhythmSum += r.rhythm * observed;
      if (!r.flags.includes('漏唱')) sungNotes++;
    });
    const pitch = observedWeight > 0 ? limitScore(pitchSum / observedWeight) : 0;
    const rests = checkRests(selected, samples, begin, stop);
    const expectedTime = selected.reduce((sum, n) => sum + n.d, 0);
    const restPenalty = rests.extraTime ? clamp(100 * rests.extraTime / (expectedTime + rests.extraTime), 1, 35) : 0;
    const rhythm = observedWeight > 0 ? limitScore(rhythmSum / observedWeight - restPenalty) : 0;
    const coverage = limitScore(100 * observedWeight / totalWeight);
    const total = limitScore((0.60 * pitch + 0.40 * rhythm) * coverage / 100);
    return {total, pitch, rhythm, coverage, sungNotes, noteCount: selected.length,
      issues: summarizeIssues(noteResults).concat(rests.issues), noteResults};
  }

  globalThis.Assessment = Object.freeze({ detect, score, noteName });
})();
