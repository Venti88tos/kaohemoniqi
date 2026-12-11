"use strict";
globalThis.MarkView = (() => {
  const sourceNames = {
    '手动': '手动标记',
    '自动': '自动识别',
    manual: '手动标记',
    auto: '自动识别',
    mixed: '手动标记、自动识别',
    both: '手动标记、自动识别',
  };

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content) node.textContent = content;
    return node;
  }

  function rangeText(song, first, last) {
    const start = song.bars[first], end = song.bars[last];
    const number = bar => {
      const repeated = song.bars.some(other => other.b === bar.b && other.pass > 1);
      return repeated ? bar.b + '（第 ' + bar.pass + ' 遍）' : String(bar.b);
    };
    if (first === last) return '第 ' + number(start) + ' 小节';
    return '第 ' + number(start) + ' 至 ' + number(end) + ' 小节';
  }

  function action(title, style, context, callback) {
    const button = element('button', 'action ' + style, title);
    button.type = 'button';
    button.setAttribute('aria-label', title + '，' + context);
    button.addEventListener('click', callback);
    return button;
  }

  function render(container, records, {practice, remove}) {
    const list = element('ul', 'mark-list');
    for (const record of records) {
      const song = globalThis.REPERTOIRE[record.song];
      const part = song?.tracks.find(t => t.id === record.part);
      if (!part || !song.bars[record.first] || !song.bars[record.last]) continue;

      const row = element('li', 'mark-item');
      const info = element('div', 'mark-info');
      info.append(element('h3', '', song.title));
      const range = rangeText(song, record.first, record.last);
      info.append(element('p', 'mark-range', part.name + ' · ' + range));

      const sources = Array.isArray(record.source) ? record.source : [record.source];
      const origin = sources.map(s => sourceNames[s] ?? s).filter(Boolean).join('、');
      const reasons = Array.isArray(record.reasons) ? record.reasons.join('、') : record.reasons;
      info.append(element('p', 'mark-reasons', [origin, reasons].filter(Boolean).join(' · ')));

      const context = song.title + '，' + part.name + '，' + range;
      const actions = element('div', 'mark-actions');
      actions.append(action('练这一段', 'mark-practice', context, () => practice(record)));
      actions.append(action('移除', 'mark-remove', context, () => remove(record)));
      row.append(info, actions);
      list.append(row);
    }
    const empty = element('p', 'marks-empty', '还没有标记。可在考核模拟器中选择曲目、声部和小节，再点“标记所选段”。');
    container.replaceChildren(list.childElementCount ? list : empty);
  }

  return {render};
})();
