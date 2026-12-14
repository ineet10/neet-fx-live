# Neet-FX-Live

Open-source, low-latency multi-asset market analytics engine, real-time WebSocket data relay, and dark-mode charting dashboard built for developers, quantitative researchers, and independent learners.

## Features
- **Unified WebSocket Relay (`server.js`):** Streams normalized JSON ticks (`{ source, symbol, price, quantity, timestamp }`) from Binance (`BTCUSDT`, `ETHUSDT`) and supports plugging in TrueData / XTS feeds via Replit Secrets.
- **Dark-Mode Analytics Dashboard (`public/`):** Served by Express on the same port as the WebSocket relay, featuring a live tick ticker, interactive Candlestick/Line chart powered by Lightweight Charts, multi-symbol watchlist (`BTCUSDT`, `ETHUSDT`, plus placeholders for `NIFTY` & `GOLD`), and live tick tape.
- **Resilient Auto-Reconnect:** Both the upstream Binance feed adapter and the browser WebSocket client automatically reconnect with exponential backoff and surface live connection status in the dashboard header.

## Architecture
```text
[Market Data Feeds: Binance / XTS / TrueData]
                      │
                      ▼
 [Express + Node.js WebSocket Relay (server.js)]
                      │
        ┌─────────────┴─────────────┐
        ▼                           ▼
[REST: /api/status,         [Normalized JSON Tick Stream
 /api/klines/:symbol]        ws://localhost:8080]
        └─────────────┬─────────────┘
                      ▼
    [Dark-Mode Lightweight Charts UI (public/)]
```

## Quick Start
```bash
npm install
npm start
```
Open `http://localhost:8080` in your browser.

## Environment Variables (Replit Secrets)
| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP & WebSocket port (default: `8080`) |
| `CRYPTO_STREAMS` | Binance trade streams (default: `btcusdt@trade/ethusdt@trade`) |
| `CRYPTO_WS_URL` | Optional custom Binance WebSocket URL override |
| `XTS_MARKETDATA_URL` | XTS market data WebSocket URL (NSE F&O / MCX) |
| `XTS_API_KEY` | XTS API key |
| `XTS_SECRET_KEY` | XTS secret key |
| `TRUEDATA_WS_URL` | TrueData WebSocket URL (NSE F&O / MCX) |
| `TRUEDATA_USER` | TrueData username |
| `TRUEDATA_PASSWORD` | TrueData password |
