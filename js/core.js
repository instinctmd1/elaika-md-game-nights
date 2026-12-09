/* Elaika & MD's Game Nights — shared engine: rooms, network, turns, auctions, votes, leaderboard. */
'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pick=a=>a[Math.floor(Math.random()*a.length)];
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const rnd=(a,b)=>a+Math.random()*(b-a), ri=(a,b)=>Math.floor(rnd(a,b+1));
const MAXP=8,TURN_MS=20000,SEAL_MS=30000,REVEAL_MS=6000,VOTE_MS=45000,BOUNTY=3;
const PLACE_PTS=[5,3,2,1];
const GAMES={},GAME_ORDER=[];
function regGame(k,g){g.key=k;GAMES[k]=g;GAME_ORDER.push(k)}
const STYLE_OPT={id:'style',label:'Bidding style',choices:[['turns','Take turns'],['sealed','Secret bids 🔒']],def:'turns'};

/* ---------- sound ---------- */
let AC,muted=false;
function tone(f,d=.12,type='sine',v=.05,delay=0){if(muted)return;try{AC=AC||new(window.AudioContext||window.webkitAudioContext)();const o=AC.createOscillator(),g=AC.createGain();o.type=type;o.frequency.value=f;o.connect(g);g.connect(AC.destination);const s=AC.currentTime+delay;g.gain.setValueAtTime(v,s);g.gain.exponentialRampToValueAtTime(.0001,s+d);o.start(s);o.stop(s+d)}catch(e){}}
const sfx={bid:()=>{tone(520,.1,'triangle');tone(700,.12,'triangle',.05,.07)},pass:()=>tone(240,.18),
 spin:()=>[0,1,2,3,4,5,6,7].forEach(i=>tone(300+i*60,.08,'square',.025,i*.14)),
 sold:()=>{tone(523,.15,'triangle',.07);tone(659,.15,'triangle',.07,.12);tone(784,.3,'triangle',.07,.24)},
 big:()=>[523,659,784,1047,1319].forEach((f,i)=>tone(f,.25,'triangle',.07,i*.1)),
 bad:()=>{tone(220,.25,'sawtooth',.04);tone(160,.35,'sawtooth',.04,.2)}};

/* ---------- global state ---------- */
let MODE=null;            // 'host' | 'guest' | 'physical'
let S=null,H=null,me=null,tEnd=0,view=null;
let peer=null,hostConn=null,roomCode=null,room=[],connByPid={};
let selGame='build',selOpts={};
let pid=null;
try{pid=localStorage.getItem('bb_pid')}catch(e){}
if(!pid){pid='p'+Math.random().toString(36).slice(2,10);try{localStorage.setItem('bb_pid',pid)}catch(e){}}
try{let t=sessionStorage.getItem('bb_tab');if(!t){t=Math.random().toString(36).slice(2,6);sessionStorage.setItem('bb_tab',t)}pid+='-'+t}catch(e){pid+='-'+Math.random().toString(36).slice(2,6)}

/* ---------- host: timers ---------- */
function setTimer(ms){if(S.mode==='online'){S.dur=ms;S.deadline=Date.now()+ms}else{S.deadline=0;S.dur=0}}
function later(ms,fn){const id=setTimeout(()=>{H&&H.tos&&(H.tos=H.tos.filter(x=>x!==id));fn()},ms);H.tos.push(id)}
function clearLater(){if(H&&H.tos){H.tos.forEach(clearTimeout);H.tos=[]}}
function setNext(fn,ms=REVEAL_MS){H.next=fn;setTimer(ms)}
function runNext(){const f=H.next;H.next=null;S.deadline=0;f();publish()}
function playing(){return S.players.map((p,k)=>k).filter(k=>S.players[k].online&&!S.players[k].spect)}

/* ---------- host: publish ---------- */
function snapshotFor(k){return{t:'state',s:S,you:k}}
function send(c,m){if(c&&c.open)try{c.send(m)}catch(e){}}
function publish(){
  if(!S)return;
  S.tleft=S.deadline?Math.max(0,S.deadline-Date.now()):0;S.ver=(S.ver||0)+1;
  if(MODE==='host'){
    if(S.phase==='lobby')room.forEach((r,k)=>{if(k>0)send(r.conn,snapshotFor(k))});
    else S.players.forEach((p,k)=>{if(k>0)send(connByPid[H.pids[k]],snapshotFor(k))});
  }
  onState(S,MODE==='physical'?null:0);
}
function lobbyState(){return{phase:'lobby',players:room.map(r=>({name:r.name,online:r.online,total:r.total,wins:r.wins})),code:roomCode,next:selGame,ver:Date.now()}}
function lobbyPublish(){if(MODE!=='host')return;S=lobbyState();H=null;publish();renderRoom()}

