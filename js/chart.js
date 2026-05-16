// ═══════════════════════════════════════════════════════
//  DEEPDOOM — CHART RENDERER  (chart.js)
// ═══════════════════════════════════════════════════════

class Chart {
  constructor(id) {
    this.cv   = document.getElementById(id);
    this.ctx  = this.cv.getContext('2d');
    this.vcv  = document.getElementById('volCanvas');
    this.vctx = this.vcv?.getContext('2d');

    this.candles     = [];
    this.live        = null;
    this.vp          = null;
    this.dom         = { bids:[], asks:[] };
    this.signals     = [];
    this.stopRuns    = [];
    this.icebergs    = [];
    this.absorptions = [];
    this.swingHighs  = [];
    this.swingLows   = [];
    this.volBars     = [];

    this.zoom     = 1;
    this.pan      = 0;
    this._dirty   = true;
    this.PAD      = { t:28, r:76, b:32, l:8 };

    this._resize();
    this._events();
    this._loop();
  }

  _resize() {
    const r = () => {
      const w = this.cv.parentElement;
      if (!w) return;
      this.cv.width  = Math.max(200, w.clientWidth - 130);
      this.cv.height = Math.max(180, w.clientHeight);
      if (this.vcv) this.vcv.width = this.vcv.parentElement?.clientWidth || 300;
      this._dirty = true;
    };
    window.addEventListener('resize', r);
    setTimeout(r, 50); setTimeout(r, 500);
  }

  _events() {
    let drag = false, lx = 0;
    this.cv.addEventListener('mousedown', e => { drag=true; lx=e.clientX; });
    window.addEventListener('mouseup', () => { drag=false; });
    this.cv.addEventListener('mousemove', e => { if(!drag) return; this.pan+=(e.clientX-lx)*0.6; lx=e.clientX; this._dirty=true; });
    this.cv.addEventListener('wheel', e => { e.preventDefault(); this.zoom=Math.max(.2,Math.min(6,this.zoom*(e.deltaY>0?.88:1.12))); this._dirty=true; },{passive:false});
    // Touch
    let tx=0;
    this.cv.addEventListener('touchstart', e => { tx=e.touches[0].clientX; });
    this.cv.addEventListener('touchmove', e => { const dx=e.touches[0].clientX-tx; this.pan+=dx*.6; tx=e.touches[0].clientX; this._dirty=true; e.preventDefault(); },{passive:false});
  }

  _loop() { if(this._dirty){this._draw();this._dirty=false;} requestAnimationFrame(()=>this._loop()); }
  mark() { this._dirty=true; }

