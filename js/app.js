// ═══════════════════════════════════════════════════════
//  DEEPDOOM — APP CONTROLLER  (app.js)
//  Wires feeds → engine → chart → UI
// ═══════════════════════════════════════════════════════

// ── Symbol catalogue ────────────────────────────────────
const SYMS = {
  crypto: [
    { id:'BTCUSDT', label:'BTC/USDT', base:90000 },
    { id:'ETHUSDT', label:'ETH/USDT', base:3200  },
    { id:'SOLUSDT', label:'SOL/USDT', base:150   },
    { id:'BNBUSDT', label:'BNB/USDT', base:580   },
    { id:'XRPUSDT', label:'XRP/USDT', base:.52   },
    { id:'DOGEUSDT',label:'DOGE/USDT',base:.15   },
  ],
  forex: [
    { id:'XAU/USD', label:'GOLD/USD', base:3350  },
    { id:'EUR/USD', label:'EUR/USD',  base:1.085 },
    { id:'GBP/USD', label:'GBP/USD',  base:1.265 },
    { id:'USD/JPY', label:'USD/JPY',  base:149   },
    { id:'AUD/USD', label:'AUD/USD',  base:.64   },
    { id:'USD/CAD', label:'USD/CAD',  base:1.36  },
  ]
};

const TF_SEC = { '60':60,'180':180,'300':300,'900':900,'1800':1800 };

// ── Globals ─────────────────────────────────────────────
let engine, feeds, chart;
let curSym = 'BTCUSDT', curMkt = 'crypto';
let tickerPrices = {};
let toastOffset  = 0;

// ── Boot ────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  particles();

  engine = new Engine();
  chart  = new Chart('mainChart');
  feeds  = new FeedManager(
    tick  => engine.tick(tick),
    dom   => { engine.dom = dom; chart.dom = dom; chart.mark(); updateDOM(dom, engine.current?.c || 0); },
    s     => updateStatus(s)
  );

  buildMarketTabs();
  buildSymButtons('crypto');
  bindTF();
  bindSetupModal();
  buildDashTable();
  startTickerBar();

  // ── Engine → Chart wiring ──────────────────────────
  engine.on('live',   c => { chart.live = c; chart.mark(); updateNavPrice(c.c); });
  engine.on('closed', c => {
    chart.candles     = engine.candles;
    chart.live        = engine.current;
    chart.swingHighs  = engine.swingHighs;
    chart.swingLows   = engine.swingLows;
    chart.signals     = engine.signals;
    chart.stopRuns    = engine.stopRuns;
    chart.icebergs    = engine.icebergs;
    chart.absorptions = engine.absorptions;
    chart.pushVol({ bv: c.bv, sv: c.sv, vma: engine._vma(20) });
    chart.mark();
  });
  engine.on('snap',   snap => {
    chart.vp = snap.vp; chart.mark();
    updateDash(snap);
    updateIceList(snap.icebergs);
    updateSRList(snap.stopRuns);
    updateRegime(snap);
    tickerPrices[curSym] = snap.price;
  });
  engine.on('signal',     sig  => updateSignalCard(sig));
  engine.on('iceberg',    ice  => { toast(`🧊 Iceberg ${ice.side} @ ${ice.price.toFixed(2)} ×${ice.repeats}`, ice.side==='BUY'?'bull':'bear'); updateIceList(engine.icebergs); });
  engine.on('stoprun',    sr   => { toast(`🎯 ${sr.type.replace('_',' ')} @ ${sr.swing?.toFixed(2)}`, sr.type==='BULL_SWEEP'?'bull':'bear'); updateSRList(engine.stopRuns); });
  engine.on('absorption', abs  => toast(`🟣 Absorption ${abs.side} @ ${abs.price.toFixed(2)}`, abs.side==='DEMAND'?'bull':'bear'));
  engine.on('cvddiv',     div  => toast(`CVD ${div.type}: ${div.desc}`, div.type==='BULLISH'?'bull':'bear'));

  // Auto-connect
  setTimeout(() => connectSym('BTCUSDT','crypto'), 400);
});

// ── Connect symbol ───────────────────────────────────────
function connectSym(sym, mkt) {
  curSym = sym; curMkt = mkt;
  engine.candles=[]; engine.current=null; engine.cvd=0;
  engine.footprint.clear(); engine.volProfile.clear();
  engine.signals=[]; engine.icebergs=[]; engine.stopRuns=[]; engine.absorptions=[];
  chart.candles=[]; chart.live=null; chart.volBars=[]; chart.vp=null;
  chart.signals=[]; chart.stopRuns=[]; chart.icebergs=[]; chart.absorptions=[];
  chart.swingHighs=[]; chart.swingLows=[]; chart.mark();
  feeds.connect(sym, mkt);
  updateNavPrice(feeds._getBase(sym));
}