/* ---------- host: game lifecycle ---------- */
function syncPhysRoom(){
  const names=$$('#physList input').map(i=>i.value.trim().slice(0,14)).filter(Boolean);
  const next=[];
  names.forEach(n=>{let r=room.find(x=>x.name.toLowerCase()===n.toLowerCase()&&!next.includes(x));if(!r)r={pid:'x'+Math.random().toString(36).slice(2,8),name:n,total:0,wins:0};r.name=n;r.online=true;next.push(r)});
  room.forEach(r=>{if(!next.includes(r)){r.online=false;next.push(r)}});
  room=next;
}
function startGame(){
  $('#setupErr').textContent='';
  if(MODE==='physical')syncPhysRoom();
  const g=GAMES[selGame],act=room.filter(r=>r.online);
  if(act.length<(g.minP||2)){$('#setupErr').textContent=MODE==='physical'?'Add at least 2 players.':'Wait for at least one friend to join first.';return}
  const opts={};(g.options||[]).forEach(o=>opts[o.id]=selOpts[selGame+'.'+o.id]??o.def);
  if(opts.twist!==undefined)opts.twist=String(opts.twist||'').slice(0,200);
  clearLater();
  H={pids:act.map(r=>r.pid),tos:[],next:null,n:0};
  S={phase:'play',game:selGame,opts,mode:MODE==='physical'?'physical':'online',
     players:act.map(r=>({name:r.name,online:true,total:r.total,spect:false})),g:{},deadline:0,dur:0,ver:0,wheel:null,res:null};
  view=null;
  g.start(S,H);
  clearInterval(window._tick);if(S.mode==='online')window._tick=setInterval(tick,250);
  publish();
}
function handle(i,a){
  if(!S||!H||S.phase==='lobby'||!a)return;
  const p=S.players[i];if(!p)return;
  if(a.t==='next'){if(H.next&&(S.mode==='physical'||i===0))runNext();return}
  if(a.t==='again'){if(S.phase==='results'&&(S.mode==='physical'||i===0))backToSetup();return}
  if(S.phase==='vote'){voteAct(i,a);publish();return}
  if(S.phase==='play'&&!p.spect&&!S.wheel){GAMES[S.game].handle(S,H,i,a);if(S.phase==='play'||S.phase==='vote')publish()}
}
function tick(){
  if(!S||!H||S.phase==='lobby'||S.phase==='results')return;
  const now=Date.now();
  if(S.deadline&&now>=S.deadline&&!S.wheel){
    S.deadline=0;
    if(H.next)runNext();
    else if(S.phase==='vote'){tallyVotes()}
    else{const g=GAMES[S.game];if(g.timeout)g.timeout(S,H);publish()}
  }
  if(++H.n%8===0&&S.phase!=='results')publish();
}
function wheel(cands,label,cb){
  if(!cands.length)return cb(-1);
  S.wheel={names:cands.map(i=>S.players[i].name),to:pick(cands),label,seq:Date.now()};
  S.deadline=0;publish();
  later(1900,()=>{const t=S.wheel.to;S.wheel=null;cb(t);publish()});
}
/* rank: [{i,score,label}] best first */
function finish(rank,extras){
  clearLater();H.next=null;
  const g=GAMES[S.game];
  S.res={rank,extras:extras||{},id:Math.random().toString(36).slice(2),game:S.game};
  if(g.vote&&playing().length>=2){
    S.phase='vote';S.vote={ballots:{},q:g.voteQ||'Who did best?',turn:playing()[0]};
    setTimer(VOTE_MS);publish();return;
  }
  award();
}
function voteAct(i,a){
  if(a.t!=='vote')return;
  const j=+a.for;
  if(j===i||!S.players[j]||S.players[j].spect)return;
  if(S.mode==='physical'&&S.vote.turn!==i)return;
  if(S.vote.ballots[i]!=null)return;
  S.vote.ballots[i]=j;
  const left=playing().filter(k=>S.vote.ballots[k]==null);
  if(!left.length)return tallyVotes();
  S.vote.turn=left[0];
}
function tallyVotes(){
  const v={};Object.values(S.vote.ballots).forEach(j=>v[j]=(v[j]||0)+1);
  S.res.rank.forEach(r=>{r.votes=v[r.i]||0;r.label=r.votes+' vote'+(r.votes===1?'':'s')+(r.label?' · '+r.label:'')});
  S.res.rank.sort((a,b)=>b.votes-a.votes||b.score-a.score);
  award();
}
function award(){
  const rk=S.res.rank,key=r=>(r.votes??'')+'|'+r.score;
  let place=0;
  rk.forEach((r,n)=>{if(n>0&&key(r)!==key(rk[n-1]))place=n;r.place=place;r.pts=S.players[r.i].spect?0:(PLACE_PTS[place]||0)});
  rk.forEach(r=>{const rr=room.find(x=>x.pid===H.pids[r.i]);if(rr){rr.total+=r.pts;if(r.place===0)rr.wins++;S.players[r.i].total=rr.total}});
  S.board=room.map(r=>({name:r.name,total:r.total,wins:r.wins})).sort((a,b)=>b.total-a.total||b.wins-a.wins);
  S.phase='results';S.deadline=0;S.vote=null;clearLater();publish();
}
function backToSetup(){
  clearInterval(window._tick);clearLater();
  if(MODE==='host'){lobbyPublish();showSec('setup');window.scrollTo(0,0)}
  else{S=null;H=null;showSec('setup');renderPhysBoard()}
  lastScreen='';
}

/* ---------- auction helper (used by most games) ----------
   S.g.au = {lot,bid,bidder,turn,starter,passed[],style,sealedBy[],done,reveal}
   S.g.pl[i].cash (and .spins when spinning is allowed)          */
