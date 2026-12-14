require('dotenv').config();
const http = require('http');
const path = require('path');
const express = require('express');
const WebSocket = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';

const CRYPTO_STREAMS = (process.env.CRYPTO_STREAMS || 'btcusdt@trade/ethusdt@trade')
  .split(/[\/,]/)
  .map((s) => s.trim())
  .filter(Boolean);

const BINANCE_WS_URLS = process.env.CRYPTO_WS_URL
  ? [process.env.CRYPTO_WS_URL]
  : [
      `wss://stream.binance.com:9443/stream?streams=${CRYPTO_STREAMS.join('/')}`,
      `wss://data-stream.binance.vision/stream?streams=${CRYPTO_STREAMS.join('/')}`,
    ];

const BINANCE_REST_BASES = [
  'https://api.binance.com',
  'https://data-api.binance.vision',
];

const ALLOWED_KLINE_SYMBOLS = new Set(['BTCUSDT', 'ETHUSDT']);
const ALLOWED_INTERVALS = new Set(['1m', '5m', '15m', '1h']);

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Serve Lightweight Charts from node_modules to avoid external CDN failures
app.use(
  '/vendor',
  express.static(path.join(__dirname, 'node_modules/lightweight-charts/dist'))
);
app.use(express.static(path.join(__dirname, 'public')));

// Runtime feed state & latest ticks per symbol
const latestTicks = new Map();
const feedState = {
  binance: {
    status: 'connecting',
    endpoint: BINANCE_WS_URLS[0],
    reconnectAttempts: 0,
    lastTickAt: null,
  },
  indianMarket: {
    provider: null,
    configured: false,
    status: 'standby',
    missingSecrets: [],
    lastTickAt: null,
  },
};

function getIndianMarketConfig() {
  const hasXts = Boolean(process.env.XTS_MARKETDATA_URL);
  const hasTrueData = Boolean(
    process.env.TRUEDATA_WS_URL || (process.env.TRUEDATA_USER && process.env.TRUEDATA_PASSWORD)
  );

  if (hasXts) {
    return {
      provider: 'XTS',
      configured: true,
      url: process.env.XTS_MARKETDATA_URL,
      hasApiKey: Boolean(process.env.XTS_API_KEY),
      hasSecretKey: Boolean(process.env.XTS_SECRET_KEY),
    };
  }
  if (hasTrueData) {
    return {
      provider: 'TRUEDATA',
      configured: true,
      url: process.env.TRUEDATA_WS_URL || 'wss://push.truedata.in:8082',
      hasUser: Boolean(process.env.TRUEDATA_USER),
      hasPassword: Boolean(process.env.TRUEDATA_PASSWORD),
    };
  }
  return {
    provider: null,
    configured: false,
    missingSecrets: [
      'XTS_MARKETDATA_URL',
      'XTS_API_KEY',
      'XTS_SECRET_KEY',
      'TRUEDATA_WS_URL',
      'TRUEDATA_USER',
      'TRUEDATA_PASSWORD',
    ],
  };
}

function getStatusPayload() {
  return {
    type: 'feed_status',
    service: 'neet-fx-live',
    uptimeSec: Math.floor(process.uptime()),
    connectedClients: wss.clients.size,
    feeds: feedState,
  };
}