// ── UI Builders ──────────────────────────────────────────
function buildMarketTabs() {
  const el = document.getElementById('marketTabs');
  ['crypto','forex'].forEach(m => {
    const b = document.createElement('button');
    b.className = 'mtab' + (m===curMkt?' active':'');
    b.textContent = m.toUpperCase();
    b.onclick = () => {
      curMkt = m;
      el.querySelectorAll('.mtab').forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      buildSymButtons(m);
    };
    el.appendChild(b);
  });
}

function buildSymButtons(mkt) {
  const el = document.getElementById('symBtns');
  el.innerHTML = '';
  SYMS[mkt].forEach(s => {
    const b = document.createElement('button');
    b.className = 'sbtn' + (s.id===curSym?' active':'');
    b.innerHTML = `<span>${s.label}</span><span class="sbtn-price" id="tp_${s.id}">—</span>`;
    b.onclick = () => {
      el.querySelectorAll('.sbtn').forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      connectSym(s.id, mkt);
    };
    el.appendChild(b);
  });
}

function bindTF() {
  document.querySelectorAll('.tf').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('.tf').forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      engine.setTF(+b.dataset.tf);
      toast('TF → ' + b.textContent, 'neutral');
    };
  });
}

function bindSetupModal() {
  const bg  = document.getElementById('modalBg');
  const btn = document.getElementById('btnSetup');
  const cls = document.getElementById('modalClose');
  const sav = document.getElementById('saveTdKey');
  const inp = document.getElementById('tdKey');
  const sts = document.getElementById('tdStatus');

  if (inp) inp.value = localStorage.getItem('dd_td_key') || '';
  btn.onclick = () => bg.classList.add('open');
  cls.onclick = () => bg.classList.remove('open');
  bg.onclick  = e => { if(e.target===bg) bg.classList.remove('open'); };

  sav.onclick = () => {
    const key = inp.value.trim();
    if (!key) { sts.textContent='Please enter a key'; sts.className='modal-status err'; return; }
    feeds.setTwelveDataKey(key);
    sts.textContent='✓ Key saved — reconnecting forex feed';
    sts.className='modal-status ok';
    const dot = document.getElementById('tdDot');
    if (dot) dot.className='dot-bull';
    setTimeout(()=>bg.classList.remove('open'),1200);
  };
}

function buildDashTable() {
  const el = document.getElementById('dashTable');
  if (!el) return;
  const rows = [
    { id:'d_price',   label:'Price'       },
    { id:'d_htf',     label:'HTF Bias'    },
    { id:'d_regime',  label:'Regime'      },
    { id:'d_delta',   label:'Delta'       },
    { id:'d_cvd',     label:'CVD'         },
    { id:'d_vol',     label:'Vol Spike'   },
    { id:'d_abs',     label:'Absorption'  },
    { id:'d_ice',     label:'Iceberg'     },
    { id:'d_sr',      label:'Stop Hunt'   },
    { id:'d_atr',     label:'ATR'         },
    { id:'d_adx',     label:'ADX'         },
    { id:'d_signal',  label:'⚡ Signal'    },
  ];
  el.innerHTML = rows.map(r =>
    `<div class="dash-row"><span class="dash-key">${r.label}</span><span class="dash-val neutral" id="${r.id}">—</span></div>`
  ).join('');
}

// ── Dashboard updaters ───────────────────────────────────
function setDV(id, val, cls) {
  const el = document.getElementById(id);
  if (el) { el.textContent=val; el.className='dash-val '+(cls||'neutral'); }
}