  // ── Main draw ────────────────────────────────────────
  _draw() {
    const ctx=this.ctx, W=this.cv.width, H=this.cv.height;
    if(!W||!H) return;
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle='#07070f'; ctx.fillRect(0,0,W,H);

    const all = this.live ? [...this.candles, {...this.live, live:true}] : [...this.candles];
    if (all.length < 2) { this._waiting(W,H); return; }

    const P   = this.PAD;
    const vis = Math.floor(60/this.zoom);
    const panOff = Math.round(this.pan/6);
    const start  = Math.max(0, all.length-vis+panOff);
    const sliced = all.slice(Math.max(0,start), start+vis);
    if (sliced.length < 2) return;

    const CW = W - P.r - P.l;
    const CH = H - P.t - P.b;

    let hi = -Infinity, lo = Infinity;
    sliced.forEach(c => { hi=Math.max(hi,c.h); lo=Math.min(lo,c.l); });
    const pad = (hi-lo)*0.07 || hi*0.005;
    hi+=pad; lo-=pad;
    const PR = hi-lo || 1;

    const toY = p  => P.t + (1-(p-lo)/PR)*CH;
    const toX = i  => P.l + (i/(sliced.length-1))*CW;
    const cW  = Math.max(1, CW/sliced.length*0.72);

    // Grid
    this._grid(ctx, W, H, P, hi, lo, PR, CW, CH, toY);

    // Volume Profile sidebar
    if (this.vp?.levels?.length) this._vpBar(ctx, W, H, P, hi, lo, PR, CH, toY);

    // DOM heatmap
    if (this.dom.bids.length||this.dom.asks.length) this._domHeat(ctx, W, P, hi, lo, toY);

    // Swing levels
    this._swingLines(ctx, P, CW, hi, lo, toY);

    // Candles
    sliced.forEach((c,i) => {
      const x  = toX(i);
      const oy = toY(c.o), cy = toY(c.c), hy = toY(c.h), ly = toY(c.l);
      const bull = c.c >= c.o;
      const col  = bull ? '#00e5ff' : '#ff2d55';

      ctx.globalAlpha = c.live ? 1 : 0.85;
      if (c.live) { ctx.shadowColor=col; ctx.shadowBlur=3; }

      // Wick
      ctx.strokeStyle=col; ctx.lineWidth=c.live?1.5:1;
      ctx.beginPath(); ctx.moveTo(x,hy); ctx.lineTo(x,ly); ctx.stroke();

      // Body
      const bTop = Math.min(oy,cy), bH = Math.max(1,Math.abs(cy-oy));
      ctx.fillStyle = bull ? 'rgba(0,229,255,.7)' : 'rgba(255,45,85,.7)';
      ctx.fillRect(x-cW/2, bTop, cW, bH);
      ctx.shadowBlur=0;

      // Delta label (high-vol bars)
      const vma = this._vmaFast();
      if (cW>8 && c.v>vma*1.5) {
        const dk = (c.d/1000).toFixed(1);
        ctx.font='7px Space Mono,monospace'; ctx.textAlign='center';
        ctx.fillStyle=c.d>0?'rgba(0,229,255,.9)':'rgba(255,45,85,.9)';
        ctx.globalAlpha=.9;
        ctx.fillText((c.d>0?'+':'')+dk+'K', x, c.d>0 ? ly+11 : hy-3);
      }
      ctx.globalAlpha=1;
    });

    // Absorption rings
    sliced.forEach((c,i) => {
      const abs = this.absorptions.find(a=>a.time===c.time);
      if (!abs) return;
      const x=toX(i), y=toY(c.c);
      ctx.strokeStyle='rgba(224,64,251,.85)'; ctx.lineWidth=1.5;
      ctx.beginPath(); ctx.arc(x,y,7,0,Math.PI*2); ctx.stroke();
      ctx.font='7px Rajdhani'; ctx.fillStyle='#e040fb'; ctx.textAlign='center';
      ctx.fillText('ABS', x, abs.side==='DEMAND'?y+17:y-9);
    });

    // Stop run labels
    sliced.forEach((c,i) => {
      const sr = this.stopRuns.find(s=>s.time===c.time);
      if (!sr) return;
      const x=toX(i), isBear=sr.type==='BEAR_SWEEP';
      const y = isBear ? toY(c.h)-18 : toY(c.l)+18;
      ctx.fillStyle='rgba(156,39,176,.85)'; ctx.fillRect(x-30,isBear?y-12:y,60,14);
      ctx.fillStyle='#fff'; ctx.font='7px Rajdhani'; ctx.textAlign='center';
      ctx.fillText(isBear?'BEAR SWEEP':'BULL SWEEP', x, isBear?y-2:y+10);
    });

    // Iceberg markers
    sliced.forEach((c,i) => {
      const ic = this.icebergs.find(ic=>Math.abs(ic.time-c.time)<5000);
      if (!ic) return;
      const x=toX(i), isSell=ic.side==='SELL';
      const y = isSell ? toY(c.h)-30 : toY(c.l)+30;
      ctx.fillStyle='rgba(255,109,0,.9)'; ctx.font='7px Orbitron'; ctx.textAlign='center';
      ctx.fillText('🧊', x, y);
      ctx.font='6px Space Mono'; ctx.fillStyle='#ff9800';
      ctx.fillText(ic.side, x, isSell?y+9:y-9);
    });

    // Signal arrows
    sliced.forEach((c,i) => {
      const sig = this.signals.find(s=>s.time===c.time);
      if (!sig||sig.score<3) return;
      const x=toX(i), isL=sig.dir==='LONG';
      const y = isL ? toY(c.l)+22 : toY(c.h)-22;
      const col = isL?'#00e5ff':'#ff2d55';
      ctx.shadowColor=col; ctx.shadowBlur=8;
      ctx.fillStyle=col;
      ctx.beginPath();
      if (isL) { ctx.moveTo(x,y-9); ctx.lineTo(x-6,y); ctx.lineTo(x+6,y); }
      else      { ctx.moveTo(x,y+9); ctx.lineTo(x-6,y); ctx.lineTo(x+6,y); }
      ctx.fill(); ctx.shadowBlur=0;
      ctx.font='7px Orbitron'; ctx.textAlign='center'; ctx.fillStyle=col;
      ctx.fillText(sig.dir, x, isL?y+11:y-3);
      ctx.font='6px Space Mono';
      ctx.fillText(`[${sig.score}/6]`, x, isL?y+20:y-12);
    });

    // Current price line
    if (this.live) {
      const py = toY(this.live.c);
      ctx.strokeStyle='#ffd700'; ctx.lineWidth=.8;
      ctx.setLineDash([4,4]); ctx.globalAlpha=.7;
      ctx.beginPath(); ctx.moveTo(P.l,py); ctx.lineTo(W-P.r,py); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha=1;
      const lbl = this.live.c > 100 ? this.live.c.toFixed(2) : this.live.c.toFixed(5);
      ctx.fillStyle='#ffd700'; ctx.fillRect(W-P.r+1,py-9,P.r-2,18);
      ctx.fillStyle='#000'; ctx.font='8px Space Mono'; ctx.textAlign='center';
      ctx.fillText(lbl, W-P.r/2, py+3);
    }

    // POC / VAH / VAL
    [
      {price:this.vp?.poc, label:'POC', color:'#ffd700'},
      {price:this.vp?.vah, label:'VAH', color:'#00e5ff'},
      {price:this.vp?.val, label:'VAL', color:'#ff2d55'},
    ].forEach(({price,label,color}) => {
      if (!price||price<lo||price>hi) return;
      const py = toY(price);
      ctx.strokeStyle=color; ctx.lineWidth=.8;
      ctx.setLineDash([3,7]); ctx.globalAlpha=.55;
      ctx.beginPath(); ctx.moveTo(P.l,py); ctx.lineTo(W-P.r-12,py); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha=.85;
      ctx.font='8px Rajdhani'; ctx.fillStyle=color; ctx.textAlign='left';
      ctx.fillText(label, P.l+3, py-2);
      ctx.globalAlpha=1;
    });

    // Time axis
    this._timeAxis(ctx, sliced, toX, W, H, P);

    // Footprint bar
    this._footprintBar(sliced, toX, cW);
  }

