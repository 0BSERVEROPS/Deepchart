// ═══════════════════════════════════════════════════════
//  DEEPDOOM — ORDERFLOW ENGINE  (engine.js)
// ═══════════════════════════════════════════════════════

class Engine {
  constructor() {
    this.candles      = [];
    this.current      = null;
    this.cvd          = 0;
    this.tf           = 60;        // seconds
    this.atr          = 0;
    this.adx          = 0;
    this.diPlus       = 0;
    this.diMinus      = 0;

    this.footprint    = new Map(); // bucket→{b,s,d,n}
    this.volProfile   = new Map(); // price→{b,s}
    this.dom          = { bids:[], asks:[] };

    this.swingHighs   = [];
    this.swingLows    = [];
    this.icebergs     = [];
    this.stopRuns     = [];
    this.absorptions  = [];
    this.signals      = [];

    this.closeH  = []; this.highH  = [];
    this.lowH    = []; this.volH   = [];
    this.deltaH  = [];

    this._lastBkt  = null;
    this._bktRepeat = 0;
    this._bktVol   = 0;

    this._cb = {};
  }

  on(ev, fn) { (this._cb[ev] = this._cb[ev] || []).push(fn); return this; }
  emit(ev, d) { (this._cb[ev] || []).forEach(fn => fn(d)); }

  setTF(sec) {
    this.tf = sec;
    this.current = null;
    this.footprint.clear();
    this.volProfile.clear();
    this.cvd = 0;
  }

  // ── Process one tick ──────────────────────────────────
  tick(raw) {
    const price  = +raw.price;
    const qty    = +raw.qty;
    const isSell = raw.isSell;
    const time   = raw.time || Date.now();

    const bv = isSell ? 0   : qty;
    const sv = isSell ? qty : 0;
    const dv = bv - sv;
    this.cvd += dv;

    // Footprint cell (0.1% bucket)
    const bs   = Math.max(price * 0.001, 0.00001);
    const bkt  = Math.round(price / bs) * bs;
    const cell = this.footprint.get(bkt) || { b:0,s:0,d:0,n:0 };
    cell.b += bv; cell.s += sv; cell.d += dv; cell.n++;
    this.footprint.set(bkt, cell);

    // Volume profile
    const vk  = Math.round(price * (price < 10 ? 10000 : price < 100 ? 1000 : 10)) / (price < 10 ? 10000 : price < 100 ? 1000 : 10);
    const vpc = this.volProfile.get(vk) || { b:0,s:0 };
    vpc.b += bv; vpc.s += sv;
    this.volProfile.set(vk, vpc);

    // Iceberg detection
    this._iceberg(price, qty, bkt, isSell, time);

    // Candle
    this._candle(price, qty, bv, sv, time);

    this.emit('tick', { price, qty, bv, sv, dv, cvd: this.cvd });
  }

  // ── Iceberg detector ─────────────────────────────────
  _iceberg(price, qty, bkt, isSell, time) {
    if (bkt === this._lastBkt) { this._bktRepeat++; this._bktVol += qty; }
    else { this._lastBkt = bkt; this._bktRepeat = 1; this._bktVol = qty; }

    const vma = this._vma(20);
    if (qty > vma * 0.06 && this._bktRepeat >= 5) {
      const last = this.icebergs[0];
      if (!last || Math.abs(last.price - price) > price * 0.0008 || (time - last.time) > 2000) {
        const ice = { price, side: isSell ? 'SELL' : 'BUY', qty: this._bktVol, repeats: this._bktRepeat, time, str: Math.min(this._bktRepeat / 12, 1) };
        this.icebergs.unshift(ice);
        if (this.icebergs.length > 60) this.icebergs.pop();
        this.emit('iceberg', ice);
      }
    }
  }

  // ── Candle builder ───────────────────────────────────
  _candle(price, qty, bv, sv, time) {
    const slot = Math.floor(time / 1000 / this.tf) * this.tf * 1000;

    if (!this.current || this.current.time !== slot) {
      if (this.current) this._close(this.current);
      this.current = { time: slot, o:price, h:price, l:price, c:price, v:qty, bv, sv, d:bv-sv, n:1 };
    } else {
      const c = this.current;
      if (price > c.h) c.h = price;
      if (price < c.l) c.l = price;
      c.c = price; c.v += qty; c.bv += bv; c.sv += sv; c.d += bv-sv; c.n++;
    }
    this.emit('live', { ...this.current });
  }

  _close(c) {
    this.candles.push({ ...c });
    if (this.candles.length > 500) this.candles.shift();

    this.closeH.push(c.c); this.highH.push(c.h);
    this.lowH.push(c.l);   this.volH.push(c.v);
    this.deltaH.push(c.d);
    const MAX = 300;
    if (this.closeH.length > MAX) {
      this.closeH.shift(); this.highH.shift(); this.lowH.shift();
      this.volH.shift();   this.deltaH.shift();
    }

    this._atr(); this._adx(); this._swings();
    this._absorption(c); this._stoprun(c);
    this._cvdDiv(); this._score(c);

    this.emit('closed', { ...c });
    this.emit('snap', this.snapshot());
  }

