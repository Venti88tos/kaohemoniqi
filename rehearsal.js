// Utilities for a score in performance order. Printed measure numbers can recur after a repeat.
globalThis.Rehearsal = (() => {
  function barIndex(song,time){
    let lo=0,hi=song.bars.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(song.bars[mid].t<=time+.00001)lo=mid+1;else hi=mid;}
    return Math.max(0,lo-1);
  }
  function range(song,spec){
    const bars=song.bars;
    const first=spec.whole?0:bars.findIndex(b=>b.b===spec.from && (!spec.fromPass||b.pass===spec.fromPass));
    const last=spec.whole?bars.length-1:bars.findIndex((b,i)=>i>=first&&b.b===spec.to&&(!spec.toPass||b.pass===spec.toPass));
    if(first<0||last<first)return {...spec,valid:false,start:0,end:0};
    return {...spec,from:bars[first].b,to:bars[last].b,first,last,start:bars[first].t,end:bars[last+1]?.t??song.duration,valid:true};
  }
  function notes(song,track,r){
    if(!r.valid)return [];
    return track.notes.filter(n=>n.t+n.d>r.start+.001&&n.t<r.end-.001).map(n=>{
      const t=Math.max(r.start,n.t);
      return {...n,t,d:Math.min(r.end,n.t+n.d)-t,b:song.bars[barIndex(song,t)].b};
    });
  }
  function sibling(a,b){
    // Sectional divisi can share a complete unison line in a passage.
    function family(t){if(['I','II'].includes(t.id))return 'upper';if(['III','IV'].includes(t.id))return 'lower';return /^[SATB](?=\d|$)/i.exec(t.id)?.[0].toUpperCase();}
    const f=family(a);
    return f&&f===family(b);
  }
  function unison(reference,other,r){
    let common=0,first=0,duration=0;
    for(const n of reference){
      duration+=n.d;
      while(first<other.length&&other[first].t+other[first].d<=n.t)first++;
      for(let i=first;i<other.length&&other[i].t<n.t+n.d;i++){
        const a=other[i];
        if(a.m===n.m)common+=Math.max(0,Math.min(n.t+n.d,a.t+a.d)-Math.max(n.t,a.t));
      }
    }
    let otherTime=0;
    for(const n of other)otherTime+=Math.max(0,Math.min(r.end,n.t+n.d)-Math.max(r.start,n.t));
    return common/Math.max(duration,otherTime,.001);
  }
  function mix(song,track,r,reference=notes(song,track,r)){
    const muted=[],backing=[];
    for(const other of song.tracks){
      if(other===track){muted.push(other);continue;}
      const sunSopranos=song.id==='sun'&&[track.id,other.id].every(id=>['S1','S2'].includes(id));
      if(other.selectable&&sibling(track,other)&&(sunSopranos||unison(reference,other.notes,r)>=.9))muted.push(other);
      else backing.push(other);
    }
    return {muted,backing};
  }
  function prelude(song,r,measures){
    const bar=song.bars[r.first];
    if(!bar||!(bar.step>0)||!(bar.beats>=1))throw Error('这个选段缺少有效的节拍信息。');
    const bars=Number(measures)===2?2:1;
    return {bars,beats:bar.beats,step:bar.step,count:bars*bar.beats,duration:bars*bar.beats*bar.step};
  }
  function printed(bar){return bar.b+(bar.pass>1?'（第 '+bar.pass+' 遍）':'');}
  return {range,notes,mix,prelude,barIndex,printed};
})();
