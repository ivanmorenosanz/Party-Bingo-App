# AGENTS.md — PolyBingo (Party-Bingo-App)

Concise living architecture & invariants guide. Put dated session logs in `CHANGELOG.md`, not here.

## Stack & Commands
- **Frontend:** React 18, Vite 5, Tailwind CSS 3 (`darkMode: 'class'`), React Router 6, Lucide icons, Socket.IO client.
- **Backend:** Express 4, Socket.IO 4, `sql.js` (file-backed SQLite at `server/bingo.db`, auto-migrated & seeded on startup).
- **Commands:**
  - `npm run dev` — Vite frontend dev server (`http://localhost:5173`)
  - `npm run server` — Express + Socket.IO API server (`http://localhost:3001`)
  - `npm run dev:full` — Runs server + frontend concurrently
  - `npm run build` — Production Vite bundle into `dist/`

## Folder Map
- `shared/gameModes.js` — Single source of truth for the 4 game modes (`market_bingo`, `first_to_line`, `progressive`, `crowd_shuffle`), `3×3`/`4×4` line geometry, `evaluateBoardState`, and log-sum-exp LMSR BUY/SELL pricing.
- `server/` — `index.js` (Express + Socket.IO + `GET /api/rooms`), `db.js` (idempotent migrations + seed data), `socket.js` (live multiplayer rooms & timers), `routes/{bingos,markets,trades,wallets,users,leaderboard}.js`.
- `src/context/` — `ThemeContext`, `ToastContext`, `AuthContext`, `WalletContext`, `GameContext`, `BingoContext`, `PositionsContext`.
- `src/components/` — `layout/AppShell.jsx`, `ui/*`, `charts/PriceChart.jsx`, `trading/{BingoMarketBoard,OrderTicket,OrderDepthLadder,ResolveConsole,PositionsPanel}.jsx`.
- `src/pages/` — `home/HomePage.jsx`, `community/BingoDetailPage.jsx`, `portfolio/PortfolioPage.jsx`, `create/CreatePage.jsx`, `rooms/RoomsPage.jsx`, `gameplay/{RoomLobbyPage,GameplayPage}.jsx`, `leaderboard/LeaderboardPage.jsx`, `profile/ProfilePage.jsx`, `auth/*`.

## Critical Invariants
1. **Single-debit trading:** `POST /api/markets/:marketId/trade` debits/credits `wallets` server-side and returns `newBalance`. Frontend trade handlers MUST call `syncBalance(res.newBalance)` and NEVER call `spendCoins()`/`earnCoins()` after a trade.
2. **Server-backed positions & settlement:** All squares and derived markets (`row`, `col`, `diag`, `two_lines`, `full_board`) live in SQLite (`bingo_squares` + `bingo_derived_markets`) and settle server-side via `settleMarketTrades`. Never store positions in `localStorage`.
3. **Never commit databases or secrets:** `server/bingo.db` is runtime state; `initDb()` automatically creates/migrates/seeds it on startup.
4. **Design language:** Authentic Polymarket Dark + Kalshi Light flat financial UI — hairline `1px` borders (`--border-subtle`), `tabular-nums`, cents notation (`64¢`/`36¢`), zero gradients/glows/emojis/browser `alert()`/`confirm()`, fixed-height terminal tabs (`560px`) and matching Buy/Sell ticket rows to prevent layout jump.