  _grid(ctx,W,H,P,hi,lo,PR,CW,CH,toY) {
    const steps=8;
    ctx.strokeStyle='#1a1a2e'; ctx.lineWidth=.5;
    ctx.font='8px Space Mono'; ctx.fillStyle='#404070'; ctx.textAlign='right';
    for(let i=0;i<=steps;i++){
      const p=lo+(PR/steps)*i, y=toY(p);
      ctx.beginPath(); ctx.moveTo(P.l,y); ctx.lineTo(W-P.r,y); ctx.stroke();
      const lbl = p>100 ? p.toFixed(1) : p.toFixed(5);
      ctx.fillText(lbl, W-4, y+3);
    }
    for(let i=1;i<8;i++){
      const x=P.l+(CW/8)*i;
      ctx.beginPath(); ctx.moveTo(x,P.t); ctx.lineTo(x,H-P.b); ctx.stroke();
    }
  }

  _vpBar(ctx,W,H,P,hi,lo,PR,CH,toY) {
    const vpW=50, xS=W-P.r-vpW;
    const maxV=this.vp.maxVol||1;
    const rowH=Math.max(1, CH/Math.max(this.vp.levels.length,1)*1.5);
    this.vp.levels.forEach(l=>{
      const y=toY(l.price);
      if(y<P.t||y>H-P.b) return;
      const bW=(l.total/maxV)*vpW, buyW=(l.buy/(l.total||1))*bW;
      ctx.fillStyle='rgba(0,229,255,.2)'; ctx.fillRect(xS,y-rowH/2,buyW,rowH);
      ctx.fillStyle='rgba(255,45,85,.15)'; ctx.fillRect(xS+buyW,y-rowH/2,bW-buyW,rowH);
      if(l.price===this.vp.poc){ctx.fillStyle='rgba(255,215,0,.25)';ctx.fillRect(xS,y-rowH/2,bW,rowH);}
    });
  }