  // ── Absorption ───────────────────────────────────────
  _absorption(c) {
    const body  = Math.abs(c.c - c.o);
    const range = (c.h - c.l) || 0.000001;
    if (body / range > 0.25 || c.v < this._vma(20) * 1.8) return;
    const up = c.h - Math.max(c.c, c.o), dn = Math.min(c.c, c.o) - c.l;
    const abs = { price: c.c, side: dn > up ? 'DEMAND' : 'SUPPLY', vol: c.v, time: c.time };
    this.absorptions.unshift(abs);
    if (this.absorptions.length > 40) this.absorptions.pop();
    this.emit('absorption', abs);
  }

  // ── Stop run ─────────────────────────────────────────
  _stoprun(c) {
    const sh = this.swingHighs.at(-1), sl = this.swingLows.at(-1);
    if (sh && c.h > sh.price && c.c < sh.price) {
      const sr = { type:'BEAR_SWEEP', swing: sh.price, wick: c.h, time: c.time };
      this.stopRuns.unshift(sr); if (this.stopRuns.length > 40) this.stopRuns.pop();
      this.emit('stoprun', sr);
    }
    if (sl && c.l < sl.price && c.c > sl.price) {
      const sr = { type:'BULL_SWEEP', swing: sl.price, wick: c.l, time: c.time };
      this.stopRuns.unshift(sr); if (this.stopRuns.length > 40) this.stopRuns.pop();
      this.emit('stoprun', sr);
    }
  }

  // ── Swing pivots ─────────────────────────────────────
  _swings() {
    const n = this.candles.length, len = 5, mid = n - 1 - len;
    if (mid < len) return;
    const c = this.candles;
    let isH = true, isL = true;
    for (let i = mid-len; i <= mid+len; i++) {
      if (i === mid) continue;
      if (c[i].h >= c[mid].h) isH = false;
      if (c[i].l <= c[mid].l) isL = false;
    }
    if (isH) { this.swingHighs.push({ price: c[mid].h, time: c[mid].time }); if (this.swingHighs.length > 30) this.swingHighs.shift(); }
    if (isL) { this.swingLows.push({  price: c[mid].l, time: c[mid].time }); if (this.swingLows.length  > 30) this.swingLows.shift(); }
  }

  // ── CVD divergence ───────────────────────────────────
  _cvdDiv() {
    const n = this.deltaH.length;
    if (n < 6) return;
    const dR = this.deltaH.slice(n-3).reduce((a,b)=>a+b,0);
    const dP = this.deltaH.slice(n-6,n-3).reduce((a,b)=>a+b,0);
    const pR = this.closeH[n-1], pP = this.closeH[n-4] || pR;
    if (dR < dP && pR > pP) this.emit('cvddiv', { type:'BEARISH', desc:'Price ↑ CVD ↓' });
    if (dR > dP && pR < pP) this.emit('cvddiv', { type:'BULLISH', desc:'Price ↓ CVD ↑' });
  }

  // ── Confluence signal scorer ──────────────────────────
  _score(c) {
    let L = 0, S = 0;
    const lt = [], st = [];
    const ema21 = this._ema(this.closeH, 21);
    const ema50 = this._ema(this.closeH, 50);
    const htfBull = c.c > ema21;

    if (htfBull)  { L++; lt.push('HTF BULL'); } else { S++; st.push('HTF BEAR'); }
    if (this.adx > 20) {
      if (this.diPlus > this.diMinus) { L++; lt.push('ADX BULL'); } else { S++; st.push('ADX BEAR'); }
    }
    const vma = this._vma(20);
    if (c.v > vma * 1.8) {
      if (c.d > 0) { L++; lt.push('VOL SPIKE'); } else { S++; st.push('VOL SPIKE'); }
    }
    const ab = this.absorptions[0];
    if (ab && (c.time - ab.time) < this.tf * 1000 * 5) {
      if (ab.side === 'DEMAND') { L++; lt.push('ABSORPTION'); } else { S++; st.push('ABSORPTION'); }
    }
    const ic = this.icebergs[0];
    if (ic && (c.time - ic.time) < this.tf * 1000 * 5) {
      if (ic.side === 'BUY') { L++; lt.push('ICEBERG'); } else { S++; st.push('ICEBERG'); }
    }
    const sr = this.stopRuns[0];
    if (sr && (c.time - sr.time) < this.tf * 1000 * 5) {
      if (sr.type === 'BULL_SWEEP') { L++; lt.push('BULL SWEEP'); } else { S++; st.push('BEAR SWEEP'); }
    }

    const dir  = L >= S ? 'LONG' : 'SHORT';
    const score = Math.max(L, S);
    const tags  = dir === 'LONG' ? lt : st;
    const sig   = { dir, score, max:6, tags, price: c.c, time: c.time, ema21, ema50, htfBull };
    this.signals.unshift(sig);
    if (this.signals.length > 100) this.signals.pop();
    this.emit('signal', sig);
  }