function updateDash(snap) {
  const p  = snap.price;
  const fp = p > 100 ? p.toFixed(2) : p.toFixed(5);
  setDV('d_price',  fp, 'gold');

  const htfBull = snap.ema21 > 0 && p > snap.ema21;
  setDV('d_htf', htfBull ? 'BULL 🟢' : 'BEAR 🔴', htfBull ? 'bull' : 'bear');

  const reg = snap.regime || {};
  setDV('d_regime', reg.label || '—', reg.label?.includes('BULL')||reg.label?.includes('UP') ? 'bull' : reg.label?.includes('BEAR')||reg.label?.includes('DOWN') ? 'bear' : 'neutral');

  const dk = (snap.delta/1000).toFixed(1);
  setDV('d_delta', (snap.delta>0?'+':'')+dk+'K', snap.delta>0?'bull':'bear');
  setDV('d_cvd',   (snap.cvd>0?'+':'')+(snap.cvd/1000).toFixed(1)+'K', snap.cvd>0?'bull':'bear');

  const spiking = snap.volume > snap.volMa * 1.8;
  setDV('d_vol', spiking ? 'YES !' : 'Normal', spiking ? 'gold' : 'neutral');

  const ab = snap.absorptions?.[0];
  setDV('d_abs', ab ? ab.side+' ✔' : 'None', ab ? (ab.side==='DEMAND'?'bull':'bear') : 'neutral');

  const ic = snap.icebergs?.[0];
  setDV('d_ice', ic ? '🧊 '+ic.side : '—', ic ? (ic.side==='BUY'?'bull':'bear') : 'neutral');

  const sr = snap.stopRuns?.[0];
  setDV('d_sr', sr ? (sr.type==='BULL_SWEEP'?'🎯 Bull Sweep':'🎯 Bear Sweep') : '—', sr ? (sr.type==='BULL_SWEEP'?'bull':'bear') : 'neutral');

  const aFmt = snap.atr > 0 ? snap.atr.toFixed(snap.price > 100 ? 2 : 6) : '—';
  setDV('d_atr', aFmt, 'neutral');
  setDV('d_adx', snap.adx > 0 ? snap.adx.toFixed(1) : '—', snap.adx > 25 ? 'gold' : 'neutral');

  const sig = snap.signal;
  if (sig) setDV('d_signal', sig.score>=3 ? `${sig.dir} [${sig.score}/6]` : 'WAIT', sig.score>=3?(sig.dir==='LONG'?'bull strong':'bear strong'):'neutral');

  // Update ticker button prices
  const tp = document.getElementById('tp_'+curSym);
  if (tp) tp.textContent = fp;
  tickerPrices[curSym] = p;
}

let lastSig = null;
function updateSignalCard(sig) {
  const dirEl  = document.getElementById('sigDir');
  const numEl  = document.getElementById('sigNum');
  const barsEl = document.getElementById('sigBars');
  const tagsEl = document.getElementById('sigTags');
  const priceEl= document.getElementById('sigPrice');
  const card   = document.getElementById('signalCard');
  if (!dirEl) return;

  const isL = sig.dir === 'LONG';
  dirEl.textContent = sig.score >= 3 ? sig.dir : 'SCANNING';
  dirEl.className   = 'sig-dir' + (sig.score>=3 ? (isL?' long':' short') : '');

  if (numEl)  numEl.textContent = `${sig.score}/6`;
  if (barsEl) {
    barsEl.innerHTML = '';
    for (let i=0;i<6;i++) {
      const b=document.createElement('div');
      b.className='s-bar'+(i<sig.score?(isL?' fb':' fs'):'');
      barsEl.appendChild(b);
    }
  }
  if (tagsEl) tagsEl.innerHTML = (sig.tags||[]).map(t=>`<span class="stag${isL?'':' bear'}">${t}</span>`).join('');
  if (priceEl) {
    const fp = sig.price > 100 ? sig.price.toFixed(2) : sig.price.toFixed(5);
    priceEl.textContent = `@ ${fp}`;
  }
  if (card) card.className='card signal-card'+(sig.score>=4?(isL?' glow-bull':' glow-bear'):'');

  if (sig.score>=4 && sig !== lastSig) {
    lastSig = sig;
    beep(isL);
  }
}

function updateIceList(icebergs) {
  const el = document.getElementById('iceList');
  if (!el) return;
  el.innerHTML = (icebergs||[]).slice(0,10).map(ic => {
    const t   = new Date(ic.time).toLocaleTimeString();
    const str = '▓'.repeat(Math.round(ic.str*6))+'░'.repeat(6-Math.round(ic.str*6));
    return `<div class="log-row">
      <span class="log-time">${t}</span>
      <span class="log-side ${ic.side==='BUY'?'bull':'bear'}">${ic.side}</span>
      <span class="log-price">${ic.price.toFixed(2)}</span>
      <span class="log-extra">${str} ×${ic.repeats}</span>
    </div>`;
  }).join('') || '<div class="log-empty">Scanning for icebergs...</div>';
}