  _domHeat(ctx,W,P,hi,lo,toY) {
    const x=W-P.r+2, maxQ=Math.max(...this.dom.bids.map(b=>b.qty),...this.dom.asks.map(a=>a.qty),1);
    this.dom.asks.forEach(a=>{
      if(a.price<lo||a.price>hi) return;
      const y=toY(a.price), alpha=(a.qty/maxQ)*.75+.1;
      ctx.fillStyle=`rgba(255,45,85,${alpha})`; ctx.fillRect(x,y-1,7,3);
    });
    this.dom.bids.forEach(b=>{
      if(b.price<lo||b.price>hi) return;
      const y=toY(b.price), alpha=(b.qty/maxQ)*.75+.1;
      ctx.fillStyle=`rgba(0,229,255,${alpha})`; ctx.fillRect(x,y-1,7,3);
    });
  }

  _swingLines(ctx,P,CW,hi,lo,toY) {
    ctx.setLineDash([2,6]); ctx.lineWidth=.7;
    const sh=this.swingHighs.at(-1), sl=this.swingLows.at(-1);
    if(sh&&sh.price>=lo&&sh.price<=hi){
      const y=toY(sh.price); ctx.strokeStyle='rgba(255,45,85,.3)';
      ctx.beginPath(); ctx.moveTo(P.l,y); ctx.lineTo(P.l+CW,y); ctx.stroke();
      ctx.font='7px Rajdhani'; ctx.fillStyle='rgba(255,45,85,.6)'; ctx.textAlign='left';
      ctx.fillText('SH',P.l+3,y-2);
    }
    if(sl&&sl.price>=lo&&sl.price<=hi){
      const y=toY(sl.price); ctx.strokeStyle='rgba(0,229,255,.3)';
      ctx.beginPath(); ctx.moveTo(P.l,y); ctx.lineTo(P.l+CW,y); ctx.stroke();
      ctx.font='7px Rajdhani'; ctx.fillStyle='rgba(0,229,255,.6)'; ctx.textAlign='left';
      ctx.fillText('SL',P.l+3,y+9);
    }
    ctx.setLineDash([]);
  }

  _timeAxis(ctx,sliced,toX,W,H,P) {
    ctx.fillStyle='#303060'; ctx.font='7px Space Mono'; ctx.textAlign='center';
    const step=Math.max(1,Math.floor(sliced.length/7));
    sliced.forEach((c,i)=>{
      if(i%step!==0) return;
      const x=toX(i), d=new Date(c.time);
      const lbl=d.getHours().toString().padStart(2,'0')+':'+d.getMinutes().toString().padStart(2,'0');
      ctx.fillText(lbl, x, H-4);
    });
  }

