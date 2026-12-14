# neet-fx-live
Open-source real-time multi-asset market analytics and WebSocket charting utilities.
# Neet-FX-Live

Open-source, low-latency multi-asset market analytics engine and real-time WebSocket data relay built for developers, quantitative researchers, and independent learners.

## Features
- **Unified WebSocket Relay:** Aggregates live tick data from multiple market data providers into a single normalized JSON stream.
- **Multi-Asset Coverage:** Supports Indian equities/derivatives (NSE F&O, MCX via XTS / TrueData adapters) alongside global crypto and forex pairs (Binance / Twelve Data).
- **Lightweight & Extensible:** Minimal Node.js backend designed for easy integration with browser-based charting interfaces.

## Architecture
```text
[Market Data Feeds: XTS / TrueData / Binance / TwelveData]
                         │
                         ▼
         [Node.js WebSocket Relay (server.js)]
                         │
                         ▼
       [Normalized JSON Tick Stream (ws://localhost:8080)]
                         │
                         ▼
          [Charting UI / Analytics Client]