function updateSRList(srs) {
  const el = document.getElementById('srList');
  if (!el) return;
  el.innerHTML = (srs||[]).slice(0,10).map(sr => {
    const t=new Date(sr.time).toLocaleTimeString(), isB=sr.type==='BEAR_SWEEP';
    return `<div class="log-row">
      <span class="log-time">${t}</span>
      <span class="log-side ${isB?'bear':'bull'}">${isB?'BEAR SWEEP':'BULL SWEEP'}</span>
      <span class="log-price">${(sr.swing||0).toFixed(2)}</span>
      <span class="log-extra">wick ${(sr.wick||0).toFixed(2)}</span>
    </div>`;
  }).join('') || '<div class="log-empty">Monitoring swing levels...</div>';
}

function updateRegime(snap) {
  const reg = snap.regime || {};
  const lbl = document.getElementById('regimeLbl');
  const sub = document.getElementById('regimeSub');
  if (lbl) { lbl.textContent=reg.label||'—'; lbl.style.color=reg.color||'#6060a0'; }
  if (sub) sub.innerHTML = `ADX: ${snap.adx||'—'} &nbsp; +DI: ${snap.diPlus||'—'} &nbsp; -DI: ${snap.diMinus||'—'}<br>Bias: <span style="color:${snap.price>snap.ema21?'#00e5ff':'#ff2d55'}">${snap.price>snap.ema21?'▲ BULL':'▼ BEAR'}</span>`;

  // SVG gauges
  const gc = document.getElementById('regimeGauges');
  if (!gc) return;
  gc.innerHTML = [
    { label:'ADX',  val: snap.adx||0,      pct: Math.min((snap.adx||0)/50,1),      color:'#ffd700' },
    { label:'+DI',  val: snap.diPlus||0,   pct: Math.min((snap.diPlus||0)/50,1),   color:'#00e5ff' },
    { label:'-DI',  val: snap.diMinus||0,  pct: Math.min((snap.diMinus||0)/50,1),  color:'#ff2d55' },
  ].map(g => {
    const a = g.pct * 180, r = (a - 90) * Math.PI / 180;
    const cx=40,cy=44,rd=28, ex=cx+rd*Math.cos(r), ey=cy+rd*Math.sin(r), la=a>180?1:0;
    return `<div class="gauge-wrap">
      <svg width="80" height="54" viewBox="0 0 80 60">
        <path d="M12,54 A28,28 0 0,1 68,54" fill="none" stroke="#1a1a2e" stroke-width="5"/>
        <path d="M12,54 A28,28 0 ${la},1 ${ex.toFixed(1)},${ey.toFixed(1)}" fill="none" stroke="${g.color}" stroke-width="5" stroke-linecap="round"/>
        <text x="40" y="50" text-anchor="middle" fill="${g.color}" font-family="Space Mono,monospace" font-size="10">${(+g.val).toFixed(0)}</text>
      </svg>
      <div class="gauge-lbl" style="color:${g.color}">${g.label}</div>
    </div>`;
  }).join('');
}

function updateDOM(dom, price) {
  const asksEl=document.getElementById('domAsks'), bidsEl=document.getElementById('domBids');
  const midEl=document.getElementById('domMid'), spEl=document.getElementById('domSpread');
  if (!asksEl||!bidsEl) return;
  const maxQ=Math.max(...dom.bids.map(b=>b.qty),...dom.asks.map(a=>a.qty),1);
  const fp = p => p>100 ? p.toFixed(2) : p.toFixed(5);
  const fq = q => q>9999 ? (q/1000).toFixed(1)+'K' : (+q).toFixed(0);

  asksEl.innerHTML = [...dom.asks].reverse().slice(0,8).map(a => {
    const pct=(a.qty/maxQ*100).toFixed(0);
    return `<div class="dom-row"><span class="dom-qty">${fq(a.qty)}</span><div class="dom-bar-wrap"><div class="dom-bar ask-bar" style="width:${pct}%"></div></div><span class="dom-price ask-p">${fp(a.price)}</span></div>`;
  }).join('');

  bidsEl.innerHTML = dom.bids.slice(0,8).map(b => {
    const pct=(b.qty/maxQ*100).toFixed(0);
    return `<div class="dom-row"><span class="dom-price bid-p">${fp(b.price)}</span><div class="dom-bar-wrap"><div class="dom-bar bid-bar" style="width:${pct}%"></div></div><span class="dom-qty">${fq(b.qty)}</span></div>`;
  }).join('');

  if (midEl && price) midEl.textContent = fp(price);
  if (spEl && dom.asks.length && dom.bids.length) {
    const spread = dom.asks[0].price - dom.bids[0].price;
    spEl.textContent = 'Spread: '+(spread>0?spread.toFixed(price>100?2:5):'—');
  }
}