  _footprintBar(sliced, toX, cW) {
    const bar = document.getElementById('fpBar');
    if (!bar || cW < 4) return;
    bar.innerHTML = '';
    const last = sliced.slice(-24);
    last.forEach(c => {
      const cell = document.createElement('div');
      cell.className = 'fp-cell';
      const pct = c.v > 0 ? Math.abs(c.d)/c.v : 0;
      const isBull = c.d >= 0;
      cell.style.background = isBull
        ? `rgba(0,229,255,${0.1+pct*0.6})`
        : `rgba(255,45,85,${0.1+pct*0.6})`;
      cell.style.color = isBull ? '#00e5ff' : '#ff2d55';
      const dk = Math.abs(c.d) > 999 ? (c.d/1000).toFixed(0)+'K' : c.d.toFixed(0);
      cell.textContent = (c.d>0?'+':'')+dk;
      bar.appendChild(cell);
    });
  }

  // ── Volume panel ─────────────────────────────────────
  pushVol(bar) {
    this.volBars.push(bar);
    if (this.volBars.length > 200) this.volBars.shift();
    this._drawVol();
  }

  _drawVol() {
    if (!this.vctx) return;
    const ctx=this.vctx, W=this.vcv.width, H=this.vcv.height||100;
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle='#07070f'; ctx.fillRect(0,0,W,H);
    if (!this.volBars.length) return;

    const bW   = Math.max(1, W/this.volBars.length - 0.5);
    const maxV = Math.max(...this.volBars.map(b=>b.bv+b.sv), 1);
    const maLen = 20;

    this.volBars.forEach((b,i) => {
      const x    = i*(bW+0.5);
      const tot  = b.bv+b.sv;
      const barH = (tot/maxV)*(H-16);
      const buyH = (b.bv/(tot||1))*barH;
      const selH = barH-buyH;
      const hi   = tot > b.vma*1.8;

      ctx.fillStyle = hi ? 'rgba(255,45,85,.8)' : 'rgba(255,45,85,.45)';
      ctx.fillRect(x, H-16-barH, bW, selH);
      ctx.fillStyle = hi ? 'rgba(0,229,255,.8)' : 'rgba(0,229,255,.45)';
      ctx.fillRect(x, H-16-buyH, bW, buyH);
      if (hi) { ctx.fillStyle='rgba(255,215,0,.2)'; ctx.fillRect(x,H-16-barH,bW,barH); }
    });

    // MA line
    if (this.volBars.length > maLen) {
      ctx.strokeStyle='#ffd700'; ctx.lineWidth=1.2; ctx.beginPath();
      this.volBars.forEach((b,i) => {
        const slice = this.volBars.slice(Math.max(0,i-maLen),i+1);
        const ma    = slice.reduce((s,d)=>s+d.bv+d.sv,0)/slice.length;
        const x     = i*(bW+0.5)+bW/2, y=H-16-(ma/maxV)*(H-16);
        i===0 ? ctx.moveTo(x,y) : ctx.lineTo(x,y);
      });
      ctx.stroke();
    }

    ctx.fillStyle='#303060'; ctx.font='7px Space Mono'; ctx.textAlign='left';
    ctx.fillText('VOLUME DELTA',4,11);
    ctx.fillStyle='#00e5ff'; ctx.textAlign='right'; ctx.fillText('■ BUY',W-62,11);
    ctx.fillStyle='#ff2d55'; ctx.fillText('■ SELL',W-4,11);
  }

  _waiting(W,H) {
    const ctx=this.ctx;
    ctx.fillStyle='#1a1a33'; ctx.font='13px Orbitron'; ctx.textAlign='center';
    ctx.fillText('Connecting to live feed...', W/2, H/2);
    ctx.font='9px Space Mono'; ctx.fillStyle='#303060';
    ctx.fillText('Select a symbol above', W/2, H/2+18);
  }

  _vmaFast() {
    const vs = this.candles.slice(-20).map(c=>c.v);
    return vs.length ? vs.reduce((a,b)=>a+b,0)/vs.length : 1;
  }
}