const AU={
  start(S,H,lot,o,cb){
    const N=S.players.length,old=S.g.au;
    const au={lot,bid:0,bidder:null,starter:o.starter||0,passed:[],style:(lot.junk||lot.forceTurns)?'turns':(S.opts.style||'turns'),sealedBy:[],done:false,reveal:null,seq:(old?old.seq:0)+1,turn:-1};
    for(let k=0;k<N;k++){const p=S.players[k],pl=S.g.pl[k];au.passed[k]=!p.online||p.spect||!(o.elig?o.elig[k]:true)||(!lot.junk&&(!pl||pl.cash<1))}
    S.g.au=au;H.aucb=cb;H.sealed={};
    au.turn=AU.first(S,au.starter);
    setTimer(au.style==='sealed'?SEAL_MS:TURN_MS);
    AU.check(S,H);
  },
  first(S,st){const au=S.g.au,N=S.players.length;for(let k=0;k<N;k++){const j=(st+k)%N;if(!au.passed[j]&&S.players[j].online)return j}return -1},
  next(S,from){const au=S.g.au,N=S.players.length;for(let k=1;k<=N;k++){const j=(from+k)%N;if(!au.passed[j]&&S.players[j].online&&j!==au.bidder)return j}return -1},
  active(S){const au=S.g.au,a=[];au.passed.forEach((x,k)=>{if(!x&&S.players[k].online)a.push(k)});return a},
  check(S,H){
    const au=S.g.au;if(!au||au.done)return true;
    if(au.style==='sealed'){
      const act=AU.active(S);
      if(!act.length){au.done=true;H.aucb.nobody();return true}
      if(act.every(k=>au.sealedBy.includes(k))){AU.resolveSealed(S,H);return true}
      return false;
    }
    const act=AU.active(S);
    if(au.bid>0){if(act.every(k=>k===au.bidder)){au.done=true;H.aucb.won(au.bidder,au.bid);return true}}
    else if(!act.length){au.done=true;H.aucb.nobody();return true}
    if(au.turn<0||au.passed[au.turn]||!S.players[au.turn].online)au.turn=AU.next(S,au.turn<0?au.starter:au.turn);
    if(au.turn<0)au.turn=AU.first(S,au.starter);
    return false;
  },
  resolveSealed(S,H){
    const au=S.g.au;au.done=true;
    let best=0,tied=[];
    Object.entries(H.sealed).forEach(([k,v])=>{k=+k;if(v>best){best=v;tied=[k]}else if(v===best&&v>0)tied.push(k)});
    au.reveal=Object.entries(H.sealed).map(([k,v])=>({i:+k,v})).sort((a,b)=>b.v-a.v);
    if(best<=0){H.aucb.nobody();return}
    const w=pick(tied);au.bid=best;au.bidder=w;H.aucb.won(w,best);
  },
  handle(S,H,i,a){
    const au=S.g.au;if(!au||au.done)return false;
    const pl=S.g.pl[i];if(!pl)return false;
    if(au.style==='sealed'){
      if(a.t!=='seal')return false;
      if(au.passed[i]||au.sealedBy.includes(i))return true;
      H.sealed[i]=Math.max(0,Math.min(pl.cash,Math.floor(+a.v||0)));
      au.sealedBy.push(i);AU.check(S,H);return true;
    }
    if(au.turn!==i)return false;
    if(a.t==='bid'&&!au.lot.junk){
      const add=Math.floor(+a.add);if(!(add>=1))return true;
      const nb=au.bid+add;if(nb>pl.cash||au.bidder===i)return true;
      au.bid=nb;au.bidder=i;au.passed[i]=false;
      S.players.forEach((q,k)=>{if(k!==i&&S.g.pl[k]&&S.g.pl[k].cash<=nb)au.passed[k]=true});
      au.turn=AU.next(S,i);setTimer(TURN_MS);AU.check(S,H);return true;
    }
    if(a.t==='take'&&au.lot.junk){au.done=true;H.aucb.take(i);return true}
    if(a.t==='pass'){
      if(au.bidder===i&&au.bid>0)return true;
      au.passed[i]=true;au.turn=AU.next(S,i);setTimer(TURN_MS);AU.check(S,H);return true;
    }
    if(a.t==='spin'&&H.aucb.spin){if(au.bid>0||!(pl.spins>0))return true;pl.spins--;au.done=true;H.aucb.spin(i);return true}
    return false;
  },
  timeout(S,H){
    const au=S.g.au;if(!au||au.done)return;
    if(au.style==='sealed'){AU.active(S).forEach(k=>{if(!au.sealedBy.includes(k)){H.sealed[k]=0;au.sealedBy.push(k)}});AU.resolveSealed(S,H);return}
    if(au.turn>=0)AU.handle(S,H,au.turn,{t:'pass'});else AU.check(S,H);
  },
  actor(S){const au=S.g.au;if(!au||au.done)return -1;if(au.style==='sealed')return AU.active(S).find(k=>!au.sealedBy.includes(k))??-1;return au.turn},
  /* client: draw the controls for player i into el */
  controls(S,i,el,o={}){
    const au=S.g.au;if(!au||!el)return;
    const pl=S.g.pl[i],phys=S.mode==='physical';
    const key=[au.seq,au.bid,au.bidder,au.turn,au.sealedBy.join(','),au.passed.join(','),i,pl&&pl.cash,pl&&pl.spins,au.done,S.players.length].join('|');
    if(el.dataset.key===key)return;el.dataset.key=key;
    if(au.done){el.innerHTML='';return}
    const nm=k=>k>=0&&S.players[k]?esc(S.players[k].name):'…';
    if(i<0||!pl||S.players[i].spect){el.innerHTML=`<p class="hint">Watching. You will play from the next game.</p>`;return}
    const out=au.passed.map((x,k)=>x&&S.players[k].online&&!S.players[k].spect?nm(k):null).filter(Boolean).join(', ');
    const outLine=out?`<p class="hint" style="margin:8px auto 0">Out: ${out}</p>`:'';
    if(au.style==='sealed'){
      if(au.passed[i]){el.innerHTML=`<p class="turn">You sit this one out.</p>`+outLine;return}
      if(au.sealedBy.includes(i)){const wait=AU.active(S).filter(k=>!au.sealedBy.includes(k)).map(nm).join(', ');el.innerHTML=`<p class="turn">🔒 Locked in.</p><p class="hint">Waiting for: ${wait||'…'}</p>`;return}
      el.innerHTML=`<p class="turn">${phys?`🔒 <strong>${nm(i)}</strong>, enter your secret bid. Everyone else look away!`:'🔒 <strong>Secret bid</strong>: nobody sees it until everyone locks in.'}</p>
        <div class="sealbox"><button data-d="-5">−5</button><button data-d="-1">−1</button><b id="sealv" data-val="0">$0</b><button data-d="1">+1</button><button data-d="5">+5</button></div>
        <div class="btns"><button class="primary" id="sealBtn">Lock in</button><button id="sealMax">All in $${pl.cash}</button></div>
        <p class="hint" style="margin:8px auto 0">$0 means you pass. Highest secret bid wins and pays what they bid. You have $${pl.cash}.</p>`;
      const sv=$('#sealv');const setv=v=>{v=Math.max(0,Math.min(pl.cash,v));sv.dataset.val=v;sv.textContent='$'+v};
      el.querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>setv(+sv.dataset.val+(+b.dataset.d)));
      $('#sealMax').onclick=()=>setv(pl.cash);
      $('#sealBtn').onclick=()=>{sfx.bid();act({t:'seal',v:+sv.dataset.val})};
      return;
    }
    const myTurn=au.turn===i,isLead=au.bidder===i,lead=au.bidder!=null?S.players[au.bidder]:null;
    const who=phys?`<p class="turn"><strong>${nm(i)}</strong>, your turn · you have $${pl.cash}</p>`
      :myTurn?`<p class="turn"><strong>Your turn!</strong> · you have $${pl.cash}</p>`
      :`<p class="turn">Waiting for <strong>${nm(au.turn)}</strong> · you have $${pl.cash}${isLead?' · you are leading 🔥':au.passed[i]?' · you are out':''}</p>`;
    const dis=myTurn?'':'disabled';
    const canSpin=pl.spins!==undefined;
    if(au.lot.junk){
      el.innerHTML=`${who}<div class="btns"><button class="primary" id="takeBtn" ${dis}>${o.takeLabel||`Take it, +$${BOUNTY} 💰`}</button><button id="passBtn" ${dis}>${phys?'Pass':'Not me'}</button>${canSpin?`<button id="spinBtn" ${myTurn&&pl.spins>0?'':'disabled'}>🌀 Spin it away (${pl.spins})</button>`:''}</div>${outLine}`;
      $('#takeBtn').onclick=()=>act({t:'take'});
    }else{
      const b=n=>`<button class="primary" data-add="${n}" ${(!myTurn||isLead||au.bid+n>pl.cash)?'disabled':''}>+$${n} → $${au.bid+n}</button>`;
      el.innerHTML=`<div class="bidline"><div><small>Current bid</small><b id="bidv">$${au.bid}</b></div><div class="lead"><small>Leading</small><b>${lead?esc(lead.name):'—'}</b></div></div>${who}
       <div class="btns">${b(1)}${b(2)}${b(5)}<button class="primary" id="allin" ${(!myTurn||isLead||pl.cash<=au.bid)?'disabled':''}>All in $${pl.cash}</button></div>
       <div class="btns" style="margin-top:10px"><button id="passBtn" ${(!myTurn||(isLead&&au.bid>0))?'disabled':''}>${phys?'Pass':'Not for me'}</button>${canSpin?`<button id="spinBtn" ${myTurn&&au.bid===0&&pl.spins>0?'':'disabled'}>🌀 Spin for a new item (${pl.spins})</button>`:''}</div>${outLine}
       <p class="hint" style="margin:8px auto 0">${au.bid===0?(o.zeroHint||'Nobody has bid yet. Open the bidding or pass.'):'Raise it, or pass and let the others fight.'}</p>`;
      el.querySelectorAll('[data-add]').forEach(x=>x.onclick=()=>{sfx.bid();act({t:'bid',add:+x.dataset.add})});
      $('#allin').onclick=()=>{sfx.bid();act({t:'bid',add:pl.cash-au.bid})};
      if(el._lastBid!==au.bid&&au.bid>0)$('#bidv').classList.add('pop');el._lastBid=au.bid;
    }
    $('#passBtn').onclick=()=>{sfx.pass();act({t:'pass'})};
    const sp=$('#spinBtn');if(sp)sp.onclick=()=>act({t:'spin'});
  },
  revealLine(S){const au=S.g.au;if(!au||!au.reveal)return'';return `<p class="hint">Secret bids: ${au.reveal.map(r=>esc(S.players[r.i].name)+' $'+r.v).join(' · ')}</p>`}
};

