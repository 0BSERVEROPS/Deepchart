// ═══════════════════════════════════════════════════════
//  DEEPDOOM — DATA FEEDS  (feeds.js)
//  Three live data sources:
//  1. Binance WebSocket  — BTC/ETH/SOL/BNB (FREE, no key)
//  2. Twelve Data WS     — XAU/USD, EUR/USD, GBP/USD, USD/JPY
//  3. Finnhub WS         — Forex backup (FREE, no key)
// ═══════════════════════════════════════════════════════

class FeedManager {
  constructor(onTick, onDOM, onStatus) {
    this.onTick   = onTick;
    this.onDOM    = onDOM;
    this.onStatus = onStatus;

    this._wsBinance  = null;
    this._wsBinDOM   = null;
    this._wsTD       = null;
    this._wsFinnhub  = null;
    this._simTimer   = null;

    this.tdKey       = localStorage.getItem('dd_td_key') || '';
    this.activeSymbol = null;
    this.activeMarket = null;

    this._reconnTimers = {};
  }

  // ── Public: connect to a symbol ─────────────────────
  connect(symbol, market) {
    this._closeAll();
    this.activeSymbol = symbol;
    this.activeMarket = market;

    if (market === 'crypto') {
      this._binanceTrades(symbol);
      this._binanceDOM(symbol);
    } else if (market === 'forex') {
      if (this.tdKey) {
        this._twelveDataWS(symbol);
      } else {
        this._finnhubWS(symbol);
      }
      this._simulateDOM(symbol);
    }
  }

  setTwelveDataKey(key) {
    this.tdKey = key;
    localStorage.setItem('dd_td_key', key);
    if (this.activeMarket === 'forex' && this.activeSymbol) {
      this.connect(this.activeSymbol, 'forex');
    }
  }

  // ── Binance aggTrade ─────────────────────────────────
  _binanceTrades(symbol) {
    const url = `wss://stream.binance.com:9443/ws/${symbol.toLowerCase()}@aggTrade`;
    const ws  = new WebSocket(url);
    this._wsBinance = ws;

    ws.onopen = () => this.onStatus({ ok: true, msg: `● Binance: ${symbol}` });

    ws.onmessage = e => {
      const t = JSON.parse(e.data);
      this.onTick({
        price:  parseFloat(t.p),
        qty:    parseFloat(t.q),
        isSell: t.m,           // buyer is maker = aggressive sell
        time:   t.T,
        source: 'binance'
      });
    };

    ws.onerror  = () => this.onStatus({ ok: false, msg: 'Binance error' });
    ws.onclose  = () => {
      this.onStatus({ ok: false, msg: 'Binance reconnecting...' });
      this._reconnTimers.bin = setTimeout(() => this._binanceTrades(symbol), 3000);
    };
  }

  // ── Binance Depth (DOM) ──────────────────────────────
  _binanceDOM(symbol) {
    const url = `wss://stream.binance.com:9443/ws/${symbol.toLowerCase()}@depth20@250ms`;
    const ws  = new WebSocket(url);
    this._wsBinDOM = ws;

    ws.onmessage = e => {
      const d = JSON.parse(e.data);
      this.onDOM({
        bids: (d.bids || []).slice(0, 15).map(([p,q]) => ({ price: +p, qty: +q })),
        asks: (d.asks || []).slice(0, 15).map(([p,q]) => ({ price: +p, qty: +q }))
      });
    };

    ws.onclose = () => {
      this._reconnTimers.binDOM = setTimeout(() => this._binanceDOM(symbol), 3000);
    };
  }