function updateNavPrice(p) {
  const el=document.getElementById('navPrice');
  if (el) el.textContent = (p>100?p.toFixed(2):p.toFixed(5));
}

function updateStatus(s) {
  const dot=document.getElementById('connDot'), txt=document.getElementById('connTxt');
  if (dot) dot.className='conn-dot'+(s.ok?' on':' err');
  if (txt) txt.textContent=s.msg;
}

// ── Ticker bar ───────────────────────────────────────────
function startTickerBar() {
  const el = document.getElementById('tickerInner');
  if (!el) return;
  const all = [...SYMS.crypto,...SYMS.forex];
  let prices = {}; all.forEach(s=>prices[s.id]=s.base);

  const render = () => {
    Object.assign(prices, tickerPrices);
    all.forEach(s => { if (!tickerPrices[s.id]) prices[s.id] *= 1+(Math.random()-.5)*.0003; });
    const items = all.map(s => {
      const p=prices[s.id], chg=((p-s.base)/s.base*100).toFixed(2), up=+chg>=0;
      const fp=p>100?p.toFixed(2):p.toFixed(5);
      return `<div class="t-item"><span class="t-sym">${s.label}</span><span class="t-price">${fp}</span><span class="t-chg ${up?'up':'dn'}">${up?'+':''}${chg}%</span></div>`;
    });
    el.innerHTML = items.join('')+items.join('');
  };
  render(); setInterval(render, 2500);
}

// ── Toast ────────────────────────────────────────────────
function toast(msg, type='neutral') {
  const colors={bull:'#00e5ff',bear:'#ff2d55',neutral:'#ffd700'};
  const c=colors[type]||colors.neutral;
  const t=document.createElement('div');
  t.className='toast';
  t.style.borderLeft=`3px solid ${c}`;
  t.style.color=c;
  t.style.bottom=(20+toastOffset*50)+'px';
  t.textContent=msg;
  toastOffset++;
  document.body.appendChild(t);
  setTimeout(()=>{ t.style.animation='slideOut .3s ease forwards'; setTimeout(()=>{ document.body.removeChild(t); toastOffset=Math.max(0,toastOffset-1); },300); },3000);
}

// ── Audio beep ───────────────────────────────────────────
function beep(isLong) {
  try {
    const ac=new(window.AudioContext||window.webkitAudioContext)();
    const o=ac.createOscillator(), g=ac.createGain();
    o.connect(g); g.connect(ac.destination);
    o.frequency.value=isLong?880:440; o.type='sine';
    g.gain.setValueAtTime(.12,ac.currentTime);
    g.gain.exponentialRampToValueAtTime(.001,ac.currentTime+.25);
    o.start(); o.stop(ac.currentTime+.25);
  } catch(e){}
}

// ── Particle background ──────────────────────────────────
function particles() {
  const cv=document.getElementById('bgCanvas');
  if (!cv) return;
  const ctx=cv.getContext('2d');
  const pts=[];
  const resize=()=>{cv.width=window.innerWidth;cv.height=window.innerHeight;};
  window.addEventListener('resize',resize); resize();
  for(let i=0;i<70;i++) pts.push({x:Math.random(),y:Math.random(),vx:(Math.random()-.5)*.0002,vy:(Math.random()-.5)*.0002,r:Math.random()*1.2+.3,a:Math.random()*.4+.1});
  const draw=()=>{
    ctx.clearRect(0,0,cv.width,cv.height);
    pts.forEach(p=>{
      p.x+=p.vx; p.y+=p.vy;
      if(p.x<0)p.x=1; if(p.x>1)p.x=0;
      if(p.y<0)p.y=1; if(p.y>1)p.y=0;
      ctx.beginPath(); ctx.arc(p.x*cv.width,p.y*cv.height,p.r,0,Math.PI*2);
      ctx.fillStyle=`rgba(0,229,255,${p.a})`; ctx.fill();
    });
    for(let i=0;i<pts.length;i++) for(let j=i+1;j<pts.length;j++){
      const dx=(pts[i].x-pts[j].x)*cv.width, dy=(pts[i].y-pts[j].y)*cv.height, d=Math.sqrt(dx*dx+dy*dy);
      if(d<90){ctx.beginPath();ctx.moveTo(pts[i].x*cv.width,pts[i].y*cv.height);ctx.lineTo(pts[j].x*cv.width,pts[j].y*cv.height);ctx.strokeStyle=`rgba(0,229,255,${.04*(1-d/90)})`;ctx.lineWidth=.3;ctx.stroke();}
    }
    requestAnimationFrame(draw);
  };
  draw();
}
