"use strict";
(() => {
  const $=id=>document.getElementById(id);
  const icon=id=>'<svg aria-hidden="true"><use href="#i-'+id+'"></use></svg>';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
  const fmt=s=>{const n=Math.max(0,Math.round(s));return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');};
  const libraryIds=Object.keys(EXAM_LIST), groups=[...new Set(libraryIds.map(k=>EXAM_LIST[k].group))];
  const micInput = $('inputDevice') && StudioAudio.requestInput && globalThis.MicInput;
  let id='sun',part='S1',selection='0',run=null,last=null,serial=0,reviewAt=null,view='work',saved=[];
  let performanceMode='exam';
  const selectedSpeed=()=>performanceMode==='practice'?Number($('practiceSpeed').value):1;
  let current,reference=[],arrangement={backing:[],muted:[]};
  const song=()=>REPERTOIRE[id];
  const voice=()=>song().tracks.find(t=>t.id===part);
  const label=t=>t.name||t.id;
  const maxBar=()=>Math.max(...song().bars.map(n=>n.b));
  const barAt=t=>song().bars[Rehearsal.barIndex(song(),t)];
  function sectionRange(){return current;}
  function selectedNotes(r){return r===current?reference:Rehearsal.notes(song(),voice(),r);}
  try{
    const data=JSON.parse(localStorage.getItem('hesheng-s1-v1')||'[]');if(Array.isArray(data))saved=data;
    $('countBars').value=localStorage.getItem('hesheng-count-bars')==='2'?'2':'1';
    const speed=localStorage.getItem('hesheng-practice-speed');
    if([...$('practiceSpeed').options].some(o=>o.value===speed))$('practiceSpeed').value=speed;
  }catch{}
  function notice(s,error=false){$('status').textContent=s;$('status').className=error?'error':'';}
  function micUnavailable(){
    if(!window.isSecureContext && location.protocol!=='file:')return '手机录音需要安全连接。请用 Safari 或 Chrome 打开模拟器的 HTTPS 地址。电脑可使用随附的启动程序。';
    if(!navigator.mediaDevices?.getUserMedia)return '当前页面无法调用麦克风。请在 Safari 或 Chrome 中打开模拟器；电脑也可以使用随附的启动程序。';
    return '';
  }
  function interrupt(reason){
    if(!run)return;
    const action=run.kind==='record'?'本次演唱已取消，未计入成绩。请重新开始。':'播放已停止，可重新试听。';
    release();notice(reason+action,true);
  }
  async function requestMic(s){
    const unavailable=micUnavailable();
    if(unavailable)throw Error(unavailable);
    s.awaitingMic=true;
    let stream;
    try{
      stream=micInput ? await micInput.acquire(s.abort.signal) : await navigator.mediaDevices.getUserMedia({
        audio:{channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false
      });
    }finally{s.awaitingMic=false;}
    if(!alive(s)||document.hidden){
      if(micInput) StudioAudio.releaseInput(stream); else stream.getTracks().forEach(t=>t.stop());
      if(alive(s))interrupt('页面已切到后台。');
      return null;
    }
    s.stream=stream;
    const track=stream.getAudioTracks()[0];
    if(!track||track.readyState==='ended')throw Error('麦克风已断开，请检查设备后重新开始。');
    track.onended=()=>{if(alive(s))interrupt('麦克风已断开。');};
    return stream;
  }
  const marksKey='hesheng-practice-marks-v1';
  let bookmarks=[],memoryOnly=false;
  function validMark(m){
    const songData=REPERTOIRE[m?.song];
    return songData && songData.tracks.some(t=>t.selectable&&t.id===m.part)
      &&Number.isInteger(m.first)&&Number.isInteger(m.last)&&m.first>=0&&m.last>=m.first&&m.last<songData.bars.length;
  }
  function readMarks(){
    if(memoryOnly)return bookmarks;
    try{
      const list=JSON.parse(localStorage.getItem(marksKey)||'[]');
      return Array.isArray(list)?list.filter(validMark):bookmarks;
    }catch{return bookmarks;}
  }
  function saveMarks(list){
    bookmarks=list;
    try{localStorage.setItem(marksKey,JSON.stringify(list));memoryOnly=false;}catch{memoryOnly=true;}
    return memoryOnly?'（仅在本页保存）':'';
  }
  function markLabel(m){
    const bars=REPERTOIRE[m.song].bars,left=Rehearsal.printed(bars[m.first]),right=Rehearsal.printed(bars[m.last]);
    return m.first===m.last?'第 '+left+' 小节':'第 '+left+' 至 '+right+' 小节';
  }
  function manualMark(first,last,reasons=[]){
    const record={song:id,part,first,last,source:'手动',reasons,updated:Date.now()};
    if(!validMark(record))return;
    const list=readMarks(),again=list.some(m=>PracticeMarks.key(m)===PracticeMarks.key(record));
    const suffix=saveMarks(PracticeMarks.put(list,record));
    notice((again?'错段本已有此段，已更新标记。':'已加入错段本。')+label(voice())+' · '+markLabel(record)+suffix);
  }
  function markCurrent(){
    if(!run){if(current.valid)manualMark(current.first,current.last);return;}
    if(!run.epoch||StudioAudio.ctx.currentTime<run.epoch||run.kind==='pitch')return;
    const t=clamp(run.range.start+(StudioAudio.ctx.currentTime-run.epoch)*run.speed,run.range.start,run.range.end-.0001);
    const ix=Rehearsal.barIndex(song(),t);
    manualMark(ix,ix);
  }
  function practiceMark(m){
    if(run||!validMark(m))return;
    performanceMode='practice';
    showPage('work');
    if($('groupFilter').value!==EXAM_LIST[m.song].group)$('groupFilter').value='';
    if(id!==m.song)changeSong(m.song);else library(true);
    part=m.part;$('voice').value=part;sectionOptions();
    const a=song().bars[m.first],b=song().bars[m.last];
    $('section').value='custom';$('startBar').value=a.b;$('endBar').value=b.b;
    passes($('startPass'),a.b,false);passes($('endPass'),b.b,true);
    $('startPass').value=String(a.pass||1);$('endPass').value=String(b.pass||1);
    rangeChanged();
    current.label='错段复练';
    $('section').querySelector('option[value="custom"]').textContent='错段复练 · '+markLabel(m);
    notice('已选择错段复练。'+label(voice())+' · '+markLabel(m)+'。'+(reference.length?'点“开始练习”即可跟着标准轨迹唱这一段。':'这段为休止，可试听伴奏练习进拍。'));
  }
  function renderMarks(){
    bookmarks=readMarks();
    MarkView.render($('marksList'),bookmarks,{
      practice:practiceMark,
      remove:m=>{
        saveMarks(readMarks().filter(v=>PracticeMarks.key(v)!==PracticeMarks.key(m)));
        renderMarks();
      }
    });
  }
  function addAutomatic(s,result,elapsed,partial){
    const suggested=PracticeMarks.recommend(song(),s.range,result,{elapsed,partial,frames:s.frames});
    if(!suggested.length)return [];
    let list=readMarks();
    const made=suggested.map(v=>({...v,song:id,part,source:'自动',updated:Date.now()}));
    for(const m of made.slice().reverse())list=PracticeMarks.put(list,m);
    saveMarks(list);
    return made;
  }
  function library(center=false){
    const filter=$('groupFilter').value;
    const block=(g,options=false)=>libraryIds.filter(k=>EXAM_LIST[k].group===g).map(k=>{
      if(options)return '<option value="'+k+'">'+esc(REPERTOIRE[k].title)+'</option>';
      return '<button class="song '+(k===id?'selected':'')+'" data-song="'+k+'" aria-pressed="'+(k===id)+'"><i class="cover '+(groups.indexOf(g)%2?'gan':'sun')+'-cover"></i><span class="song-name"><strong>'+esc(REPERTOIRE[k].title)+'</strong><small>'+esc(EXAM_LIST[k].type)+'</small></span>'+(k===id?'<span class="song-check" aria-hidden="true">✓</span>':'')+'</button>';
    }).join('');
    $('libraryList').innerHTML=groups.filter(g=>!filter||filter===g).map(g=>'<h3 class="library-group">'+esc(g)+'</h3>'+block(g)).join('');
    $('mobileSong').innerHTML=groups.map(g=>'<optgroup label="'+esc(g)+'">'+block(g,true)+'</optgroup>').join('');$('mobileSong').value=id;
    $('songCount').textContent=libraryIds.length+' 首';
    $('libraryList').querySelectorAll('button').forEach(b=>b.onclick=()=>{if(!run&&id!==b.dataset.song)changeSong(b.dataset.song);});
    if(center){const selected=$('libraryList').querySelector('.selected'),list=$('libraryList');if(selected&&list.clientHeight){list.scrollTop+=selected.getBoundingClientRect().top-list.getBoundingClientRect().top-list.clientHeight*.38;}}
  }
  function sectionOptions(){
    const k=$('section').value;
    $('section').innerHTML=EXAM_LIST[id].sections.map((sec,i)=>{
      const r=Rehearsal.range(song(),sec);
      const rests=r.valid&&!voice().notes.some(n=>n.t+n.d>r.start+.001&&n.t<r.end-.001);
      return '<option value="'+i+'">选段 '+(i+1)+' · '+esc(sec.label)+(rests?'（本声部休止）':'')+'</option>';
    }).join('')+'<option value="whole">全曲</option><option value="custom">自选小节</option>';
    if([...$('section').options].some(o=>o.value===k))$('section').value=k;
  }
  function changeSong(k){
    const prior=part;id=k;last=null;reviewAt=null;
    const voices=song().tracks.filter(t=>t.selectable);
    const equivalent={I:'S1',II:'S2',III:'A1',IV:'A2'}, identity=k=>equivalent[k]||k;
    const family=k=>/^[SATB](?=\d|$)/.exec(identity(k))?.[0];
    const preferred=voices.find(t=>t.id===prior)
      ||voices.find(t=>identity(t.id)===identity(prior))
      ||voices.find(t=>family(prior)&&family(t.id)===family(prior))
      ||voices.find(t=>/solo/i.test(prior)&&/solo/i.test(t.id))
      ||voices.find(t=>t.id==='S1'||t.id==='S')||voices[0];
    part=preferred.id;
    $('voice').innerHTML=voices.map(t=>'<option value="'+esc(t.id)+'">'+esc(/^[SATB]\d?$/.test(t.id)?t.id+' · '+label(t):label(t))+'</option>').join('');$('voice').value=part;
    $('title').textContent=song().title;$('group').textContent=EXAM_LIST[id].group+' ／ '+EXAM_LIST[id].type;
    $('startBar').min=$('endBar').min=Math.min(...song().bars.map(b=>b.b));$('startBar').max=$('endBar').max=maxBar();
    $('startBar').value=song().bars[0].b;$('endBar').value=Math.min(8,maxBar());
    sectionOptions();$('section').value='0';library(true);rangeChanged();
  }
  function passes(select,b,auto){
    const old=select.value, matches=song().bars.filter(v=>v.b===b);
    select.parentElement.hidden=matches.length<2;
    select.innerHTML=(auto?'<option value="">顺次到达</option>':'')+matches.map((v,i)=>'<option value="'+(v.pass||i+1)+'">第 '+(v.pass||i+1)+' 遍</option>').join('');
    if([...select.options].some(o=>o.value===old))select.value=old;
    return matches.length>1?Number(select.value)||undefined:undefined;
  }
  function rangeChanged(){
    $('section').querySelector('option[value="custom"]').textContent='自选小节';
    selection=$('section').value;$('custom').hidden=selection!=='custom';last=null;reviewAt=null;$('report').hidden=true;
    let spec;
    if(selection==='whole')spec={whole:true,label:'全曲'};
    else if(selection==='custom'){
      const from=$('startBar').valueAsNumber,to=$('endBar').valueAsNumber;
      spec={from,to,label:'自选小节',fromPass:passes($('startPass'),from,false),toPass:passes($('endPass'),to,true)};
    }else spec=EXAM_LIST[id].sections[Number(selection)];
    current=Rehearsal.range(song(),spec);reference=Rehearsal.notes(song(),voice(),current);
    arrangement=Rehearsal.mix(song(),voice(),current,reference);
    const r=current,first=reference[0],muted=arrangement.muted.map(label).join('、');
    const fromText=r.valid?Rehearsal.printed(song().bars[r.first]):'';
    const toText=r.valid?Rehearsal.printed(song().bars[r.last]):'';
    $('rangeBars').textContent=r.valid?'第 '+fromText+'–'+toText+' 小节':'小节范围无效';
    $('ensemble').textContent='伴奏中已移除'+muted;
    $('mixNote').textContent='MuseSounds 伴奏保留'+arrangement.backing.map(label).join('、')+'。同组分声部的同音时长达到 90% 时，会一并静音。示范由 Harmon Mute Trumpet 居中领奏，伴奏音量降低 12 dB。'+(id==='sh'?'本曲的响指采用 Muse Percussion 的 Clap 音色。第 66–67 小节为节奏喊词，可跟随节奏演唱并回听。':'');
    $('voiceTitle').textContent=label(voice());$('legendVoice').textContent=label(voice())+' 标准音';
    $('pitchName').textContent=first?Assessment.noteName(first.m):'—';
    $('pitchCue').setAttribute('aria-label',first?'试听起唱音 '+Assessment.noteName(first.m):'本段没有起唱音');
    if(!r.valid)notice('所填小节或遍次无法组成连续的播放区间，请调整起止位置。',true);
    else if(!first)notice(id==='sh'&&r.from>=66?'本段为节奏喊词，可以试听伴奏。':'这个声部在本选段全部休止。可以试听伴奏，或改选含有唱段的小节。');
    else notice('戴好耳机。先听起唱音，再跟随预备拍进入选段。');
    sync();draw();
  }
  function sync(){
    const r=sectionRange(),busy=!!run;
    micInput?.sync?.(busy);
    const testing=Boolean(micInput?.busy);
    const speed=selectedSpeed(),first=reference[0];
    $('practiceSpeedField').hidden=performanceMode!=='practice';
    $('practiceSpeed').disabled=busy||performanceMode!=='practice';
    $('progress').disabled=busy?!run.playback:!last;
    $('rangeTime').textContent=fmt((r.end-r.start)/speed);
    const entryDelay=first?(first.t-r.start)/speed:0;
    $('entryInfo').textContent=first?'第 '+Rehearsal.printed(barAt(first.t))+' 小节进入'+(entryDelay>.12?' · 开段后 '+Number(entryDelay.toFixed(1))+' 秒':''):'本段休止';
    document.querySelectorAll('.song,#mobileSong,#groupFilter,#section,#voice,#countBars,#startPass,#endPass,#startBar,#endBar,#latency,#historyNav,#marksNav,#report button').forEach(b=>b.disabled=busy);
    $('examMode').checked=performanceMode==='exam';$('practiceMode').checked=performanceMode==='practice';
    $('examMode').disabled=$('practiceMode').disabled=busy;
    $('markRange').disabled=!r.valid||(busy&&(run.loading||!run.epoch||StudioAudio.ctx.currentTime<run.epoch||run.kind==='pitch'));
    $('markRange').querySelector('span').textContent=busy?'标记当前小节':'标记所选段';
    $('pitchCue').disabled=testing||busy||!reference.length;
    $('guide').disabled=testing||(busy&&run.kind!=='guide')||!reference.length;
    $('backing').disabled=testing||(busy&&run.kind!=='backing')||!r.valid;
    $('start').disabled=testing||(!busy&&(!r.valid||!reference.length));
    const canSubmit=run?.kind==='record'&&run.epoch&&StudioAudio.ctx.currentTime>run.epoch;
    $('start').innerHTML=icon(busy?'stop':'mic')+'<span>'+(busy?(canSubmit?(run.intent==='practice'?'结束练习':'提前交卷'):run.loading?'取消准备':'停止'):(performanceMode==='practice'?'开始练习':'开始考核'))+'</span>';
    $('guide').innerHTML=icon(run?.kind==='guide'?'stop':'play')+'<span>'+(run?.kind==='guide'?'停止示范':'听声部示范')+'</span>';
    $('backing').innerHTML=icon(run?.kind==='backing'?'stop':'phone')+'<span>'+(run?.kind==='backing'?'停止伴奏':'试听伴奏')+'</span>';
    $('mode').textContent=run?(run.loading?'准备中':({record:run.intent==='practice'?'练习中':'考核中',guide:'声部示范',backing:'伴奏试听',mine:'录音回听',pitch:'起唱音'})[run.kind]):last&&reviewAt!==null?(last.intent==='practice'?'练习回顾':'考核回顾'):(performanceMode==='practice'?'待练习':'待考核');
    $('mode').className='mode'+(run?.kind==='record'&&!run.loading?' live':'');
  }
  const alive=s=>run===s&&s.token===serial;
  function release(){
    serial++;run?.abort.abort();StudioAudio.stop();StudioAudio.detach();
    if(run){
      if(run.stream){
        if(micInput) StudioAudio.releaseInput(run.stream); else run.stream.getTracks().forEach(t=>t.stop());
      }
      reviewAt=run.returnReview;
      if(last)$('report').hidden=false;
    }
    run=null;sync();draw();
  }
  function closeRun(manual){
    const s=run;if(!s)return;
    if(s.kind==='record'&&!s.loading&&s.epoch&&StudioAudio.ctx.currentTime>s.epoch+.12){
      finish(s,manual);return;
    }
    release();notice(manual?'已停止，可重新选择或开始演唱。':'播放结束，可重新选择或开始演唱。');
  }
  function chooseMode(intent){
    if(run)return;
    performanceMode=intent;reviewAt=null;sync();draw();
    notice(intent==='practice'?'跟唱练习会同时显示标准旋律和你的实唱轨迹。':'背谱考核会隐藏标准旋律，交卷后可以查看对照。');
  }
  function friendly(e){
    if(['NotAllowedError','SecurityError'].includes(e.name))return '麦克风权限未开启。请在浏览器的网站设置中允许麦克风，再点开始。若从聊天软件打开，请改用 Safari 或 Chrome。';
    if(['NotReadableError','AbortError'].includes(e.name))return '麦克风暂时无法读取，请检查输入设备后重试。';
    if(['NotFoundError','OverconstrainedError'].includes(e.name))return '没有找到可用麦克风，请连接输入设备后重试。';
    return e.message||'声音设备未能启动。';
  }
  async function begin(kind,override){
    if(micInput?.busy)return;
    if(run){closeRun(true);return;}
    let r=override||sectionRange();if(!r.valid)return;
    if(kind==='mine'&&last?.partial){
      r={...r,end:Math.min(r.end,last.range.start+last.elapsed)};
      if(r.end<=r.start){notice('交卷时尚未唱到这一小节。');return;}
    }
    const notes=selectedNotes(r),first=notes[0];
    if(!first&&['record','guide','pitch'].includes(kind)){notice('这个声部在本段休止。请选择其他选段。');return;}
    // Report replays follow the tempo of the recorded take, including individual bars.
    const speed=override&&last?last.speed:selectedSpeed();
    const duration=(r.end-r.start)/speed;
    const s={kind,intent:performanceMode,speed,returnReview:reviewAt,range:r,token:++serial,loading:true,frames:[],epoch:0,abort:new AbortController()};
    run=s;reviewAt=null;sync();notice(kind==='record'?'正在准备伴奏并请求麦克风权限…':'正在准备音频…');
    if(kind==='record')$('report').hidden=true;
    draw();
    try{
      const [ctx,stream]=await Promise.all([StudioAudio.open(),kind==='record'?requestMic(s):null]);
      if(!alive(s))return;
      StudioAudio.volume(Number($('volume').value)/100);
      if(kind==='pitch'){
        s.loading=false;s.epoch=ctx.currentTime+.035;
        StudioAudio.pitch(s.epoch,first.m);sync();notice('起唱音 '+Assessment.noteName(first.m)+'。');
        s.firstPitch=first.m;s.finishAt=s.epoch+.825;
        return;
      }
      const guide=kind==='guide';
      const prepare=()=>ScorePlayer.prepare(ctx,arrangement.backing,r.start,r.end,{
        songId:id,lead:guide?voice():undefined,guide,speed,signal:s.abort.signal
      });
      let buffer;
      if(kind==='record'){
        notice('麦克风已连接，正在准备所选伴奏…');
        const tr=stream.getAudioTracks()[0];
        s.delay=clamp((ctx.outputLatency||ctx.baseLatency||0)+(tr.getSettings?.().latency||0),0,.24)+clamp(Number($('latency').value)||0,-250,700)/1000;
        const low=notes.reduce((m,n)=>Math.min(m,n.m),128);
        s.rate=ctx.sampleRate;s.inputWindow=new Float32Array(Math.round(s.rate*(low<52 ? .064 : .043)));s.buffered=0;
        s.take=ctx.createBuffer(1,Math.ceil((duration+.10)*s.rate),s.rate);
        const attached=await StudioAudio.attach(stream,(t,data)=>collect(s,t,data),tr.onended,s.abort.signal);
        if(!alive(s)){StudioAudio.detach(attached);return;}
        buffer=await prepare();if(!alive(s))return;
      }else if(kind!=='mine'){buffer=await prepare();if(!alive(s))return;}
      if(ctx.state!=='running'){await StudioAudio.resume();if(!alive(s))return;}
      const listenOnly=kind==='mine'||Boolean(override);
      const audibleAt=ctx.currentTime+.09;
      s.epoch=audibleAt;s.loading=false;
      if(!listenOnly){
        s.prep=Rehearsal.prelude(song(),r,$('countBars').value);
        s.prep.step/=speed;s.prep.duration/=speed;
        s.firstPitch=first?.m;s.beatsAt=audibleAt+(first ? .94 : 0);
        if(first)StudioAudio.pitch(audibleAt,first.m);
        for(let i=0;i<s.prep.count;i++)StudioAudio.click(s.beatsAt+i*s.prep.step,i%s.prep.beats===0);
        s.epoch=s.beatsAt+s.prep.duration;
      }
      if(kind==='record'){
        StudioAudio.play(buffer,s.epoch,0,duration);
        s.finishAt=s.epoch+duration+Math.max(.20,s.delay+.12);
        s.requiredMicEnd=s.epoch+duration+s.delay;
      }else{
        const recorded=kind==='mine';
        s.playback={audio:recorded?last.take:buffer,offset:recorded?(r.start-last.range.start)/speed:0,duration,recorded};
        const cursor=s.returnReview;
        const elapsed=recorded&&override===last.range&&cursor>r.start&&cursor<r.end?(cursor-r.start)/speed:0;
        schedulePlayback(s,elapsed,s.epoch);
      }
      notice(listenOnly?(kind==='mine'?'正在回听本次演唱。':'正在播放该小节的弱音小号示范与伴奏。'):(first?'先听起唱音 '+Assessment.noteName(first.m)+'，':'')+'跟随 '+s.prep.bars+' 小节预备拍进入。');
      sync();draw();
      if(kind==='record'&&matchMedia('(max-width:670px)').matches){
        const monitor=$('plot').closest('.monitor');
        if(monitor.getBoundingClientRect().bottom>innerHeight)monitor.scrollIntoView({block:'end'});
      }
    }catch(e){if(alive(s)){release();notice(friendly(e),true);}}
  }
  function collect(s,at,data){
    if(!alive(s))return;
    micInput?.level?.(data);
    if(!s.epoch)return;
    s.micEnd=at+data.length/s.rate;
    const seconds=at-s.epoch-s.delay;
    if(seconds>s.take.duration+.4||seconds+data.length/s.rate<-.4)return;
    // Record at the microphone sample rate. Only timestamps on the score use the tempo multiplier.
    const pos=Math.round(seconds*s.rate), lo=Math.max(0,-pos), hi=Math.min(data.length,s.take.length-pos);
    if(hi>lo)s.take.getChannelData(0).set(data.subarray(lo,hi),Math.max(0,pos));
    const buf=s.inputWindow, n=Math.min(data.length,buf.length);
    buf.copyWithin(0,n);buf.set(data.subarray(data.length-n),buf.length-n);
    s.buffered=Math.min(buf.length,s.buffered+n);
    if(s.buffered===buf.length){
      let energy=0;for(const v of data)energy+=v*v;
      const center=seconds+(data.length-buf.length/2)/s.rate;
      if(center>=0)s.frames.push({t:s.range.start+center*s.speed,m:Assessment.detect(buf,s.rate),rms:Math.sqrt(energy/data.length)});
    }
  }
  function finish(s,manual){
    const elapsed=clamp((StudioAudio.ctx.currentTime-s.epoch)*s.speed,0,s.range.end-s.range.start);
    const partial=manual&&elapsed<s.range.end-s.range.start-.15*s.speed;
    release();
    if(!s.frames.some(f=>f.t>=s.range.start&&f.t<s.range.end)){
      notice('没有收到麦克风采样，本次未计分。请确认输入设备后重新开始。',true);return;
    }
    // Score by playback measure so feedback can replay the right pass of a repeat.
    const events=selectedNotes(s.range).map(n=>({...n,b:Rehearsal.barIndex(song(),n.t)+1}));
    // The final two bars of 四海 contain rhythm-only calls. The score carries them
    // on a percussion staff, so treat performing them as neither missing pitch nor singing in a rest.
    const callStart=id==='sh'?song().bars.find(bar=>bar.b===66)?.t:undefined;
    const scoreEnd=Math.min(s.range.end,callStart??s.range.end);
    // Judge actual elapsed milliseconds, then place feedback back on the printed score.
    const seconds=t=>(t-s.range.start)/s.speed;
    const result=Assessment.score(
      events.map(n=>({...n,t:seconds(n.t),d:n.d/s.speed})),
      s.frames.map(f=>({...f,t:seconds(f.t)})),
      {start:0,end:seconds(scoreEnd)}
    );
    for(const item of [...result.noteResults,...result.issues])item.t=s.range.start+item.t*s.speed;
    for(const issue of result.issues){
      issue.index=Rehearsal.barIndex(song(),issue.t);
      issue.bar=Rehearsal.printed(song().bars[issue.index]);
    }
    const suggested=addAutomatic(s,result,elapsed,partial);
    last={song:id,part,intent:s.intent,speed:s.speed,range:s.range,frames:s.frames,take:s.take,result,partial,elapsed,suggested};
    reviewAt=s.range.start;
    const rec={title:song().title,intent:s.intent,speed:s.speed,voice:label(voice()),from:Rehearsal.printed(song().bars[s.range.first]),to:Rehearsal.printed(song().bars[s.range.last]),label:s.range.label,when:Date.now(),partial,total:result.total,pitch:result.pitch,rhythm:result.rhythm,coverage:result.coverage,issues:result.issues.slice(0,10)};
    saved=[rec,...saved].slice(0,30);
    let stored=true;try{localStorage.setItem('hesheng-s1-v1',JSON.stringify(saved));}catch{stored=false;}
    showReport();
    notice((s.intent==='practice'?(partial?'已结束练习，完整度按所选范围计算。':'练习完成。'):(partial?'已提前交卷，未唱部分计入本次完整度。':'考核完成。'))+(stored?' 可回听录音并查看下方小节反馈。':' 浏览器无法保存记录，本次结果仍可查看。'));
    sync();draw();
  }
  function showReport(){
    const re=last.result, report=$('report');
    const items=re.issues.map((v,i)=>'<li><div><strong>第 '+v.bar+' 小节 · '+esc(v.label)+'</strong><p>'+esc(v.detail)+'</p></div><div class="issue-actions"><button class="action" data-i="'+i+'" data-type="guide">听标准音</button><button class="action" data-i="'+i+'" data-type="mine">听我的</button><button class="action" data-save-issue="'+i+'">标记小节</button></div></li>');
    report.innerHTML='<div class="row-flex"><h2>'+((last.intent==='practice')?'本次练习报告 · '+last.speed+'×':'本次考核报告')+'</h2><button class="action" id="listenMine">'+icon('play')+'回听我的演唱</button></div><div class="metrics">'+[['综合评分',re.total],['音准',re.pitch],['节奏',re.rhythm],['演唱完整度',re.coverage+'%']].map(x=>'<div class="metric"><span>'+x[0]+'</span><b>'+x[1]+'</b></div>').join('')+'</div><p>综合评分按音准 60%、节奏 40% 加权，再乘以演唱完整度。识别到 '+re.sungNotes+' / '+re.noteCount+' 个音。</p><h3>小节反馈</h3>'+(items.length?'<ul class="issues">'+items.slice(0,5).join('')+'</ul>'+(items.length>5?'<details><summary>其余 '+(items.length-5)+' 项反馈</summary><ul class="issues">'+items.slice(5).join('')+'</ul></details>':''):'<p>本次未发现达到提示阈值的偏差。</p>');
    if(last.suggested.length){
      const panel=document.createElement('section');panel.className='report-marks';
      panel.innerHTML='<h3>本次错段</h3><p>'+last.suggested.length+' 个段落已加入错段本'+(memoryOnly?'（仅本页）':'')+'。</p>';
      for(const m of last.suggested.slice(0,3)){
        const row=document.createElement('div');row.className='row-flex';
        const text=document.createElement('span');text.textContent=markLabel(m)+' · '+m.reasons.join('、');
        const btn=document.createElement('button');btn.className='action';btn.textContent='练这一段';btn.onclick=()=>practiceMark(m);
        row.append(text,btn);panel.append(row);
      }
      const anchor=report.querySelector('h3');report.insertBefore(panel,anchor);
    }
    report.querySelectorAll('[data-save-issue]').forEach(btn=>btn.onclick=()=>{
      const issue=re.issues[Number(btn.dataset.saveIssue)];manualMark(issue.index,issue.index,[issue.label]);
      btn.textContent='已标记';
    });
    report.hidden=false;
    $('listenMine').onclick=()=>begin('mine',last.range);
    report.querySelectorAll('[data-i]').forEach(btn=>btn.onclick=()=>{
      if(run){closeRun(true);return;}
      const index=re.issues[Number(btn.dataset.i)].index,bar=song().bars[index];
      const r={...last.range,first:index,last:index,from:bar.b,to:bar.b,start:Math.max(last.range.start,bar.t),end:Math.min(last.range.end,song().bars[index+1]?.t??song().duration)};
      reviewAt=r.start;begin(btn.dataset.type,r);
    });
  }
  function showPage(next){
    if(run||micInput?.busy)return;
    view=next;
    $('workspace').hidden=next!=='work';$('history').hidden=next!=='history';$('marksPage').hidden=next!=='marks';
    $('pageTitle').textContent={work:'考核模拟器',history:'考核记录',marks:'错段本'}[next];
    for(const [pageId,tabId] of [['work','workNav'],['history','historyNav'],['marks','marksNav']]){
      $(tabId).classList.toggle('active',next===pageId);
      if(next===pageId)$(tabId).setAttribute('aria-current','page');else $(tabId).removeAttribute('aria-current');
    }
    if(next==='work'){draw();return;}
    if(next==='marks'){renderMarks();return;}
    $('historyList').innerHTML=saved.length?saved.map(rec=>'<div class="hist-row"><div><strong>'+esc(rec.title)+' · '+esc(rec.voice||'女高音一部')+' · '+(rec.intent==='practice'?'练习 '+esc(rec.speed||1)+'×':'考核')+' · '+esc(rec.label)+'</strong><p>'+esc(new Date(rec.when).toLocaleString('zh-CN',{hour12:false}))+' · 第 '+esc(rec.from)+'–'+esc(rec.to)+' 小节'+(rec.partial?(rec.intent==='practice'?' · 提前结束':' · 提前交卷'):'')+'</p><details><summary>查看反馈</summary><p>音准 '+esc(rec.pitch)+' 分　节奏 '+esc(rec.rhythm)+' 分　完整度 '+esc(rec.coverage)+'%</p>'+(rec.issues||[]).map(v=>'<p>第 '+esc(v.bar)+' 小节 · '+esc(v.detail)+'</p>').join('')+'</details></div><span class="hist-score">'+esc(rec.total)+' 分</span></div>').join(''):'<p class="empty">完成一次考核或练习后，可以在这里查看成绩和小节反馈。</p>';
  }
  function draw(){
    if(view!=='work')return;
    const s=run,r=s?.range||sectionRange(), c=$('plot'),w=c.clientWidth,h=c.clientHeight;
    if(!(w>0&&h>0))return;
    const dpr=Math.min(window.devicePixelRatio||1,2);
    if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);}
    const g=c.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
    const reviewing=!s&&last&&reviewAt!==null;
    const showTarget=s?(s.kind==='guide'||s.kind==='mine'||s.intent==='practice'):(performanceMode==='practice'||Boolean(reviewing));
    $('correctLegend').hidden=!showTarget;
    c.setAttribute('aria-label',showTarget?'标准旋律与实唱音高对照':'背谱考核的实唱音高轨迹');
    const ct=s?.seekPreview??(s&&!s.loading?StudioAudio.ctx.currentTime-s.epoch:0);
    const speed=s?.speed??(reviewing?last.speed:selectedSpeed());
    const now=r.start+(s?Math.max(0,ct)*speed:Math.max(0,(reviewAt??r.start)-r.start));
    const span=Math.min(r.end-r.start,Math.max(4.5,Math.min(9,(w-40)/74)))||6;
    const base=clamp(now-span*(s?.kind==='record'&&s.intent==='exam' ? .72 : .25),r.start,Math.max(r.start,r.end-span));
    const right=base+span,left=40,top=9,bottom=h-22;
    const x=t=>left+(t-base)/span*(w-left-3);
    const notes=voice().notes.filter(n=>n.t<right+.01&&n.t+n.d>base&&n.t<r.end);
    const lo=reference.length?reference.reduce((v,n)=>Math.min(v,n.m),128):52;let min=Math.floor((lo-4)/6)*6,max=min+30;
    if(showTarget&&notes.length){const mid=(Math.min(...notes.map(n=>n.m))+Math.max(...notes.map(n=>n.m)))/2;min=Math.floor((mid-8)/2)*2;max=min+18;}
    const y=m=>bottom-(m-min)/(max-min)*(bottom-top);
    g.font='11px -apple-system, BlinkMacSystemFont, sans-serif';g.lineWidth=1;g.textBaseline='middle';
    for(let n=min;n<=max;n++){if(![0,4,7].includes((n+120)%12))continue;const yy=y(n);
      g.strokeStyle='#36574a';g.beginPath();g.moveTo(left,yy);g.lineTo(w,yy);g.stroke();g.fillStyle='#c2d5c9';g.fillText(Assessment.noteName(n),1,yy);}
    let lastLabel=-100;
    for(const bar of song().bars){if(bar.t<base-.001||bar.t>right+.001||bar.t>=r.end-.001)continue;
      const xx=x(bar.t);g.strokeStyle='#446555';g.beginPath();g.moveTo(xx,top);g.lineTo(xx,bottom+2);g.stroke();
      if(xx-lastLabel>39&&xx<w-27){g.fillStyle='#adc4b5';g.fillText('m.'+bar.b,xx+3,h-9);lastLabel=xx;}}
    g.save();g.beginPath();g.rect(left,0,w-left,bottom+3);g.clip();
    if(showTarget&&!notes.length&&!s&&r.valid){
      const first=voice().notes.find(n=>n.t>=right&&n.t<r.end);
      g.fillStyle='#d3e6d5';g.font='13px -apple-system, sans-serif';g.textAlign='center';
      g.fillText(first?'本声部休止 · 第 '+first.b+' 小节进入':'本声部休止',(w+left)/2,(top+bottom)/2);g.textAlign='left';
    }
    if(showTarget){
      g.strokeStyle='#a3dfae';g.lineWidth=5;g.lineCap='round';
      for(const n of notes){const a=x(Math.max(n.t,base)),b=x(Math.min(n.t+n.d,right,r.end));if(b<a)continue;const yy=y(n.m);
        g.beginPath();g.moveTo(a+1.5,yy);g.lineTo(Math.max(a+1.6,b-1.5),yy);g.stroke();}
    }
    const frames=s?.kind==='record'?s.frames:(reviewing||s?.kind==='mine'||s?.kind==='guide'?last?.frames:null);
    if(frames&&(s?.kind==='record'||!s||s.kind==='mine'||s.kind==='guide')){
      let old=null;g.lineWidth=2;g.strokeStyle='#ffc06c';g.fillStyle='#ffc06c';g.beginPath();
      for(const f of frames){if(f.t<base)continue;if(f.t>right)break;
        if(f.m===null||!Number.isFinite(f.m)){old=null;continue;}
        const xx=x(f.t),yy=y(f.m);
        if(old&&f.t-old.t<.10&&Math.abs(f.m-old.m)<4)g.lineTo(xx,yy);else{g.moveTo(xx,yy);g.lineTo(xx+.8,yy);}old=f;}
      g.stroke();
    }
    if(s?.epoch||reviewing){const xx=x(Math.min(now,r.end));g.lineWidth=1;g.strokeStyle='#faf0ce';g.setLineDash([3,3]);g.beginPath();g.moveTo(xx,top);g.lineTo(xx,bottom);g.stroke();g.setLineDash([]);}
    g.restore();
    const pos=clamp(now-r.start,0,r.end-r.start), shown=fmt(pos/speed), total=fmt((r.end-r.start)/speed);
    $('position').textContent=shown;$('totalTime').textContent=total;
    $('progress').value=r.end>r.start?pos/(r.end-r.start):0;
    $('progress').setAttribute('aria-valuetext',shown+' / '+total);
    let cap;
    if(s?.prep&&s.epoch&&ct<0){
      const dt=StudioAudio.ctx.currentTime-s.beatsAt;
      const i=clamp(Math.floor(dt/s.prep.step),0,s.prep.count-1);
      cap=dt<0?'起唱音 '+Assessment.noteName(s.firstPitch):'预备 '+(1+Math.floor(i/s.prep.beats))+'/'+s.prep.bars+' 小节 · 第 '+(1+i%s.prep.beats)+' 拍';
    }
    else if(s?.kind==='record'){const latest=s.frames.at(-1);cap='第 '+Rehearsal.printed(barAt(now))+' 小节 · '+(latest?.m!=null?'实唱 '+Assessment.noteName(latest.m):'聆听中');}
    else if(s&&!s.loading)cap='第 '+Rehearsal.printed(barAt(now))+' 小节';
    else cap=reviewing?'唱后对照 · 拖动进度条查看小节':showTarget?'练习模式 · 标准旋律':'考核模式 · 标准旋律已隐藏';
    $('plotCaption').textContent=cap;
  }
  function schedulePlayback(s,elapsed,when){
    const {audio,offset,duration,recorded}=s.playback;
    s.epoch=when-elapsed;
    s.finishAt=when+duration-elapsed+.03;
    StudioAudio.play(audio,when,offset+elapsed,offset+duration,1,recorded);
  }
  function seekPlayback(s,elapsed){
    StudioAudio.stop();
    s.seekPreview=null;
    if(elapsed>=s.playback.duration){
      if(last)s.returnReview=s.range.end;
      closeRun(false);return;
    }
    s.prep=null;s.entered=true;
    schedulePlayback(s,elapsed,StudioAudio.ctx.currentTime+.015);
    notice(s.kind==='mine'?'正在回听本次演唱。':s.kind==='guide'?'正在播放声部示范。':'正在试听伴奏。');
    draw();
  }
  const progress=$('progress');
  progress.addEventListener('pointerdown',e=>{
    if(!run?.playback||e.button!==0)return;
    run.seekPreview=clamp(StudioAudio.ctx.currentTime-run.epoch,0,run.playback.duration);
    StudioAudio.stop();
  });
  progress.oninput=()=>{
    const fraction=progress.valueAsNumber;
    if(run?.playback){
      const elapsed=fraction*run.playback.duration;
      if(run.seekPreview==null)seekPlayback(run,elapsed);
      else{run.seekPreview=elapsed;draw();}
    }else if(!run&&last){
      reviewAt=last.range.start+fraction*(last.range.end-last.range.start);
      sync();draw();
    }
  };
  progress.addEventListener('keydown',e=>{
    const direction={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1}[e.key];
    if(!direction||progress.disabled)return;
    const duration=run?.playback?.duration??(last.range.end-last.range.start)/last.speed;
    if(!(duration>0))return;
    e.preventDefault();
    progress.value=clamp(progress.valueAsNumber+direction*(e.shiftKey?5:1)/duration,0,1);
    progress.oninput();
  });
  function finishSeek(){
    if(run?.seekPreview!=null)seekPlayback(run,run.seekPreview);
  }
  window.addEventListener('pointerup',finishSeek);
  window.addEventListener('pointercancel',finishSeek);
  progress.addEventListener('blur',finishSeek);
  const activeLoop=()=>{
    if(!run)return;
    if(run.seekPreview!=null)return;
    if(!run.loading){
      const track=run.stream?.getAudioTracks()[0];
      const disconnected=track?.muted||track?.readyState==='ended';
      if(StudioAudio.ctx.state!=='running'||disconnected){
        run.interruptedAt??=performance.now();
        if(performance.now()-run.interruptedAt>1200)interrupt(disconnected?'麦克风输入已中断。':'设备的音频已中断。');
        return;
      }
      run.interruptedAt=null;
      if(run.finishAt&&StudioAudio.ctx.currentTime>=run.finishAt){
        if(run.kind==='record'&&!(run.micEnd>=run.requiredMicEnd-1/run.rate)){
          // The worklet's final buffers may still be queued on the main thread.
          run.awaitingTailSince??=performance.now();
          if(performance.now()-run.awaitingTailSince>2000)interrupt('麦克风未能录完整个选段。');
          return;
        }
        if(run.kind==='pitch'){
          const name=Assessment.noteName(run.firstPitch);
          release();notice('起唱音 '+name+'，可以开始演唱。');
        }else closeRun(false);
        return;
      }
    }
    draw();
    if(run.epoch&&!run.entered&&StudioAudio.ctx.currentTime>=run.epoch){
      run.entered=true;sync();
      if(run.kind==='record')notice(run.intent==='practice'?'练习进行中。绿色为标准旋律，橙色为你的演唱。':'考核进行中。可随时标记当前小节。');
    }
  };
  setInterval(activeLoop,65);new ResizeObserver(draw).observe($('plot'));
  $('section').onchange=rangeChanged;$('startBar').oninput=$('endBar').oninput=rangeChanged;
  $('volume').oninput=()=>{$('volOut').textContent=$('volume').value+'%';StudioAudio.volume(Number($('volume').value)/100);};
  const monitorEnabled=$('monitorEnabled'), monitorVolume=$('monitorVolume');
  if(monitorEnabled){
    monitorEnabled.checked=false;
    try{
      const stored=localStorage.getItem('hesheng-monitor-volume');
      if(stored!==null && /^\d{1,3}$/.test(stored) && Number(stored)<=200)monitorVolume.value=stored;
    }catch{}
    const updateMonitor=()=>{
      $('monitorLevelField').hidden=!monitorEnabled.checked;
      $('monitorOut').textContent=monitorVolume.value+'%';
      monitorVolume.setAttribute('aria-valuetext',monitorVolume.value+'%');
      StudioAudio.monitorVolume(monitorEnabled.checked?monitorVolume.valueAsNumber/100:0);
    };
    if(typeof StudioAudio.monitorVolume==='function'){
      updateMonitor();
      monitorEnabled.onchange=updateMonitor;
      monitorVolume.oninput=updateMonitor;
      monitorVolume.onchange=()=>{
        try{localStorage.setItem('hesheng-monitor-volume',monitorVolume.value);}catch{}
      };
    }else{
      monitorEnabled.disabled=true;
      $('monitorHint').textContent='请刷新页面，加载新版耳机返听。';
    }
  }
  $('start').onclick=()=>run?closeRun(true):begin('record');
  $('guide').onclick=()=>begin('guide');$('backing').onclick=()=>begin('backing');
  $('historyNav').onclick=()=>showPage('history');$('workNav').onclick=()=>showPage('work');
  $('marksNav').onclick=()=>showPage('marks');$('markRange').onclick=markCurrent;
  window.addEventListener('storage',event=>{if((event.key===marksKey||event.key===null)&&view==='marks')renderMarks();});
  document.addEventListener('visibilitychange',()=>{
    // A native permission prompt can temporarily cover Safari before it returns the stream.
    if(document.hidden&&run&&!run.awaitingMic)interrupt('页面已切到后台。');
  });
  window.addEventListener('pagehide',()=>interrupt('页面已离开。'));
  $('examMode').onchange=()=>{if($('examMode').checked)chooseMode('exam');};
  $('practiceMode').onchange=()=>{if($('practiceMode').checked)chooseMode('practice');};
  $('practiceSpeed').onchange=()=>{
    if(run)return;
    try{localStorage.setItem('hesheng-practice-speed',$('practiceSpeed').value);}catch{}
    reviewAt=null;sync();draw();
    notice('练习速度已设为 '+selectedSpeed()+' 倍。');
  };
  $('groupFilter').innerHTML='<option value="">全部分组</option>'+groups.map(g=>'<option>'+esc(g)+'</option>').join('');
  $('groupFilter').onchange=()=>library();
  $('mobileSong').onchange=()=>changeSong($('mobileSong').value);
  $('voice').onchange=()=>{part=$('voice').value;sectionOptions();rangeChanged();};
  $('startPass').onchange=$('endPass').onchange=rangeChanged;
  $('countBars').onchange=()=>{try{localStorage.setItem('hesheng-count-bars',$('countBars').value);}catch{}};
  $('pitchCue').onclick=()=>begin('pitch');
  const micHelp=micUnavailable();
  if(micHelp){$('micHelp').textContent=micHelp;$('micHelp').hidden=false;}
  if(micInput) micInput.init(sync);
  else if($('testMic')){
    $('testMic').disabled=true;
    $('micInputStatus').textContent='请刷新页面加载新版试麦功能。';
  }
  changeSong('sun');
})();