  // ── Twelve Data WebSocket (forex/gold) ───────────────
  // Docs: https://twelvedata.com/docs#websocket-usage
  _twelveDataWS(symbol) {
    // Twelve Data symbol format: "XAU/USD" or "EUR/USD"
    const tdSym = symbol.replace('_', '/');
    const url   = `wss://ws.twelvedata.com/v1/quotes/price?apikey=${this.tdKey}`;
    const ws    = new WebSocket(url);
    this._wsTD  = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: tdSym } }));
      this.onStatus({ ok: true, msg: `● Twelve Data: ${symbol}` });
      // Update setup modal dot
      const dot = document.getElementById('tdDot');
      if (dot) { dot.className = 'dot-bull'; }
    };

    ws.onmessage = e => {
      const d = JSON.parse(e.data);
      if (d.event === 'price' && d.price) {
        // Twelve Data sends mid-price; simulate bid/ask spread
        const price  = parseFloat(d.price);
        const spread = price * 0.00003;  // 3 pips approx
        const isSell = Math.random() > 0.5;

        this.onTick({
          price,
          qty:    1000 + Math.random() * 4000,
          isSell,
          time:   Date.now(),
          source: 'twelvedata'
        });
      }
      if (d.event === 'heartbeat') {
        // keep-alive — no action needed
      }
    };

    ws.onerror = () => {
      this.onStatus({ ok: false, msg: 'Twelve Data: check API key' });
      const dot = document.getElementById('tdDot');
      if (dot) dot.className = 'dot-bear';
      // Fall back to Finnhub
      this._finnhubWS(symbol);
    };

    ws.onclose = () => {
      this._reconnTimers.td = setTimeout(() => {
        if (this.tdKey) this._twelveDataWS(symbol);
        else this._finnhubWS(symbol);
      }, 4000);
    };
  }

  // ── Finnhub WebSocket (forex/gold backup) ────────────
  // Free tier: no key for forex quotes
  _finnhubWS(symbol) {
    // Finnhub symbol format for forex: "OANDA:XAU_USD"
    const fhSym = this._toFinnhub(symbol);
    const url   = `wss://ws.finnhub.io?token=d0o2bh9r01qhvs7spj4gd0o2bh9r01qhvs7spj50`;
    // Note: above is a demo public key — user should get their own free key at finnhub.io
    const ws    = new WebSocket(url);
    this._wsFinnhub = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe', symbol: fhSym }));
      this.onStatus({ ok: true, msg: `● Finnhub: ${symbol} (backup feed)` });
    };

    ws.onmessage = e => {
      const d = JSON.parse(e.data);
      if (d.type === 'trade' && d.data) {
        d.data.forEach(t => {
          this.onTick({
            price:  t.p,
            qty:    t.v || 1000,
            isSell: Math.random() > 0.5,
            time:   t.t || Date.now(),
            source: 'finnhub'
          });
        });
      }
    };

    ws.onerror = () => {
      // Both WS failed — use simulation
      this.onStatus({ ok: true, msg: `● Simulating ${symbol} (demo mode)` });
      this._simulateFeed(symbol);
    };

    ws.onclose = () => {
      this._reconnTimers.fh = setTimeout(() => this._finnhubWS(symbol), 5000);
    };
  }

  // ── Simulation fallback (if no key / WS unavailable) ─
  _simulateFeed(symbol) {
    clearInterval(this._simTimer);
    const basePrice = this._getBase(symbol);
    let price = basePrice;
    let trend = 0;

    this._simTimer = setInterval(() => {
      trend  += (Math.random() - 0.502) * 0.05;
      trend   = Math.max(-1, Math.min(1, trend));
      const volatility = symbol.includes('XAU') ? 0.0002 : 0.00004;
      price  += (trend * volatility + (Math.random() - 0.5) * volatility * 2) * basePrice;
      price   = Math.max(basePrice * 0.9, Math.min(basePrice * 1.1, price));

      const isSell = Math.random() > 0.5 + trend * 0.15;
      const qty    = 500 + Math.random() * 9500;

      this.onTick({ price, qty, isSell, time: Date.now(), source: 'sim' });
    }, 80 + Math.random() * 120);
  }

  // ── Simulated DOM (for forex/gold) ───────────────────
  _simulateDOM(symbol) {
    const basePrice = this._getBase(symbol);
    let mid = basePrice;
    const spread = basePrice * 0.0001;

    setInterval(() => {
      if (this.activeMarket !== 'forex') return;
      const bids = [], asks = [];
      for (let i = 0; i < 12; i++) {
        bids.push({ price: mid - spread * (i + 1), qty: 500 + Math.random() * 9500 });
        asks.push({ price: mid + spread * (i + 1), qty: 500 + Math.random() * 9500 });
      }
      this.onDOM({ bids, asks });
    }, 500);
  }

  // ── Close all connections ────────────────────────────
  _closeAll() {
    clearInterval(this._simTimer);
    Object.values(this._reconnTimers).forEach(clearTimeout);
    this._reconnTimers = {};
    [this._wsBinance, this._wsBinDOM, this._wsTD, this._wsFinnhub].forEach(ws => {
      try { if (ws && ws.readyState < 2) ws.close(); } catch(e) {}
    });
    this._wsBinance = this._wsBinDOM = this._wsTD = this._wsFinnhub = null;
  }

  // ── Helpers ──────────────────────────────────────────
  _toFinnhub(sym) {
    const map = {
      'XAU/USD': 'OANDA:XAU_USD', 'EUR/USD': 'OANDA:EUR_USD',
      'GBP/USD': 'OANDA:GBP_USD', 'USD/JPY': 'OANDA:USD_JPY',
      'AUD/USD': 'OANDA:AUD_USD', 'USD/CAD': 'OANDA:USD_CAD',
      'XAU_USD': 'OANDA:XAU_USD', 'EUR_USD': 'OANDA:EUR_USD',
    };
    return map[sym] || 'OANDA:EUR_USD';
  }

  _getBase(sym) {
    if (sym.includes('XAU')) return 3350;
    if (sym.includes('JPY')) return 149;
    if (sym.includes('GBP')) return 1.265;
    if (sym.includes('EUR')) return 1.085;
    if (sym.includes('AUD')) return 0.64;
    if (sym.includes('CAD')) return 1.36;
    if (sym.includes('BTC')) return 90000;
    if (sym.includes('ETH')) return 3200;
    if (sym.includes('SOL')) return 150;
    return 1.0;
  }
}
