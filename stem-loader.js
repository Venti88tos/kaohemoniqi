'use strict';
(() => {
  const loaded = new Map();
  const pending = new Map();
  const mediaRoot = document.querySelector('meta[name="choir-media-root"]')?.content;
  globalThis.receiveMuseStems = (song, tracks) => {
    loaded.set(song, tracks);
    if (loaded.size > 2) loaded.delete(loaded.keys().next().value);
  };
  globalThis.loadMuseStems = async song => {
    if (!Object.hasOwn(REPERTOIRE, song)) throw Error('没有找到这首曲目的乐谱。');
    if (loaded.has(song)) return loaded.get(song);
    const embedded = document.getElementById('muse-audio-' + song);
    if (embedded) {
      const data = JSON.parse(embedded.textContent);
      receiveMuseStems(song, data); return data;
    }
    if (!pending.has(song)) {
      const readBank = mediaRoot && /^https?:$/.test(location.protocol)
        ? async () => {
          const response = await fetch(mediaRoot + '/' + encodeURIComponent(song) + '/index.json');
          if (!response.ok) throw Error('无法加载所选曲目的音轨目录，请检查网络后重试。');
          const data = await response.json();
          if (!REPERTOIRE[song].tracks.every(t => Array.isArray(data[t.id]?.parts))) {
            throw Error('此曲的音轨目录不完整。');
          }
          receiveMuseStems(song, data);
          return data;
        }
        : () => new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'muse-stems/' + encodeURIComponent(song) + '.js';
        script.onload = () => { script.remove(); loaded.has(song) ? resolve(loaded.get(song)) : reject(Error('此曲的音轨数据不完整。')); };
        script.onerror = () => { script.remove(); reject(Error('无法读取这首曲目的 MuseSounds 音轨，请重新打开完整的离线版或启动程序。')); };
        document.head.append(script);
      });
      pending.set(song, readBank().finally(() => pending.delete(song)));
    }
    return pending.get(song);
  };
})();
