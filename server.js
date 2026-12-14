require('dotenv').config();
const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: PORT });

console.log(`[Neet-FX-Live] WebSocket relay running on ws://localhost:${PORT}`);

// Broadcast normalized market ticks to all connected frontend clients
function broadcastTick(payload) {
  const message = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

// 1. Global Crypto Feed Adapter (Binance Public Stream)
function connectCryptoFeed() {
  const cryptoUrl = process.env.CRYPTO_WS_URL || 'wss://stream.binance.com:9443/ws/btcusdt@trade';
  const cryptoWs = new WebSocket(cryptoUrl);

  cryptoWs.on('open', () => {
    console.log('[Feed] Connected to Binance WebSocket stream');
  });

  cryptoWs.on('message', (data) => {
    try {
      const tick = JSON.parse(data);
      broadcastTick({
        source: 'BINANCE',
        symbol: tick.s || 'BTCUSDT',
        price: parseFloat(tick.p),
        quantity: parseFloat(tick.q),
        timestamp: tick.T || Date.now(),
      });
    } catch (err) {
      console.error('[Feed Error] Failed to parse crypto tick:', err.message);
    }
  });

  cryptoWs.on('close', () => {
    console.warn('[Feed] Crypto stream closed. Reconnecting in 3s...');
    setTimeout(connectCryptoFeed, 3000);
  });

  cryptoWs.on('error', (err) => {
    console.error('[Feed Error] Crypto WebSocket error:', err.message);
  });
}

// 2. Indian Market Feed Adapter Placeholder (XTS / TrueData)
function connectIndianMarketFeed() {
  if (!process.env.XTS_MARKETDATA_URL) {
    console.log('[Feed] XTS_MARKETDATA_URL not set — skipping Indian market adapter');
    return;
  }
  // Initialize XTS / TrueData Socket.IO or WebSocket session here
  // Normalize incoming ticks to: { source: 'NSE_MCX', symbol, price, quantity, timestamp }
}

wss.on('connection', (ws) => {
  console.log('[Client] New analytics client connected');
  ws.send(JSON.stringify({ status: 'connected', service: 'neet-fx-live' }));
});

connectCryptoFeed();
connectIndianMarketFeed();
