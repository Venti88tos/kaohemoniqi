// Ranges use inclusive bar numbers from the printed scores. Pass numbers count
// actual visits to a printed bar in playback order.
globalThis.EXAM_LIST = {
  qs: {
    group: '第一组', type: '混声合唱与钢琴',
    sections: [
      {from: 8, to: 24, label: '第 8–24 小节'},
      {from: 42, to: 72, label: '第 42–72 小节'}
    ]
  },
  zs: {
    group: '第一组', type: '混声合唱与钢琴',
    sections: [
      {from: 14, to: 37, label: '第 14–37 小节'},
      {from: 41, to: 46, label: '第 41 小节经反复至第 46 小节', fromPass: 1},
      {from: 46, to: 54, label: '第二结尾'}
    ]
  },
  dn: {
    group: '第一组', type: '领唱与混声合唱',
    sections: [
      {from: 6, to: 13, label: '第 6–13 小节'},
      {from: 17, to: 34, label: '第 17–34 小节'},
      {from: 35, to: 52, label: '第 35–52 小节'}
    ]
  },
  mt: {
    group: '第一组', type: '领唱与混声合唱',
    sections: [
      {from: 9, to: 27, label: '前两段主歌'},
      {from: 52, to: 74, label: '第三段主歌与副歌'}
    ]
  },
  cq: {
    group: '第二组', type: '混声合唱与钢琴',
    sections: [
      {from: 5, to: 12, label: '哼鸣'},
      {from: 13, to: 28, label: '第一段主歌'},
      {from: 46, to: 61, label: '第二段主歌'},
      {from: 62, to: 78, label: '第二段副歌'}
    ]
  },
  xh: {
    group: '第二组', type: '混声合唱与钢琴',
    sections: [
      {from: 10, to: 36, label: '第一段主歌与副歌（含反复）'},
      {from: 37, to: 68, label: '第二段主歌与副歌'},
      {from: 68, to: 100, label: '第三段主歌与副歌'},
      {from: 118, to: 149, label: '第四段主歌与副歌'}
    ]
  },
  al: {
    group: '第二组', type: '混声合唱与钢琴',
    sections: [
      {from: 6, to: 22, label: '第一段主歌'},
      {from: 22, to: 35, label: '第一段副歌'},
      {from: 35, to: 51, label: '第二段主歌'},
      {from: 51, to: 63, label: '第二段副歌'}
    ]
  },
  ss: {
    group: '第二组', type: '混声合唱与钢琴',
    sections: [
      {from: 3, to: 11, label: '哼鸣'},
      {from: 18, to: 41, label: '女声段落'},
      {from: 46, to: 69, label: '三送红军'},
      {from: 70, to: 93, label: '九送红军'},
      {from: 101, to: 129, label: '十送红军'}
    ]
  },
  sh: {
    group: '第三组', type: '蒙古民歌合唱',
    sections: [
      {from: 1, to: 44, label: '第一遍主歌与副歌', toPass: 1},
      // The worksheet says 68. Its intended endpoint is the ending, which
      // the printed score places in bar 67.
      {from: 19, to: 67, label: '第二遍第 19 小节至曲终', fromPass: 2}
    ]
  },
  tl: {
    group: '第三组', type: '领唱与混声合唱',
    sections: [
      {from: 1, to: 19, label: '开头'},
      {from: 24, to: 40, label: '第一段主歌与副歌'},
      {from: 41, to: 58, label: '第二段主歌与副歌'},
      {from: 59, to: 77, label: '最后一段副歌'}
    ]
  },
  sun: {
    group: '第三组', type: '音乐剧合唱',
    sections: [
      {from: 9, to: 24, label: '开头三拍子'},
      {from: 26, to: 88, label: '二拍子至领唱前'}
    ]
  },
  sj: {
    group: '第三组', type: '领唱与混声合唱',
    sections: [
      {from: 11, to: 40, label: '第一段主歌与副歌'},
      {from: 41, to: 62, label: '第二段主歌与副歌'},
      {from: 63, to: 74, label: '「爹娘」高潮至曲终'}
    ]
  },
  gan: {
    group: '第四组', type: '陕北民歌合唱',
    sections: [
      {from: 1, to: 19, label: '第一段「哥」前'},
      {from: 19, to: 29, label: '第一段「哥」'},
      {from: 30, to: 53, label: '白脖子、哥叮当叮'},
      {from: 54, to: 75, label: '「你不是」至曲终'}
    ]
  },
  ay: {
    group: '第四组', type: '混声合唱与钢琴',
    sections: [
      {from: 9, to: 25, label: '第一段主歌'},
      {from: 25, to: 46, label: '第二段主歌'},
      {from: 66, to: 114, label: '快板'},
      {from: 114, to: 131, label: '「你的方向」至女高声部进入前'}
    ]
  },
  bj: {
    group: '第四组', type: '领唱与混声合唱',
    sections: [
      {from: 2, to: 22, label: '第一段「啦啦啦」'},
      {from: 25, to: 39, label: '「噜噜噜」至「哒啦哒」（含反复）', fromPass: 1},
      {from: 40, to: 56, label: '女中音「噜噜」至「哒啦啦哒」'},
      {from: 61, to: 84, label: '男高音领唱段'},
      {from: 86, to: 109, label: '终段前'}
    ]
  },
  ll: {
    group: '第五组', type: '领唱与女声合唱',
    sections: [
      {from: 19, to: 36, label: '第一段副歌前'},
      {from: 19, to: 44, label: '第一段主歌连唱副歌'}
    ]
  },
  kq: {
    group: '第五组', type: '领唱与女声合唱',
    sections: [
      {from: 26, to: 91, fromPass: 1, label: '合唱连唱至曲终（含反复、领唱及间奏）'},
      {from: 26, to: 33, fromPass: 1, toPass: 1, label: '第一遍「喀秋莎站在」'},
      {from: 50, to: 57, fromPass: 1, toPass: 1, label: '第一遍「她在歌唱」'},
      {from: 26, to: 33, fromPass: 2, toPass: 2, label: '第二遍「去向远方」'},
      {from: 50, to: 57, fromPass: 2, toPass: 2, label: '第二遍「勇敢战斗」'},
      {from: 60, to: 91, label: '结尾合唱「正当梨花」'}
    ]
  }
};
