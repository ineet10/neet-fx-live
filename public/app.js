(() => {
  const SYMBOLS = [
    {
      symbol: 'BTCUSDT',
      name: 'Bitcoin / USDT',
      source: 'BINANCE',
      assetClass: 'Crypto Spot',
      decimals: 2,
      qtyDecimals: 4,
      isPlaceholder: false,
    },
    {
      symbol: 'ETHUSDT',
      name: 'Ethereum / USDT',
      source: 'BINANCE',
      assetClass: 'Crypto Spot',
      decimals: 2,
      qtyDecimals: 4,
      isPlaceholder: false,
    },
    {
      symbol: 'NIFTY',
      name: 'NIFTY 50 Index / F&O',
      source: 'NSE_MCX',
      assetClass: 'NSE F&O (TrueData / XTS)',
      decimals: 2,
      qtyDecimals: 0,
      isPlaceholder: true,
    },
    {
      symbol: 'GOLD',
      name: 'MCX Gold Futures',
      source: 'NSE_MCX',
      assetClass: 'MCX Commodity (TrueData / XTS)',
      decimals: 2,
      qtyDecimals: 0,
      isPlaceholder: true,
    },
  ];

  const INTERVAL_SECONDS = {
    '1m': 60,
    '5m': 300,
    '15m': 900,
    '1h': 3600,
  };

  const state = {
    activeSymbol: 'BTCUSDT',
    chartType: 'candlestick',
    interval: '1m',
    tapeFilter: 'active',
    indianConfigured: false,
    ticks: {},
    tape: [],
    candlesByKey: {},
    ticksInLastSec: 0,
  };

  SYMBOLS.forEach((s) => {
    state.ticks[s.symbol] = {
      price: null,
      prevPrice: null,
      openPrice: null,
      high: null,
      low: null,
      quantity: null,
      timestamp: null,
      direction: 'flat',
    };
  });

  // DOM refs
  const wsStatusPill = document.getElementById('wsStatusPill');
  const wsStatusText = document.getElementById('wsStatusText');
  const binanceBadge = document.getElementById('binanceBadge');
  const binanceStatusText = document.getElementById('binanceStatusText');
  const indianBadge = document.getElementById('indianBadge');
  const indianStatusText = document.getElementById('indianStatusText');
  const secretsStatusLine = document.getElementById('secretsStatusLine');
  const reconnectBtn = document.getElementById('reconnectBtn');
  const tickerStrip = document.getElementById('tickerStrip');
  const watchlistList = document.getElementById('watchlistList');
  const activeSymbolName = document.getElementById('activeSymbolName');
  const activeSymbolSource = document.getElementById('activeSymbolSource');
  const activeSymbolAsset = document.getElementById('activeSymbolAsset');
  const activePrice = document.getElementById('activePrice');
  const activeChange = document.getElementById('activeChange');
  const statHigh = document.getElementById('statHigh');
  const statLow = document.getElementById('statLow');
  const statQty = document.getElementById('statQty');
  const statTime = document.getElementById('statTime');
  const chartContainer = document.getElementById('chartContainer');
  const placeholderOverlay = document.getElementById('placeholderOverlay');
  const placeholderTitle = document.getElementById('placeholderTitle');
  const placeholderDesc = document.getElementById('placeholderDesc');
  const tapeBody = document.getElementById('tapeBody');
  const tickRateLabel = document.getElementById('tickRateLabel');

  function getSymbolMeta(symbol) {
    return SYMBOLS.find((s) => s.symbol === symbol) || SYMBOLS[0];
  }

  function formatPrice(value, decimals = 2) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '--';
    return value.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatQty(value, decimals = 4) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '--';
    return value.toFixed(decimals);
  }

  function formatTime(ts) {
    if (!ts) return '--';
    const d = new Date(ts);
    return d.toLocaleTimeString('en-GB', { hour12: false });
  }

  // Lightweight Charts setup
  let chart = null;
  let candleSeries = null;
  let lineSeries = null;

  function initChart() {
    chart = LightweightCharts.createChart(chartContainer, {
      layout: {
        background: { type: 'solid', color: '#111827' },
        textColor: '#94a3b8',
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
      },
      grid: {
        vertLines: { color: '#1b2436' },
        horzLines: { color: '#1b2436' },
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: '#1f2937',
      },
      timeScale: {
        borderColor: '#1f2937',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    candleSeries = chart.addCandlestickSeries({
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
    });

    lineSeries = chart.addLineSeries({
      color: '#38bdf8',
      lineWidth: 2,
      visible: false,
    });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    resizeObserver.observe(chartContainer);
  }

  function applyChartSeriesVisibility() {
    const isCandle = state.chartType === 'candlestick';
    candleSeries.applyOptions({ visible: isCandle });
    lineSeries.applyOptions({ visible: !isCandle });
  }

  function cacheKey(symbol, interval) {
    return `${symbol}:${interval}`;
  }

  async function loadChartData(symbol, interval) {
    const meta = getSymbolMeta(symbol);
    const showPlaceholder = meta.isPlaceholder && !state.indianConfigured && !state.ticks[symbol].price;
    placeholderOverlay.classList.toggle('hidden', !showPlaceholder);

    if (showPlaceholder) {
      placeholderTitle.textContent = `${meta.symbol} — ${meta.name}`;
      placeholderDesc.textContent = `Configure TrueData or XTS credentials in Replit Secrets to stream live ${meta.symbol} ticks into this chart.`;
      candleSeries.setData([]);
      lineSeries.setData([]);
      return;
    }

    const key = cacheKey(symbol, interval);
    if (!meta.isPlaceholder && !state.candlesByKey[key]) {
      try {
        const res = await fetch(`/api/klines/${symbol}?interval=${interval}&limit=120`);
        if (res.ok) {
          const data = await res.json();
          state.candlesByKey[key] = data.candles || [];
          if (data.candles && data.candles.length > 0) {
            const first = data.candles[0];
            const last = data.candles[data.candles.length - 1];
            const t = state.ticks[symbol];
            if (t.openPrice === null) t.openPrice = first.open;
            if (t.price === null) t.price = last.close;
            let hi = first.high;
            let lo = first.low;
            for (const c of data.candles) {
              if (c.high > hi) hi = c.high;
              if (c.low < lo) lo = c.low;
            }
            if (t.high === null || hi > t.high) t.high = hi;
            if (t.low === null || lo < t.low) t.low = lo;
          }
        }
      } catch (err) {
        console.warn('Failed to load historical klines:', err);
      }
    }

    const candles = state.candlesByKey[key] || [];
    candleSeries.setData(candles);
    lineSeries.setData(candles.map((c) => ({ time: c.time, value: c.close })));
    if (candles.length > 0) {
      chart.timeScale().fitContent();
    }
    renderActiveSymbolHeader();
  }

  function updateLiveCandle(tick) {
    const bucketSec = INTERVAL_SECONDS[state.interval] || 60;
    const candleTime = Math.floor(tick.timestamp / 1000 / bucketSec) * bucketSec;
    const key = cacheKey(tick.symbol, state.interval);
    if (!state.candlesByKey[key]) state.candlesByKey[key] = [];
    const candles = state.candlesByKey[key];
    const last = candles[candles.length - 1];

    let updated;
    if (last && last.time === candleTime) {
      last.high = Math.max(last.high, tick.price);
      last.low = Math.min(last.low, tick.price);
      last.close = tick.price;
      updated = last;
    } else if (!last || candleTime > last.time) {
      updated = {
        time: candleTime,
        open: tick.price,
        high: tick.price,
        low: tick.price,
        close: tick.price,
      };
      candles.push(updated);
      if (candles.length > 500) candles.shift();
    } else {
      return;
    }

    if (tick.symbol === state.activeSymbol) {
      placeholderOverlay.classList.add('hidden');
      candleSeries.update(updated);
      lineSeries.update({ time: updated.time, value: updated.close });
    }
  }

  // Renderers
  function renderTickerAndWatchlist() {
    tickerStrip.innerHTML = SYMBOLS.map((meta) => {
      const t = state.ticks[meta.symbol];
      const isActive = meta.symbol === state.activeSymbol;
      const isStandby = meta.isPlaceholder && !t.price;
      const pct =
        t.price !== null && t.openPrice
          ? ((t.price - t.openPrice) / t.openPrice) * 100
          : null;
      const dirClass =
        pct !== null ? (pct >= 0 ? 'up' : 'down') : t.direction === 'up' ? 'up' : t.direction === 'down' ? 'down' : '';
      const deltaText = isStandby
        ? 'Standby'
        : pct !== null
        ? `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
        : '--';

      return `
        <div class="ticker-card ${isActive ? 'active' : ''}" data-symbol="${meta.symbol}">
          <div class="ticker-card-top">
            <span class="ticker-symbol">${meta.symbol}</span>
            <span class="ticker-source ${isStandby ? 'standby' : ''}">${isStandby ? 'AWAITING KEY' : meta.source}</span>
          </div>
          <div class="ticker-card-bottom">
            <span class="ticker-price ${t.direction === 'up' ? 'up' : t.direction === 'down' ? 'down' : ''}">${formatPrice(t.price, meta.decimals)}</span>
            <span class="ticker-delta ${dirClass}">${deltaText}</span>
          </div>
        </div>
      `;
    }).join('');

    watchlistList.innerHTML = SYMBOLS.map((meta) => {
      const t = state.ticks[meta.symbol];
      const isActive = meta.symbol === state.activeSymbol;
      const isStandby = meta.isPlaceholder && !t.price;
      const pct =
        t.price !== null && t.openPrice
          ? ((t.price - t.openPrice) / t.openPrice) * 100
          : null;
      const dirClass = pct !== null ? (pct >= 0 ? 'up' : 'down') : '';
      const subText = isStandby
        ? 'Standby'
        : pct !== null
        ? `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
        : 'Live';

      return `
        <button class="watchlist-item ${isActive ? 'active' : ''}" data-symbol="${meta.symbol}" type="button">
          <div class="wl-left">
            <span class="wl-symbol">${meta.symbol}</span>
            <span class="wl-desc">${meta.name}</span>
          </div>
          <div class="wl-right">
            <span class="wl-price ${t.direction === 'up' ? 'up' : t.direction === 'down' ? 'down' : ''}">${formatPrice(t.price, meta.decimals)}</span>
            <span class="wl-change ${dirClass}">${subText}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  function renderActiveSymbolHeader() {
    const meta = getSymbolMeta(state.activeSymbol);
    const t = state.ticks[meta.symbol];
    activeSymbolName.textContent = meta.symbol;
    activeSymbolSource.textContent = meta.source;
    activeSymbolAsset.textContent = meta.assetClass;

    activePrice.textContent = formatPrice(t.price, meta.decimals);
    activePrice.className = `live-price ${t.direction === 'up' ? 'up' : t.direction === 'down' ? 'down' : ''}`;

    if (t.price !== null && t.openPrice) {
      const diff = t.price - t.openPrice;
      const pct = (diff / t.openPrice) * 100;
      const sign = diff >= 0 ? '+' : '';
      activeChange.textContent = `${sign}${formatPrice(diff, meta.decimals)} (${sign}${pct.toFixed(2)}%)`;
      activeChange.className = `price-change ${diff >= 0 ? 'up' : 'down'}`;
    } else if (meta.isPlaceholder && !t.price) {
      activeChange.textContent = 'Awaiting TrueData / XTS Secrets';
      activeChange.className = 'price-change';
    } else {
      activeChange.textContent = '--';
      activeChange.className = 'price-change';
    }

    statHigh.textContent = formatPrice(t.high, meta.decimals);
    statLow.textContent = formatPrice(t.low, meta.decimals);
    statQty.textContent = formatQty(t.quantity, meta.qtyDecimals);
    statTime.textContent = formatTime(t.timestamp);
  }

  function renderTape() {
    const rows =
      state.tapeFilter === 'active'
        ? state.tape.filter((r) => r.symbol === state.activeSymbol)
        : state.tape;

    if (rows.length === 0) {
      tapeBody.innerHTML = `<div class="tape-empty">Waiting for ${state.tapeFilter === 'active' ? state.activeSymbol : 'live'} ticks...</div>`;
      return;
    }

    tapeBody.innerHTML = rows
      .slice(0, 60)
      .map((row) => {
        const meta = getSymbolMeta(row.symbol);
        const dirClass = row.direction === 'up' ? 'up' : row.direction === 'down' ? 'down' : '';
        return `
          <div class="tape-row">
            <span class="tape-time">${formatTime(row.timestamp)}</span>
            <span class="tape-sym">${row.symbol}</span>
            <span class="num ${dirClass}">${formatPrice(row.price, meta.decimals)}</span>
            <span class="num">${formatQty(row.quantity, meta.qtyDecimals)}</span>
          </div>
        `;
      })
      .join('');
  }

  function selectSymbol(symbol) {
    if (state.activeSymbol === symbol) return;
    state.activeSymbol = symbol;
    renderTickerAndWatchlist();
    renderActiveSymbolHeader();
    renderTape();
    loadChartData(symbol, state.interval);
  }

  // Incoming tick handler
  function handleTick(tick) {
    const sym = tick.symbol;
    if (!state.ticks[sym]) {
      state.ticks[sym] = {
        price: null,
        prevPrice: null,
        openPrice: null,
        high: null,
        low: null,
        quantity: null,
        timestamp: null,
        direction: 'flat',
      };
    }

    const t = state.ticks[sym];
    const prev = t.price;
    t.prevPrice = prev;
    t.price = tick.price;
    if (t.openPrice === null) t.openPrice = tick.price;
    if (t.high === null || tick.price > t.high) t.high = tick.price;
    if (t.low === null || tick.price < t.low) t.low = tick.price;
    t.quantity = tick.quantity;
    t.timestamp = tick.timestamp;
    t.direction = prev === null ? 'flat' : tick.price > prev ? 'up' : tick.price < prev ? 'down' : t.direction;

    state.ticksInLastSec += 1;
    state.tape.unshift({
      symbol: sym,
      price: tick.price,
      quantity: tick.quantity,
      timestamp: tick.timestamp,
      source: tick.source,
      direction: t.direction,
    });
    if (state.tape.length > 150) state.tape.pop();

    updateLiveCandle(tick);
    renderTickerAndWatchlist();
    if (sym === state.activeSymbol) {
      renderActiveSymbolHeader();
    }
    if (state.tapeFilter === 'all' || sym === state.activeSymbol) {
      renderTape();
    }
  }

  function handleFeedStatus(payload) {
    if (!payload.feeds) return;
    const { binance, indianMarket } = payload.feeds;

    if (binance) {
      binanceBadge.dataset.state = binance.status;
      const label =
        binance.status === 'connected'
          ? 'Live'
          : binance.status === 'reconnecting'
          ? `Reconnecting (#${binance.reconnectAttempts})`
          : 'Connecting';
      binanceStatusText.textContent = label;
    }

    if (indianMarket) {
      state.indianConfigured = Boolean(indianMarket.configured);
      indianBadge.dataset.state = indianMarket.status;
      const label = indianMarket.configured
        ? `${indianMarket.provider} (${indianMarket.status})`
        : 'Standby';
      indianStatusText.textContent = label;
      secretsStatusLine.textContent = indianMarket.configured
        ? `Indian feed: ${indianMarket.provider} (${indianMarket.status})`
        : 'Indian feed: Standby (awaiting secrets)';
    }
  }

  // WebSocket client with exponential-backoff auto-reconnect
  let ws = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;

  function setWsStatus(stateKey, text) {
    wsStatusPill.dataset.state = stateKey;
    wsStatusText.textContent = text;
  }

  function connectWebSocket() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close();
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;
    setWsStatus(reconnectAttempts > 0 ? 'reconnecting' : 'connecting', reconnectAttempts > 0 ? `Reconnecting (#${reconnectAttempts})...` : 'Connecting...');

    ws = new WebSocket(wsUrl);

    ws.addEventListener('open', () => {
      reconnectAttempts = 0;
      setWsStatus('connected', 'Connected');
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'feed_status') {
          handleFeedStatus(msg);
        } else if (msg.symbol && typeof msg.price === 'number') {
          handleTick(msg);
        }
      } catch (err) {
        console.error('Failed to parse WebSocket message:', err);
      }
    });

    ws.addEventListener('close', () => {
      reconnectAttempts += 1;
      const delayMs = Math.min(1000 * Math.pow(2, reconnectAttempts - 1), 15000);
      setWsStatus('reconnecting', `Reconnecting in ${Math.round(delayMs / 1000)}s (#${reconnectAttempts})`);
      reconnectTimer = setTimeout(connectWebSocket, delayMs);
    });

    ws.addEventListener('error', () => {
      // 'close' event will fire right after and schedule reconnect
      setWsStatus('disconnected', 'Connection Error');
    });
  }

  // Event listeners
  tickerStrip.addEventListener('click', (e) => {
    const card = e.target.closest('[data-symbol]');
    if (card) selectSymbol(card.dataset.symbol);
  });

  watchlistList.addEventListener('click', (e) => {
    const item = e.target.closest('[data-symbol]');
    if (item) selectSymbol(item.dataset.symbol);
  });

  document.querySelectorAll('[data-chart-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-chart-type]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.chartType = btn.dataset.chartType;
      applyChartSeriesVisibility();
    });
  });

  document.querySelectorAll('[data-interval]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-interval]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.interval = btn.dataset.interval;
      loadChartData(state.activeSymbol, state.interval);
    });
  });

  document.querySelectorAll('[data-tape-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-tape-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.tapeFilter = btn.dataset.tapeFilter;
      renderTape();
    });
  });

  reconnectBtn.addEventListener('click', () => {
    reconnectAttempts = 0;
    connectWebSocket();
  });

  setInterval(() => {
    tickRateLabel.textContent = `${state.ticksInLastSec} ticks/s`;
    state.ticksInLastSec = 0;
  }, 1000);

  // Boot
  initChart();
  renderTickerAndWatchlist();
  renderActiveSymbolHeader();
  loadChartData(state.activeSymbol, state.interval);
  connectWebSocket();
})();