/* ---------- actions from UI ---------- */
function myIdx(){
  if(!S)return -1;
  if(S.mode!=='physical')return me;
  if(S.phase==='vote')return S.vote.turn;
  const g=GAMES[S.game];return g&&g.actor?g.actor(S):-1;
}
function act(a){
  if(MODE==='guest'){if(hostConn&&hostConn.open)hostConn.send({t:'act',a});return}
  if(!S)return;
  handle(MODE==='physical'?Math.max(0,myIdx()):0,a);
}

/* ---------- network ---------- */
const PEER_OPTS={debug:0,config:{iceServers:[
 {urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'},
 {urls:'turn:openrelay.metered.ca:80',username:'openrelayproject',credential:'openrelayproject'},
 {urls:'turn:openrelay.metered.ca:443',username:'openrelayproject',credential:'openrelayproject'},
 {urls:'turns:openrelay.metered.ca:443?transport=tcp',username:'openrelayproject',credential:'openrelayproject'}],iceCandidatePoolSize:4}};
const CODE_CH='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode=()=>Array.from({length:5},()=>CODE_CH[Math.floor(Math.random()*CODE_CH.length)]).join('');
function banner(m,ms=3500){const b=$('#banner');b.textContent=m;b.classList.remove('hidden');clearTimeout(banner.t);banner.t=setTimeout(()=>b.classList.add('hidden'),ms)}
function hostRoom(){
  if(typeof Peer==='undefined'){$('#linkNote').textContent='Could not load the online library. Check your internet and reload.';return}
  roomCode=newCode();
  peer=new Peer('bidbuild-'+roomCode,PEER_OPTS);
  peer.on('disconnected',()=>{try{peer.reconnect()}catch(e){}});
  peer.on('open',()=>{
    const local=location.protocol==='file:';
    $('#roomLink').value=local?'(this copy is only on your laptop)':location.origin+location.pathname+'#join='+roomCode;
    $('#linkNote').textContent=local?'Friends cannot open a file on your laptop. Use the published site to play online.':'Friends open the link, type a name, and they are in, even mid-game. Keep this tab open: the room lives here.';
  });
  peer.on('connection',c=>{c.on('data',d=>onHostData(c,d));c.on('close',()=>onDrop(c))});
  peer.on('error',e=>{if(e.type==='unavailable-id'){peer.destroy();hostRoom()}else if(e.type!=='peer-unavailable')banner('Network problem: '+e.type)});
  room=[{pid,name:$('#hostName').value.trim()||'Host',online:true,total:0,wins:0,host:true}];
  lobbyPublish();
}
function onHostData(c,d){
  if(!d||typeof d!=='object')return;
  if(d.t==='hello'){
    const name=String(d.name||'Player').trim().slice(0,14)||'Player';
    c.pid=String(d.pid||'').slice(0,40);connByPid[c.pid]=c;
    let r=room.find(x=>x.pid===c.pid);
    if(!r){if(room.filter(x=>x.online).length>=MAXP){send(c,{t:'err',m:'The room is full (8 players).'});return}
      r={pid:c.pid,name,online:true,total:0,wins:0};room.push(r)}
    r.name=name;r.online=true;r.conn=c;
    if(S&&S.phase!=='lobby'&&H){
      let k=H.pids.indexOf(c.pid);
      if(k<0){
        k=S.players.length;H.pids.push(c.pid);
        S.players.push({name,online:true,total:r.total,spect:true});
        const g=GAMES[S.game];
        if(S.phase==='play'&&g.addPlayer&&g.addPlayer(S,H,k)!==false)S.players[k].spect=false;
        if(S.g&&S.g.au&&!S.g.au.done)S.g.au.passed[k]=true;
        banner(name+' joined!');
      }else S.players[k].online=true;
      publish();
    }else lobbyPublish();
  }else if(d.t==='act'&&H&&S&&S.phase!=='lobby'){
    const k=H.pids.indexOf(c.pid);if(k>0)handle(k,d.a);
  }
}
function onDrop(c){
  if(c.pid&&connByPid[c.pid]&&connByPid[c.pid]!==c)return; // an old connection closing after a reconnect
  const r=room.find(x=>x.conn===c);if(r)r.online=false;
  if(S&&S.phase!=='lobby'&&H){
    const k=H.pids.indexOf(c.pid);
    if(k>0){S.players[k].online=false;
      if(S.phase==='play'){const g=GAMES[S.game];if(g.onDrop)g.onDrop(S,H,k);else if(S.g.au&&!S.g.au.done){S.g.au.passed[k]=true;AU.check(S,H)}}
      if(S.phase==='vote'&&playing().every(k=>S.vote.ballots[k]!=null))tallyVotes();
      publish();}
  }else lobbyPublish();
}
function joinRoom(code){
  if(typeof Peer==='undefined'){$('#joinErr').textContent='Could not load the online library. Check your internet and reload.';return}
  const name=$('#guestName').value.trim();if(!name){$('#joinErr').textContent='Type a name first.';return}
  try{localStorage.setItem('bb_name',name)}catch(e){}
  $('#joinErr').textContent='Connecting…';$('#joinBtn').disabled=true;
  MODE='guest';roomCode=code;
  peer=new Peer(undefined,PEER_OPTS);
  peer.on('disconnected',()=>{try{peer.reconnect()}catch(e){}});
  const fail=m=>{$('#joinErr').textContent=m;$('#joinBtn').disabled=false};
  const to=setTimeout(()=>fail('Could not reach the room. Check the link, that the host tab is open, and try again.'),25000);
  peer.on('error',e=>{clearTimeout(to);fail(e.type==='peer-unavailable'?'Room not found. Check the link, and that the host still has the tab open.':'Network problem: '+e.type)});
  let tries=0;
  const connect=()=>{
    tries++;
    const c=peer.connect('bidbuild-'+code,{reliable:true,serialization:'json'});hostConn=c;
    // sometimes the first channel never opens: give it 8 s, then try again (up to 3 times)
    const retry=setTimeout(()=>{if(!c.open&&tries<3){try{c.close()}catch(e){}$('#joinErr').textContent='Still connecting… (try '+(tries+1)+')';connect()}},8000);
    c.on('open',()=>{clearTimeout(retry);clearTimeout(to);c.send({t:'hello',name,pid});$('#joinForm').classList.add('hidden');$('#joinWait').classList.remove('hidden')});
    wire(c);
  };
  const wire=hc=>{
    hc.on('data',d=>{
      if(hc!==hostConn)return;
      if(d.t==='state'){me=d.you;S=d.s;tEnd=performance.now()+(S.tleft||0);render()}
      else if(d.t==='err'){banner(d.m,6000);fail(d.m);$('#joinForm').classList.remove('hidden');$('#joinWait').classList.add('hidden')}
    });
    hc.on('close',()=>{if(hc===hostConn&&S)banner('Lost connection to the host. Reload this page to rejoin.',10000)});
    hc.on('error',e=>{if(hc===hostConn&&S)banner('Connection problem: '+(e.type||e),8000)});
  };
  peer.on('open',connect);
}
function onState(s,you){S=s;me=you;tEnd=performance.now()+(S.tleft||0);render()}

/* ---------- screens ---------- */
const SECS=['home','setup','join','game','results'];
let lastScreen='';
function showSec(id){SECS.forEach(x=>$('#'+x).classList.toggle('hidden',x!==id));window.scrollTo(0,0)}
function gameCard(k,on,small){const g=GAMES[k];return `<button class="gcard ${on?'on':''}" data-g="${k}"><span class="ge">${g.emoji}</span><b>${esc(g.title)}</b><small>${esc(g.tag)}</small>${small?'':`<i>${esc(g.from)}</i>`}</button>`}
function renderGamePick(){
  $('#gamePick').innerHTML=GAME_ORDER.map(k=>gameCard(k,k===selGame,true)).join('');
  $$('#gamePick .gcard').forEach(b=>b.onclick=()=>{selGame=b.dataset.g;renderGamePick();renderOpts();if(MODE==='host')lobbyPublish()});
}
function renderOpts(){
  const g=GAMES[selGame];
  $('#gameHow').innerHTML=`<b>${g.emoji} ${esc(g.title)}</b> — ${esc(g.how)}`;
  $('#optBox').innerHTML=(g.options||[]).map(o=>{
    const cur=selOpts[selGame+'.'+o.id]??o.def;
    if(o.text)return `<h3>${esc(o.label)}</h3><textarea data-o="${o.id}" placeholder="${esc(o.ph||'')}">${esc(cur||'')}</textarea>`;
    return `<h3>${esc(o.label)}</h3><div class="seg ${o.choices.length>6?'wrap':''}">${o.choices.map(([v,l])=>`<button data-o="${o.id}" data-v="${esc(v)}" class="${String(cur)===String(v)?'on':''}">${esc(l)}</button>`).join('')}</div>`;
  }).join('');
  $$('#optBox button[data-o]').forEach(b=>b.onclick=()=>{const o=g.options.find(x=>x.id===b.dataset.o);const raw=b.dataset.v;const v=typeof o.def==='number'?+raw:raw;selOpts[selGame+'.'+o.id]=v;renderOpts()});
  $$('#optBox textarea[data-o]').forEach(t=>t.oninput=()=>selOpts[selGame+'.'+t.dataset.o]=t.value);
}
function boardHTML(list){
  if(!list||!list.length)return '';
  const b=[...list].sort((a,b)=>b.total-a.total||b.wins-a.wins);
  return `<table class="board"><tr><th>#</th><th>Player</th><th>Points</th><th>Wins</th></tr>${b.map((r,n)=>`<tr${n===0&&r.total>0?' class="top"':''}><td>${n+1}</td><td>${esc(r.name)}</td><td>${r.total}</td><td>${r.wins}</td></tr>`).join('')}</table>`;
}
function renderRoom(){
  $('#lobbyList').innerHTML=room.filter(r=>r.online).map(r=>`<span class="chip on">🟢 ${esc(r.name)}${r.host?' (host)':''}</span>`).join('');
  $('#roomBoard').innerHTML=room.some(r=>r.total>0)?'<h3 style="margin-top:18px">Tonight’s leaderboard</h3>'+boardHTML(room):'';
}
function renderPhysBoard(){$('#physBoard').innerHTML=room.some(r=>r.total>0)?'<h3 style="margin-top:18px">Tonight’s leaderboard</h3>'+boardHTML(room):''}
function physRows(names){
  $('#physList').innerHTML=names.map((n,i)=>`<div class="prow"><input value="${esc(n)}" maxlength="14">${names.length>2?`<button data-rm="${i}">✕</button>`:''}</div>`).join('');
  $$('#physList [data-rm]').forEach(b=>b.onclick=()=>{const cur=$$('#physList input').map(x=>x.value);cur.splice(+b.dataset.rm,1);physRows(cur)});
  $('#addP').disabled=names.length>=MAXP;
}

/* ---------- personal stats (this device) ---------- */
function loadStats(){try{return JSON.parse(localStorage.getItem('bb_stats')||'{}')}catch(e){return{}}}
function saveStats(st){try{localStorage.setItem('bb_stats',JSON.stringify(st))}catch(e){}}
function recordResult(){
  if(S.mode==='physical'||me==null||me<0)return;
  const st=loadStats();st.seen=st.seen||[];if(st.seen.includes(S.res.id))return;
  st.seen.push(S.res.id);st.seen=st.seen.slice(-50);
  const r=S.res.rank.find(x=>x.i===me);if(!r)return;
  st.played=(st.played||0)+1;st.points=(st.points||0)+r.pts;if(r.place===0)st.wins=(st.wins||0)+1;
  st.per=st.per||{};const pg=st.per[S.game]=st.per[S.game]||{p:0,w:0};pg.p++;if(r.place===0)pg.w++;
  saveStats(st);
}
function renderHomeStats(){
  const st=loadStats();
  if(!st.played){$('#myStats').innerHTML='<h3>Your record</h3><p class="hint">Play an online game and your wins and points on this device show up here.</p>';return}
  const fav=Object.entries(st.per||{}).sort((a,b)=>b[1].w-a[1].w||b[1].p-a[1].p).map(([k,v])=>GAMES[k]?`<span class="chip">${GAMES[k].emoji} ${esc(GAMES[k].title)}: ${v.w} win${v.w===1?'':'s'} / ${v.p}</span>`:'').join('');
  $('#myStats').innerHTML=`<h3>Your record on this device</h3><div class="stats"><div><b>${st.played}</b><small>games</small></div><div><b>${st.wins||0}</b><small>wins</small></div><div><b>${st.points||0}</b><small>points</small></div></div><div class="chips" style="margin-top:12px">${fav}</div>`;
}

/* ---------- render (all clients) ---------- */
function render(){
  if(!S)return;
  if(S.phase==='lobby'){
    if(MODE==='guest'){showSec('join');lastScreen='join';$('#joinForm').classList.add('hidden');$('#joinWait').classList.remove('hidden');
      $('#guestLobby').innerHTML=S.players.filter(p=>p.online).map(p=>`<span class="chip on">🟢 ${esc(p.name)}${S.players.indexOf(p)===me?' (you)':''}</span>`).join('');
      const g=GAMES[S.next];$('#guestNext').innerHTML=g?`Next game: <b>${g.emoji} ${esc(g.title)}</b> — ${esc(g.how)}`:'';
      $('#guestBoard').innerHTML=S.players.some(p=>p.total>0)?'<h3 style="margin-top:18px">Tonight’s leaderboard</h3>'+boardHTML(S.players):'';}
    return;
  }
  if(S.phase==='results'){if(lastScreen!=='res'+S.res.id){lastScreen='res'+S.res.id;renderResults()}return}
  if(lastScreen!=='game'){lastScreen='game';showSec('game');$('#stage').innerHTML='';$('#side').innerHTML='';$('#stage')._key='';$('#side')._key='';}
  const g=GAMES[S.game];
  $('#roundTxt').innerHTML=`${g.emoji} ${esc(g.title)} <small>${esc(g.status?g.status(S):'')}</small>`;
  renderPlist();
  if(S.phase==='vote')renderVote();
  else g.render(S,myIdx());
  renderOverlay();
}
function renderPlist(){
  const g=GAMES[S.game];
  $('#plist').innerHTML=S.players.map((p,i)=>{
    const L=g.pline?g.pline(S,i):{};
    return `<div class="pc ${L.hl?'turn':''} ${L.dim?'out':''} ${viewIdx()===i?'view':''}" data-i="${i}">
      <div class="av">${esc((p.name[0]||'?').toUpperCase())}</div><div class="nm">${esc(p.name)}${i===me?' (you)':''}${p.online?'':' ⚪'}${p.spect?' 👀':''}</div><div class="cs">${L.right??''}</div>
      <small>${L.lead?'<span class="lead-dot">leading</span> · ':''}${L.sub??''} · 🏆 ${p.total||0}</small></div>`}).join('');
  $$('#plist .pc').forEach(el=>el.onclick=()=>{view=+el.dataset.i;render()});
}
function viewIdx(){if(view!=null&&S.players[view])return view;const a=myIdx();return a>=0?a:(me??0)}
function paint(el,key,html,after){if(el._key===key)return false;el._key=key;el.innerHTML=html;if(after)after(el);return true}
function renderOverlay(){
  const o=$('#overlay');
  if(!S.wheel){o.classList.add('hidden');clearInterval(o._iv);o._seq=null;return}
  if(o._seq===S.wheel.seq)return;o._seq=S.wheel.seq;
  o.classList.remove('hidden');
  o.innerHTML=`<div class="wheelbox glass"><div class="em">🎡</div><p class="hint">${esc(S.wheel.label)}</p><div class="sold" id="wheelName"></div></div>`;
  sfx.spin();clearInterval(o._iv);
  o._iv=setInterval(()=>{const e=$('#wheelName');if(e)e.textContent=pick(S.wheel.names)},90);
}
function renderVote(){
  const st=$('#stage'),i=myIdx(),phys=S.mode==='physical';
  const voted=S.vote.ballots[i]!=null;
  const key='vote|'+i+'|'+Object.keys(S.vote.ballots).length;
  const cands=playing().filter(k=>k!==i);
  paint(st,key,`<div class="item rise"><div class="em">🗳️</div><h2>${esc(S.vote.q)}</h2>
    ${i<0||S.players[i].spect?'<p class="hint">Players are voting…</p>':voted?'<p class="turn">Vote sent ✓ Waiting for the others…</p>':
      `<p class="turn">${phys?`<strong>${esc(S.players[i].name)}</strong>, vote in secret (you can't vote for yourself)`:'Vote for anyone except yourself'}</p>
      <div class="btns">${cands.map(k=>`<button class="primary" data-v="${k}">${esc(S.players[k].name)}</button>`).join('')}</div>`}
    <p class="hint" style="margin-top:10px">${Object.keys(S.vote.ballots).length} of ${playing().length} voted. Tap a player on the left to look at their build first.</p></div>`,
    el=>el.querySelectorAll('[data-v]').forEach(b=>b.onclick=()=>{sfx.bid();act({t:'vote',for:+b.dataset.v})}));
  const g=GAMES[S.game];if(g.renderSide)g.renderSide(S,viewIdx());
}
function renderResults(){
  recordResult();
  const g=GAMES[S.game],R=S.res,canAgain=S.mode==='physical'||me===0;
  const medal=['🥇','🥈','🥉'];
  const cards=(R.extras.cards||[]);
  $('#results').innerHTML=`<h1 class="rise">${g.emoji} ${esc(g.title)} — results</h1>
   <div class="glass card rise"><h3>This game</h3>${R.rank.map(r=>`<div class="rrow ${r.place===0?'top':''}"><span class="md">${medal[r.place]||(r.place+1)+'.'}</span><b>${esc(S.players[r.i].name)}${r.i===me?' (you)':''}</b><span class="muted">${esc(r.label||'')}</span><span class="pts">+${r.pts}</span></div>`).join('')}
   ${R.extras.note?`<p class="hint" style="margin-top:12px">${R.extras.note}</p>`:''}</div>
   <div class="glass card rise"><h3>Tonight’s leaderboard</h3>${boardHTML(S.board)}</div>
   ${cards.length?`<div class="endgrid">${cards.map((c,n)=>`<section class="glass ecard rise" style="animation-delay:${n*.08}s"><h2>${esc(c.title)}</h2>${c.sub?`<small>${c.sub}</small>`:''}${c.chips?`<div class="chips">${c.chips}</div>`:''}${c.pre?`<pre id="pr${n}">${esc(c.pre)}</pre><div class="endbtns"><button class="primary" data-copy="${n}">Copy prompt</button><a class="btn" href="https://chatgpt.com" target="_blank" rel="noopener">Open ChatGPT ↗</a></div>`:''}</section>`).join('')}</div>`:''}
   <div class="endbtns" style="margin-top:22px">${canAgain?'<button class="primary" id="againBtn">Pick the next game →</button>':'<p class="hint">Waiting for the host to pick the next game…</p>'}<button id="homeBtn">Leave</button></div>`;
  showSec('results');
  $$('#results [data-copy]').forEach(b=>b.onclick=()=>copyText($('#pr'+b.dataset.copy).textContent,b));
  const ag=$('#againBtn');if(ag)ag.onclick=()=>act({t:'again'});
  $('#homeBtn').onclick=()=>{if(confirm('Leave game night?'))location.href=location.pathname};
  sfx.big();
}
function copyText(t,btn){
  const ok=()=>{const o=btn.textContent;btn.textContent='Copied ✓';setTimeout(()=>btn.textContent=o,1500)};
  const fb=()=>{const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');ok()}catch(e){}ta.remove()};
  if(navigator.clipboard&&window.isSecureContext)navigator.clipboard.writeText(t).then(ok,fb);else fb();
}
function frame(){
  const w=$('#tbarwrap');
  if(S&&(S.phase==='play'||S.phase==='vote')&&S.mode==='online'&&S.tleft>0&&!S.wheel){
    const left=Math.max(0,tEnd-performance.now());w.classList.remove('hidden');
    $('#tfill').style.width=Math.min(100,left/(S.dur||TURN_MS)*100)+'%';$('#tbar').classList.toggle('hot',left<4000);
    const g=GAMES[S.game];const lab=S.phase==='vote'?'Voting':g&&g.timerLabel?g.timerLabel(S):'';
    $('#tsec').textContent=(lab?lab+' · ':'')+Math.ceil(left/1000)+'s';
  }else w.classList.add('hidden');
  requestAnimationFrame(frame);
}

/* ---------- shared bits for games ---------- */
const chip=(t,cls='')=>`<span class="chip ${cls}">${t}</span>`;
function soldHTML(S,who,line,itemHTML,extra=''){
  const nextBtn=(S.mode==='physical'||me===0)?`<button class="primary" id="nextBtn">Next →</button>`:'<small class="muted">Next one starts in a moment…</small>';
  return `<div class="sold">${who}</div>${line?`<p class="hint">${line}</p>`:''}${itemHTML}${extra}${AU.revealLine(S)}${nextBtn}`;
}
function bindNext(el){const b=el.querySelector('#nextBtn');if(b)b.onclick=()=>act({t:'next'})}

/* ---------- boot ---------- */
function boot(){
  $('#homeGames').innerHTML=GAME_ORDER.map(k=>gameCard(k,false,false)).join('');
  $$('#homeGames .gcard').forEach(b=>b.onclick=()=>{selGame=b.dataset.g;$('#goOnline').scrollIntoView({behavior:'smooth',block:'center'});$$('.bigmode').forEach(x=>x.classList.add('pulse'));setTimeout(()=>$$('.bigmode').forEach(x=>x.classList.remove('pulse')),1600)});
  renderHomeStats();
  $('#goPhys').onclick=()=>{MODE='physical';showSec('setup');$('#setupTitle').textContent='Play on this laptop';$('#roomBox').classList.add('hidden');$('#physBox').classList.remove('hidden');physRows(['Medhansh','Friend']);renderPhysBoard();renderGamePick();renderOpts()};
  $('#goOnline').onclick=()=>{MODE='host';showSec('setup');$('#setupTitle').textContent='Play online';$('#roomBox').classList.remove('hidden');$('#physBox').classList.add('hidden');renderGamePick();renderOpts();hostRoom()};
  $('#addP').onclick=()=>{const cur=$$('#physList input').map(x=>x.value);if(cur.length<MAXP){cur.push('Player '+(cur.length+1));physRows(cur)}};
  $('#hostName').oninput=()=>{if(room[0]){room[0].name=$('#hostName').value.trim().slice(0,14)||'Host';lobbyPublish()}};
  $('#copyLink').onclick=()=>copyText($('#roomLink').value,$('#copyLink'));
  $('#backHome').onclick=()=>{if(MODE!=='host'||confirm('Close the room? Everyone in it will be disconnected.'))location.href=location.pathname};
  $('#quitBtn').onclick=()=>{if(confirm('Leave the game?'))location.href=location.pathname};
  $('#muteBtn').onclick=()=>{muted=!muted;$('#muteBtn').textContent=muted?'🔇':'🔊'};
  $('#startBtn').onclick=startGame;
  $('#joinBtn').onclick=()=>joinRoom(roomCode);
  if(location.hash.startsWith('#join=')){
    roomCode=location.hash.slice(6).toUpperCase().replace(/[^A-Z0-9]/g,'');
    showSec('join');$('#joinInfo').textContent='Room '+roomCode+' — pick a name and jump in.';
    try{$('#guestName').value=localStorage.getItem('bb_name')||''}catch(e){}
  }
  requestAnimationFrame(frame);
}
