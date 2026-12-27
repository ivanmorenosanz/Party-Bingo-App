# Changelog

All notable engineering changes to **PolyBingo (Party-Bingo-App)** are recorded here.

## 2026-12-26 — Polymarket × Kalshi UI Redesign & End-to-End Game Modes

### Shared Game & Pricing Engine
- Added `shared/gameModes.js` as the single source of truth for both Express and Vite:
  - 4 configured game modes: **Market Bingo** (`market_bingo`), **First to Line** (`first_to_line`), **Progressive Bingo** (`progressive`: 1 Line `+25%` / 25% pot, 2 Lines `+50%` / 30% pot, Full Board `+100%` / 45% pot), and **Crowd Shuffle** (`crowd_shuffle`: 35% First Line / 65% Full Board).
  - Board line geometry (`3×3` and `4×4` rows, columns, diagonals), live board-state evaluator (`evaluateBoardState`), and numerically stable log-sum-exp LMSR BUY/SELL quote & initial-share calculators.

### Backend (`server/`)
- `server/db.js`: Added idempotent startup schema migrations (`PRAGMA table_info`), `bingo_derived_markets` (first-class LMSR contracts for rows, columns, diagonals, `TWO_LINES`, and `FULL_BOARD`), `price_history` tracking, `ensureUserWallet` (1,000 starting coins), leaderboard sync helper, legacy placeholder cleanup, and 4 flagship seeded markets across all 4 modes.
- `server/routes/markets.js`, `server/routes/bingos.js`, `server/routes/trades.js`, `server/routes/wallets.js`, `server/routes/users.js`, `server/routes/leaderboard.js`:
  - Unified LMSR **Buy & Sell** endpoint (`POST /api/markets/:marketId/trade`) across squares and derived markets with single-debit settlement (fixing the legacy double-charge bug) and live Socket.IO `market_update` broadcasts.
  - Added live incremental square resolution (`POST /api/bingos/:id/squares/:squareId/resolve`) with automatic derived-line/2-lines/full-board settlement, Progressive combo bonuses, First-to-Line auto-finish, and idempotent full-board finalization (`POST /api/bingos/:id/resolve`, omitting defaults to `0` instead of `1`).
  - Added real server-computed portfolio positions (`GET /api/trades/positions/:userId`), demo faucet (`POST /api/wallets/:userId/topup`), and persistent username editing (`PUT /api/users/:id`).
- `server/socket.js` & `server/index.js`: Implemented real multiplayer rules across all 4 live room modes (stage milestones, Crowd Shuffle auto-pad + lock-and-start, server-side countdown timer, DB wallet pot settlement, and `GET /api/rooms`).

### Frontend UI & Architecture (`src/`)
- **Design System & Shell:** Replaced the mixed party/cartoon shell with a Polymarket Dark (`#11161F` / `#1C2331`) + Kalshi Light (`#F6F7F9` / `#FFFFFF`) financial design system (`#00C278` Yes, `#E64848` No, `#2E5CFF` Accent, `tabular-nums`, `64¢`/`36¢` cents pricing). Built full-width sticky Top Bar + 5-tab mobile nav (`src/components/layout/AppShell.jsx`), `ThemeContext`, and `ToastContext` (removing all `alert()`/`confirm()` popups).
- **Markets Explore (`HomePage.jsx` / `CommunityPage.jsx`):** Dense 3-column card grid with sticky category + game-mode filter bar, responsive search (`/` shortcut on desktop, compact input below `xl`), mini 3×3 / 4×4 probability matrices, and Top Outcomes with Yes/No cent badges.
- **Flagship Market Terminal (`BingoDetailPage.jsx`, `PriceChart.jsx`, `BingoMarketBoard.jsx`, `OrderTicket.jsx`, `OrderDepthLadder.jsx`, `ResolveConsole.jsx`):** Interactive SVG probability chart with crosshair, 3×3 & 4×4 contract matrix with hover-traced Row/Column/Diagonal/Milestone rails, sticky Buy/Sell Order Ticket with zero tab-height jump, Kalshi-style AMM depth ladder, and live Creator/Demo Host Resolution Console.
- **Portfolio, Create Studio, Live Rooms, Auth, Leaderboard, Profile:** Added real mark-to-market `PortfolioPage.jsx` + `PositionsPanel.jsx` drawer (with inline Sell), unified `CreatePage.jsx` (with 1-click templates & live odds preview), `RoomsPage.jsx`, redesigned `RoomLobbyPage.jsx` & `GameplayPage.jsx` (progressive milestone tracker, host control / player daub toggle, compact 540px board), and clean `LoginPage`, `SignupPage`, `WelcomePage`, `LeaderboardPage`, `ProfilePage`.

### Verification
- `npm run build`: passed cleanly (`1476` modules, zero errors).
- Backend API & Socket.IO integration suite: verified seeded migration idempotency, Buy/Sell LMSR on squares & derived lines, oversell rejection, live square/line/2-lines/full-board resolution with Progressive `+25%` bonus, First-to-Line auto-settlement, 4×4 boards, and multi-stage Live Room pot payouts.
- Independent Headless Chromium Adversarial QA: `60/60` route/viewport/theme checks (`1440×900`, `1280×800`, `390×844` × Dark/Light) with `0` horizontal overflows, `0` console/page/HTTP errors, `0 px` tab/ticket height jump, exact wallet math (`1000 − 711 = 289`, `289 − 103 = 186`, `+286 = 472`, `+1850 = 2322`), and visual screenshot inspection.
