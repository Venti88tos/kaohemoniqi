/* Bookmarks use performed measure indices so repeated printed measures stay distinct. */
globalThis.PracticeMarks = (() => {
  'use strict';

  function key(mark) {
    return JSON.stringify([mark.song, mark.part, mark.first, mark.last]);
  }

  function put(records, mark) {
    if (typeof mark?.song !== 'string' || !mark.song || typeof mark.part !== 'string' || !mark.part ||
        !Number.isInteger(mark.first) || !Number.isInteger(mark.last) || mark.first < 0 || mark.last < mark.first) {
      return records;
    }
    const id = key(mark);
    const previous = records.filter(item => key(item) === id);
    const manual = previous.find(item => item.source === '手动');
    const reasons = [...new Set(previous.concat(mark).flatMap(item => item.reasons || []).filter(Boolean))];
    const entry = {...previous[0], ...mark, ...(manual && mark.source !== '手动' ? manual : {}), reasons};
    if (Number.isFinite(mark.updated)) entry.updated = Math.max(mark.updated, previous[0]?.updated || 0);
    return [entry, ...records.filter(item => key(item) !== id)];
  }

  function recommend(song, range, result, {elapsed, partial, frames = []} = {}) {
    const {bars} = song;
    if (!bars[range.first] || !bars[range.last] || range.last < range.first) return [];
    const cutoff = partial && Number.isFinite(elapsed)
      ? Math.min(range.end, range.start + Math.max(0, elapsed))
      : range.end;
    let firstVoice = Infinity, lastVoice = -Infinity, capturedEnd = -Infinity;
    for (const f of frames) {
      if (!(f.t >= range.start && f.t < cutoff)) continue;
      capturedEnd = Math.max(capturedEnd, f.t);
      if (Number.isFinite(f.m)) {
        firstVoice = Math.min(firstVoice, f.t);
        lastVoice = Math.max(lastVoice, f.t);
      }
    }
    if (firstVoice === Infinity) return [];

    // A missed measure between sung measures belongs to the attempt. A long
    // silent tail after the singer stopped does not generate practice tasks.
    const reasonsAt = new Map(), singable = new Set();
    const reached = t => Number.isFinite(t) && t >= range.start && t < cutoff && t <= capturedEnd + 0.04;
    function add(index, t, reasons) {
      if (!Number.isInteger(index) || index < range.first || index > range.last || !reached(t)) return;
      if (bars[index].t > lastVoice || (bars[index + 1]?.t ?? song.duration) <= firstVoice) return;
      if (!reasonsAt.has(index)) reasonsAt.set(index, new Set());
      for (const reason of reasons) if (reason) reasonsAt.get(index).add(reason);
    }
    for (const n of result.noteResults || []) {
      const index = n.bar - 1;
      if (reached(n.t)) singable.add(index);
      if (n.flags?.length) add(index, n.t, n.flags);
    }
    for (const issue of result.issues || []) {
      if (issue.label) add(issue.index, issue.t, [issue.label]);
    }

    function continuous(from, to) {
      for (let i = from + 1; i <= to; i++) {
        if (bars[i].b !== bars[i - 1].b + 1) return false;
      }
      return true;
    }
    const candidates = [];
    for (const [index, reasons] of reasonsAt) {
      // Keep the rest and its nearest singable context together, even when a
      // separate cluster of errors next to it already fills four measures.
      let neighbor = index;
      if (!singable.has(index) && reasons.has('休止时发声')) {
        for (let distance = 1; distance <= 3; distance++) {
          const found = [index + distance, index - distance].find(i =>
            i >= range.first && i <= range.last && singable.has(i) && continuous(Math.min(i, index), Math.max(i, index)));
          if (found !== undefined) { neighbor = found; break; }
        }
      }
      candidates.push({first: Math.min(index, neighbor), last: Math.max(index, neighbor), reasons: [...reasons]});
    }

    const ranges = [];
    for (const candidate of candidates.sort((a, b) => a.first - b.first || a.last - b.last)) {
      const prior = ranges[ranges.length - 1];
      if (prior && candidate.first <= prior.last + 1 && candidate.last - prior.first < 4 &&
          continuous(prior.first, Math.max(prior.last, candidate.last))) {
        prior.last = Math.max(prior.last, candidate.last);
        for (const reason of candidate.reasons) if (!prior.reasons.includes(reason)) prior.reasons.push(reason);
      } else {
        ranges.push(candidate);
      }
    }
    return ranges;
  }

  return Object.freeze({recommend, put, key});
})();