  // ── ATR (14) ─────────────────────────────────────────
  _atr() {
    const n = this.candles.length;
    if (n < 15) return;
    let s = 0;
    for (let i = n-14; i < n; i++) {
      const c = this.candles[i], p = this.candles[i-1];
      s += Math.max(c.h-c.l, Math.abs(c.h-p.c), Math.abs(c.l-p.c));
    }
    this.atr = s / 14;
  }

  // ── ADX (14) ─────────────────────────────────────────
  _adx() {
    const n = this.candles.length;
    if (n < 20) return;
    let pDM = 0, mDM = 0, tr = 0;
    for (let i = n-14; i < n; i++) {
      const c = this.candles[i], p = this.candles[i-1];
      const up = c.h-p.h, dn = p.l-c.l;
      pDM += (up > dn && up > 0) ? up : 0;
      mDM += (dn > up && dn > 0) ? dn : 0;
      tr  += Math.max(c.h-c.l, Math.abs(c.h-p.c), Math.abs(c.l-p.c));
    }
    if (!tr) return;
    this.diPlus  = (pDM/tr)*100;
    this.diMinus = (mDM/tr)*100;
    const dx = Math.abs(this.diPlus-this.diMinus)/(this.diPlus+this.diMinus||1)*100;
    this.adx = dx;
  }

  // ── Volume Profile summary ───────────────────────────
  vpSummary() {
    if (!this.volProfile.size) return { poc:0, vah:0, val:0, levels:[] };
    let maxV = 0, poc = 0;
    const levels = [];
    this.volProfile.forEach((v, price) => {
      const t = v.b + v.s;
      levels.push({ price, buy:v.b, sell:v.s, total:t });
      if (t > maxV) { maxV = t; poc = price; }
    });
    levels.sort((a,b) => b.price - a.price);
    const tot  = levels.reduce((s,l) => s+l.total, 0);
    const tgt  = tot * 0.7;
    let sum = 0, vah = -Infinity, val = Infinity;
    [...levels].sort((a,b) => b.total-a.total).forEach(l => {
      if (sum >= tgt) return;
      sum += l.total;
      if (l.price > vah) vah = l.price;
      if (l.price < val) val = l.price;
    });
    return { poc, vah, val, levels, maxVol: maxV };
  }

  // ── Full snapshot ────────────────────────────────────
  snapshot() {
    const c  = this.current;
    const vp = this.vpSummary();
    const n  = this.closeH.length;
    return {
      price:   c ? c.c : 0,
      delta:   c ? c.d : 0,
      volume:  c ? c.v : 0,
      cvd:     this.cvd,
      atr:     +this.atr.toFixed(5),
      adx:     +this.adx.toFixed(1),
      diPlus:  +this.diPlus.toFixed(1),
      diMinus: +this.diMinus.toFixed(1),
      ema21:   n > 21 ? this._ema(this.closeH, 21) : 0,
      ema50:   n > 50 ? this._ema(this.closeH, 50) : 0,
      volMa:   this._vma(20),
      vp,
      signal:      this.signals[0]   || null,
      icebergs:    this.icebergs.slice(0,12),
      stopRuns:    this.stopRuns.slice(0,12),
      absorptions: this.absorptions.slice(0,12),
      candles:     this.candles.slice(-120),
      regime:      this._regime(),
    };
  }

  _regime() {
    const a = this.adx;
    if (a > 30) return { label: this.diPlus > this.diMinus ? 'STRONG BULL' : 'STRONG BEAR', color: this.diPlus > this.diMinus ? '#00e5ff' : '#ff2d55', adx: a };
    if (a > 20) return { label: this.diPlus > this.diMinus ? 'TREND UP'   : 'TREND DOWN',  color: '#ffd700', adx: a };
    if (a > 12) return { label: 'WEAK TREND', color: '#ff9800', adx: a };
    return             { label: 'RANGING',    color: '#9c27b0',  adx: a };
  }

  _vma(n)     { const a = this.volH.slice(-n); return a.length ? a.reduce((s,v)=>s+v,0)/a.length : 1; }
  _ema(arr,n) {
    if (arr.length < n) return arr.at(-1) || 0;
    const k = 2/(n+1); let e = arr.slice(0,n).reduce((a,b)=>a+b,0)/n;
    for (let i = n; i < arr.length; i++) e = arr[i]*k + e*(1-k);
    return e;
  }
}