function broadcastJson(payload) {
  const message = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

// Broadcast normalized market ticks: { source, symbol, price, quantity, timestamp }
function broadcastTick(payload) {
  if (!payload || !payload.symbol || !Number.isFinite(payload.price)) return;
  latestTicks.set(payload.symbol, payload);
  broadcastJson(payload);
}

// REST endpoint: relay & feed status (never exposes secret values)
app.get('/api/status', (_req, res) => {
  res.json(getStatusPayload());
});

// REST endpoint: historical klines proxy for Lightweight Charts initial load
app.get('/api/klines/:symbol', async (req, res) => {
  const symbol = String(req.params.symbol || '').toUpperCase();
  const interval = String(req.query.interval || '1m');
  const limit = Math.min(Math.max(Number(req.query.limit) || 120, 10), 500);

  if (!ALLOWED_KLINE_SYMBOLS.has(symbol)) {
    return res.status(404).json({ error: `Historical klines unavailable for ${symbol}` });
  }
  if (!ALLOWED_INTERVALS.has(interval)) {
    return res.status(400).json({ error: `Unsupported interval: ${interval}` });
  }

  for (const base of BINANCE_REST_BASES) {
    try {
      const url = `${base}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) continue;
      const raw = await response.json();
      const candles = raw.map((k) => ({
        time: Math.floor(k[0] / 1000),
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }));
      return res.json({ symbol, interval, candles });
    } catch (err) {
      console.warn(`[REST] Klines fetch failed from ${base}:`, err.message);
    }
  }

  return res.status(502).json({ error: 'Unable to fetch historical klines from Binance' });
});

// 1. Global Crypto Feed Adapter (Binance Public Stream with fallback & exponential backoff)
let binanceUrlIndex = 0;
let binanceReconnectTimer = null;

function connectCryptoFeed() {
  if (binanceReconnectTimer) {
    clearTimeout(binanceReconnectTimer);
    binanceReconnectTimer = null;
  }

  const cryptoUrl = BINANCE_WS_URLS[binanceUrlIndex % BINANCE_WS_URLS.length];
  feedState.binance.status = feedState.binance.reconnectAttempts > 0 ? 'reconnecting' : 'connecting';
  feedState.binance.endpoint = cryptoUrl;
  broadcastJson(getStatusPayload());

  const cryptoWs = new WebSocket(cryptoUrl);
  let opened = false;

  cryptoWs.on('open', () => {
    opened = true;
    feedState.binance.status = 'connected';
    feedState.binance.reconnectAttempts = 0;
    console.log(`[Feed] Connected to Binance WebSocket stream (${cryptoUrl})`);
    broadcastJson(getStatusPayload());
  });

  cryptoWs.on('message', (raw) => {
    try {
      const parsed = JSON.parse(raw);
      // Support both combined stream ({ stream, data }) and single-stream trade payloads
      const tick = parsed.data || parsed;
      if (!tick || tick.p === undefined) return;

      const normalized = {
        source: 'BINANCE',
        symbol: tick.s || 'BTCUSDT',
        price: parseFloat(tick.p),
        quantity: parseFloat(tick.q),
        timestamp: tick.T || Date.now(),
      };
      feedState.binance.lastTickAt = normalized.timestamp;
      broadcastTick(normalized);
    } catch (err) {
      console.error('[Feed Error] Failed to parse crypto tick:', err.message);
    }
  });

  cryptoWs.on('close', () => {
    if (!opened && BINANCE_WS_URLS.length > 1) {
      binanceUrlIndex = (binanceUrlIndex + 1) % BINANCE_WS_URLS.length;
    }
    feedState.binance.reconnectAttempts += 1;
    feedState.binance.status = 'reconnecting';
    const delayMs = Math.min(2000 * Math.pow(1.5, feedState.binance.reconnectAttempts - 1), 15000);
    console.warn(`[Feed] Crypto stream closed. Reconnecting in ${Math.round(delayMs / 1000)}s...`);
    broadcastJson(getStatusPayload());
    binanceReconnectTimer = setTimeout(connectCryptoFeed, delayMs);
  });

  cryptoWs.on('error', (err) => {
    console.error('[Feed Error] Crypto WebSocket error:', err.message);
  });
}

// 2. Indian Market Feed Adapter (TrueData / XTS via Replit Secrets)
let indianReconnectTimer = null;

function connectIndianMarketFeed() {
  const cfg = getIndianMarketConfig();
  feedState.indianMarket.provider = cfg.provider;
  feedState.indianMarket.configured = cfg.configured;
  feedState.indianMarket.missingSecrets = cfg.missingSecrets || [];

  if (!cfg.configured) {
    feedState.indianMarket.status = 'standby';
    console.log(
      '[Feed] XTS / TrueData secrets not set — Indian market adapter (NIFTY, GOLD) on standby'
    );
    return;
  }

  feedState.indianMarket.status = 'connecting';
  console.log(`[Feed] Initializing ${cfg.provider} Indian market adapter...`);

  // Connect to configured WebSocket endpoint when TrueData / XTS URL is provided via Replit Secrets
  try {
    const ws = new WebSocket(cfg.url);

    ws.on('open', () => {
      feedState.indianMarket.status = 'connected';
      console.log(`[Feed] Connected to ${cfg.provider} stream`);
      broadcastJson(getStatusPayload());
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        const symbol = (msg.symbol || msg.Symbol || msg.Touchline?.InstrumentName || '').toUpperCase();
        const price = parseFloat(msg.price ?? msg.LTP ?? msg.Touchline?.LastTradedPrice);
        const quantity = parseFloat(msg.quantity ?? msg.LTQ ?? msg.Touchline?.LastTradedQunatity ?? 0);
        const timestamp = Number(msg.timestamp || msg.Timestamp) || Date.now();

        if (symbol && Number.isFinite(price)) {
          feedState.indianMarket.lastTickAt = timestamp;
          broadcastTick({
            source: 'NSE_MCX',
            symbol,
            price,
            quantity: Number.isFinite(quantity) ? quantity : 0,
            timestamp,
          });
        }
      } catch (err) {
        console.error(`[Feed Error] Failed to parse ${cfg.provider} tick:`, err.message);
      }
    });

    ws.on('close', () => {
      feedState.indianMarket.status = 'reconnecting';
      console.warn(`[Feed] ${cfg.provider} stream closed. Reconnecting in 5s...`);
      broadcastJson(getStatusPayload());
      indianReconnectTimer = setTimeout(connectIndianMarketFeed, 5000);
    });

    ws.on('error', (err) => {
      console.error(`[Feed Error] ${cfg.provider} WebSocket error:`, err.message);
    });
  } catch (err) {
    feedState.indianMarket.status = 'error';
    console.error(`[Feed Error] Could not open ${cfg.provider} stream:`, err.message);
  }
}

// Client WebSocket lifecycle & heartbeat
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  console.log(`[Client] New analytics client connected (total: ${wss.clients.size})`);
  ws.send(JSON.stringify({ status: 'connected', service: 'neet-fx-live' }));
  ws.send(JSON.stringify(getStatusPayload()));

  // Replay latest known ticks so newly connected dashboards populate immediately
  for (const tick of latestTicks.values()) {
    ws.send(JSON.stringify(tick));
  }

  ws.on('close', () => {
    broadcastJson(getStatusPayload());
  });
});

const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

server.listen(PORT, HOST, () => {
  console.log(`[Neet-FX-Live] Dashboard & WebSocket relay running on http://localhost:${PORT}`);
  connectCryptoFeed();
  connectIndianMarketFeed();
});
