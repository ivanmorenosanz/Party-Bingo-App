import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  LMSR_B,
  normalizeGameMode,
  getDerivedMarketDefinitions,
  evaluateBoardState,
  sharesForProbability,
  lmsrPrice,
  estimateDerivedProbability,
} from '../shared/gameModes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Database file path
const dbPath = path.join(__dirname, 'bingo.db');

let db = null;

// ---------------------------------------------------------------------------
// Migration helpers
// ---------------------------------------------------------------------------

// Idempotently add a column to an existing table (safe for on-disk bingo.db).
function ensureColumn(table, column, definition) {
  if (!db) return false;
  const info = getAll(db.exec(`PRAGMA table_info(${table})`));
  if (info.length === 0) return false; // table doesn't exist yet
  const exists = info.some((row) => row.name === column);
  if (exists) return false;
  db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}

function columnExists(table, column) {
  if (!db) return false;
  const info = getAll(db.exec(`PRAGMA table_info(${table})`));
  return info.some((row) => row.name === column);
}

// Simple deterministic PRNG so seeded price history is stable across runs.
function makeRng(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v, min = 0.02, max = 0.98) => Math.min(max, Math.max(min, v));

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

// ---------------------------------------------------------------------------
// Derived markets + history helpers
// ---------------------------------------------------------------------------

function generateDerivedMarketsForBingo(bingoRow, forcedDefinitions = null) {
  if (!db || !bingoRow) return 0;
  const existing = getFirst(
    db.exec('SELECT COUNT(*) AS count FROM bingo_derived_markets WHERE bingo_id = ?', [bingoRow.id])
  );
  if ((existing?.count || 0) > 0) return 0;

  const gridSize = Number(bingoRow.grid_size) || 3;
  const gameMode = normalizeGameMode(bingoRow.game_mode);
  const squares = getAll(
    db.exec('SELECT * FROM bingo_squares WHERE bingo_id = ? ORDER BY position ASC', [bingoRow.id])
  );
  const squareProbs = [];
  for (let i = 0; i < gridSize * gridSize; i += 1) squareProbs[i] = 0.5;
  squares.forEach((sq, index) => {
    const pos = Number.isInteger(sq.position) ? sq.position : index;
    if (pos >= 0 && pos < gridSize * gridSize) {
      const p = Number(sq.current_price ?? sq.initial_probability ?? 0.5);
      squareProbs[pos] = Number.isFinite(p) && p > 0 && p < 1 ? p : 0.5;
    }
  });

  const definitions = forcedDefinitions || getDerivedMarketDefinitions(gridSize, gameMode);
  let inserted = 0;

  definitions.forEach((def) => {
    const positions = def.marketType === 'two_lines' ? [] : (def.positions || []);
    const probability = estimateDerivedProbability(squareProbs, def.marketType, positions);
    const { yesShares, noShares } = sharesForProbability(probability, LMSR_B);
    const price = lmsrPrice(yesShares, noShares, LMSR_B);
    const id = `dm_${bingoRow.id}_${def.code}`;
    db.run(
      `INSERT OR IGNORE INTO bingo_derived_markets
        (id, bingo_id, market_type, code, label, square_positions, multiplier, initial_probability, yes_shares, no_shares, liquidity, current_price, volume, status, resolved_outcome)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL)`,
      [
        id,
        bingoRow.id,
        def.marketType,
        def.code,
        def.label,
        JSON.stringify(positions),
        def.multiplier || 1.0,
        round4(probability),
        yesShares,
        noShares,
        LMSR_B,
        price,
        0,
      ]
    );
    inserted += 1;
  });

  return inserted;
}

function seedPriceHistory(bingoId, marketId, endPrice, baseVolume, nowMs) {
  if (!db) return;
  const rng = makeRng(`${bingoId}:${marketId}`);
  const points = 10;
  const end = clamp01(Number(endPrice) || 0.5, 0.03, 0.97);
  const start = clamp01(end + (rng() - 0.5) * 0.18, 0.04, 0.96);

  for (let i = 0; i < points; i += 1) {
    const t = i / (points - 1);
    const drift = start + (end - start) * t;
    const wobble = (rng() - 0.5) * 0.045 * (1 - t * 0.5);
    const price = i === points - 1 ? end : clamp01(drift + wobble, 0.02, 0.98);
    const volume = Math.max(25, Math.floor((baseVolume / points) * (0.5 + rng() * 1.2)));
    const timestamp = new Date(nowMs - (points - 1 - i) * 3 * 60 * 60 * 1000).toISOString();
    db.run(
      `INSERT OR IGNORE INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [`ph_${marketId}_${i}`, bingoId, marketId, round4(price), volume, timestamp]
    );
  }
}

// ---------------------------------------------------------------------------
// Seed data
// ---------------------------------------------------------------------------

const SEED_CREATOR_ID = 'seed-creator-polybingo';

const FLAGSHIP_SEEDS = [
  {
    id: 'seed-market-ai-keynote',
    title: 'AI Keynote Live: What Gets Announced?',
    description:
      'Trade YES/NO on every headline moment from the flagship AI keynote. Rows, columns, diagonals and the Full Board all have live LMSR markets.',
    category: 'Tech & AI',
    gameMode: 'market_bingo',
    gridSize: 3,
    daysFromNow: 5,
    totalVolume: 48200,
    tags: ['tech', 'ai', 'keynote'],
    squares: [
      { text: 'OpenAI announces a new flagship model at the keynote', prob: 0.72 },
      { text: 'Demo shows a real-time voice agent placing a food order', prob: 0.64 },
      { text: 'New on-device AI runs fully offline on a laptop', prob: 0.46 },
      { text: 'Live coding demo ships a working app before the talk ends', prob: 0.58 },
      { text: 'AI agent books a meeting end-to-end without human help', prob: 0.52 },
      { text: 'Keynote reveals multimodal video generation', prob: 0.68 },
      { text: 'A pricing cut is announced for the developer API', prob: 0.34 },
      { text: 'A robot walks on stage during the demo', prob: 0.28 },
      { text: 'A skeptical journalist asks about AI safety', prob: 0.78 },
    ],
  },
  {
    id: 'seed-prog-champions-night',
    title: 'Champions Night: Progressive Matchday',
    description:
      'Progressive Bingo across a huge knockout night. 1 Line pays 1.5x, any 2 Lines pay 2.5x and the Full Board Blackout pays 5.0x.',
    category: 'Sports',
    gameMode: 'progressive',
    gridSize: 3,
    daysFromNow: 3,
    totalVolume: 36750,
    tags: ['football', 'sports', 'progressive'],
    squares: [
      { text: 'Holders advance to the next round', prob: 0.7 },
      { text: 'Match decided by a penalty shootout', prob: 0.38 },
      { text: 'Underdog knocks out a top seed', prob: 0.32 },
      { text: 'Hat-trick scored in a knockout tie', prob: 0.26 },
      { text: 'Goalkeeper saves a penalty', prob: 0.48 },
      { text: 'Match goes to extra time', prob: 0.55 },
      { text: 'Red card shown to either side', prob: 0.36 },
      { text: 'Clean sheet for the away side', prob: 0.42 },
      { text: 'Late winner in the 90th minute or later', prob: 0.62 },
    ],
  },
  {
    id: 'seed-sprint-crypto-week',
    title: 'Crypto Catalyst Week: First to Line Sprint',
    description:
      'First to Line sprint on the biggest crypto and macro catalysts of the week. The first completed Row, Column or Diagonal settles the round instantly.',
    category: 'Crypto',
    gameMode: 'first_to_line',
    gridSize: 3,
    daysFromNow: 4,
    totalVolume: 28400,
    tags: ['crypto', 'macro', 'sprint'],
    squares: [
      { text: 'Bitcoin trades above $100k at any point this week', prob: 0.66 },
      { text: 'Ethereum ETF sees record daily inflows', prob: 0.44 },
      { text: 'Fed holds rates unchanged at the next meeting', prob: 0.74 },
      { text: 'Solana flips BNB by market cap', prob: 0.3 },
      { text: 'A top-10 token drops more than 15% in a day', prob: 0.4 },
      { text: 'Stablecoin market cap hits a new all-time high', prob: 0.58 },
      { text: 'Major exchange announces a new Layer-2 network', prob: 0.34 },
      { text: 'BTC dominance falls below 55%', prob: 0.36 },
      { text: 'US CPI print comes in below expectations', prob: 0.52 },
    ],
  },
  {
    id: 'seed-shuffle-awards-party',
    title: 'Awards Night Party: 4x4 Crowd Shuffle',
    description:
      'Crowd Shuffle party pool on a 4x4 board. Players submit tiles, the server shuffles boards, and First Line (35%) plus Full Board (65%) both pay out.',
    category: 'Pop Culture',
    gameMode: 'crowd_shuffle',
    gridSize: 4,
    daysFromNow: 6,
    totalVolume: 12400,
    tags: ['awards', 'pop-culture', 'party', '4x4'],
    squares: [
      { text: 'Best Dressed steals the red carpet', prob: 0.68 },
      { text: 'Host opens the show with a musical number', prob: 0.57 },
      { text: 'Upset winner takes a major category', prob: 0.42 },
      { text: 'Acceptance speech gets played off by music', prob: 0.72 },
      { text: 'Celebrity brings a surprise plus-one', prob: 0.35 },
      { text: 'Live TV bleep cuts a winner\'s speech', prob: 0.45 },
      { text: 'A sequel or reboot wins a top award', prob: 0.38 },
      { text: 'Audience gives a standing ovation', prob: 0.64 },
      { text: 'Fashion meme trends within minutes', prob: 0.6 },
      { text: 'Presenter misreads the winner\'s name', prob: 0.33 },
      { text: 'Tribute segment honours a late legend', prob: 0.55 },
      { text: 'Someone thanks their dog in a speech', prob: 0.29 },
      { text: 'Afterparty photo goes viral by morning', prob: 0.71 },
      { text: 'Music performance ends with a confetti finale', prob: 0.66 },
      { text: 'Winner forgets to thank the director', prob: 0.48 },
      { text: 'Host cracks a joke about the show running long', prob: 0.75 },
    ],
  },
];

const SEED_LEADERBOARD_PLAYERS = [
  { id: 'seed-player-luna', username: 'LunaOracle', profit: 18450, wins: 42, losses: 15, streak: 5 },
  { id: 'seed-player-kai', username: 'KaiSharps', profit: 15220, wins: 38, losses: 14, streak: 3 },
  { id: 'seed-player-mika', username: 'MikaMoves', profit: 12890, wins: 35, losses: 16, streak: 4 },
  { id: 'seed-player-tess', username: 'TessTick', profit: 10430, wins: 31, losses: 15, streak: 2 },
  { id: 'seed-player-omar', username: 'OmarOdds', profit: 8760, wins: 28, losses: 16, streak: 1 },
  { id: 'seed-player-juno', username: 'JunoJinx', profit: 6420, wins: 24, losses: 17, streak: 2 },
  { id: 'seed-player-rex', username: 'RexRally', profit: 4980, wins: 21, losses: 18, streak: 0 },
  { id: 'seed-player-nova', username: 'NovaNails', profit: 3110, wins: 18, losses: 19, streak: 1 },
];

const LEADERBOARD_TIMEFRAMES = ['daily', 'weekly', 'all_time'];

function computeLeaderboardScore(stats) {
  const { netProfit = 0, wins = 0, losses = 0, currentStreak = 0 } = stats;
  const total = wins + losses;
  const profitLog = Math.log10(Math.max(netProfit, 1));
  const profitScore = Math.min((profitLog / 5) * 100, 100);
  const winRateScore = total < 10 ? 0 : (wins / total) * 100;
  const activityScore = Math.min(Math.log2(total + 1) * 10, 100);
  const streakBonus = Math.min(currentStreak * 2, 20);
  return (
    profitScore * 0.4 + winRateScore * 0.35 + activityScore * 0.15 + streakBonus * 0.1
  );
}

function seedFlagshipMarkets() {
  if (!db) return;

  // System creator user for flagship markets
  db.run(
    `INSERT OR IGNORE INTO users (id, username, email, password_hash, is_verified, is_guest)
     VALUES (?, ?, ?, ?, 1, 0)`,
    [SEED_CREATOR_ID, 'PolyBingoDesk', 'desk@polybingo.local', '!']
  );
  ensureUserWallet(SEED_CREATOR_ID, 250000);

  const nowMs = Date.now();

  FLAGSHIP_SEEDS.forEach((seed) => {
    const existing = getFirst(db.exec('SELECT id FROM bingos WHERE id = ?', [seed.id]));
    if (existing) return; // idempotent by fixed ID

    const endsAt = new Date(nowMs + seed.daysFromNow * 24 * 60 * 60 * 1000).toISOString();
    const createdAt = new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString();

    db.run(
      `INSERT INTO bingos
        (id, title, category, creator_id, status, resolution_time, created_at, description, game_mode, grid_size, currency, ends_at, tags, total_volume, resolved_at)
       VALUES (?, ?, ?, ?, 'open', NULL, ?, ?, ?, ?, 'coins', ?, ?, ?, NULL)`,
      [
        seed.id,
        seed.title,
        seed.category,
        SEED_CREATOR_ID,
        createdAt,
        seed.description,
        seed.gameMode,
        seed.gridSize,
        endsAt,
        JSON.stringify(seed.tags),
        seed.totalVolume,
      ]
    );

    const squareRng = makeRng(`squares:${seed.id}`);
    const squareVolumeBudget = Math.round(seed.totalVolume * 0.55);

    seed.squares.forEach((sq, index) => {
      const squareId = `${seed.id}-sq-${index + 1}`;
      const prob = Math.min(0.96, Math.max(0.04, sq.prob));
      const { yesShares, noShares } = sharesForProbability(prob, LMSR_B);
      const price = lmsrPrice(yesShares, noShares, LMSR_B);
      const volume = Math.max(
        150,
        Math.round((squareVolumeBudget / seed.squares.length) * (0.45 + squareRng() * 1.1))
      );

      db.run(
        `INSERT OR IGNORE INTO bingo_squares
          (id, bingo_id, description, outcome_type, initial_probability, status, resolved_outcome, position, yes_shares, no_shares, liquidity, current_price, volume)
         VALUES (?, ?, ?, 'boolean', ?, 'open', NULL, ?, ?, ?, ?, ?, ?)`,
        [squareId, seed.id, sq.text, prob, index, yesShares, noShares, LMSR_B, price, volume]
      );

      seedPriceHistory(seed.id, squareId, price, volume, nowMs);
    });

    const bingoRow = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [seed.id]));
    const definitions = getDerivedMarketDefinitions(seed.gridSize, seed.gameMode);
    generateDerivedMarketsForBingo(bingoRow, definitions);

    // Seed 10 timestamped price history points per derived market as well
    const derivedRng = makeRng(`derived:${seed.id}`);
    const derivedRows = getAll(
      db.exec('SELECT * FROM bingo_derived_markets WHERE bingo_id = ?', [seed.id])
    );
    const derivedVolumeBudget = Math.max(
      800,
      Math.round(seed.totalVolume * 0.45)
    );
    derivedRows.forEach((market) => {
      const volume = Math.max(
        100,
        Math.round((derivedVolumeBudget / Math.max(1, derivedRows.length)) * (0.5 + derivedRng() * 1.0))
      );
      db.run('UPDATE bingo_derived_markets SET volume = ? WHERE id = ?', [volume, market.id]);
      seedPriceHistory(seed.id, market.id, market.current_price, volume, nowMs);
    });
  });
}

function seedLeaderboard() {
  if (!db) return;
  const now = new Date().toISOString();
  SEED_LEADERBOARD_PLAYERS.forEach((player, idx) => {
    LEADERBOARD_TIMEFRAMES.forEach((timeframe) => {
      const id = `seed-lb-${player.username.toLowerCase()}-${timeframe}`;
      const existing = getFirst(
        db.exec('SELECT id FROM leaderboard WHERE user_id = ? AND timeframe = ?', [
          player.id,
          timeframe,
        ])
      );
      if (existing) return;

      // Slightly scale activity for shorter timeframes
      const factor = timeframe === 'daily' ? 0.18 : timeframe === 'weekly' ? 0.55 : 1;
      const wins = Math.max(1, Math.round(player.wins * factor));
      const losses = Math.max(1, Math.round(player.losses * factor));
      const netProfit = Math.round(player.profit * factor);
      const currentStreak = Math.max(0, Math.round(player.streak * (timeframe === 'daily' ? 0.6 : 1)));
      const total = wins + losses;
      const winRate = total > 0 ? (wins / total) * 100 : 0;
      const score = computeLeaderboardScore({
        netProfit,
        wins,
        losses,
        currentStreak,
      });

      db.run(
        `INSERT OR IGNORE INTO leaderboard
          (id, user_id, username, timeframe, score, rank, net_profit, wins, losses, total_predictions, win_rate, current_streak, last_updated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          player.id,
          player.username,
          timeframe,
          Math.round(score * 100) / 100,
          idx + 1,
          netProfit,
          wins,
          losses,
          total,
          Math.round(winRate * 100) / 100,
          currentStreak,
          now,
        ]
      );
    });
  });
}

// ---------------------------------------------------------------------------
// Startup hygiene: purge legacy junk test markets
// ---------------------------------------------------------------------------

const JUNK_TEST_TITLES = ['ytutyu', 'test3 ', 'test3', 'gnvcnhvch', 'rttdrt'];
const PLACEHOLDER_SQUARE_RE = /^[0-9+]+$/;

function cleanupJunkTestBingos() {
  if (!db) return 0;
  let removed = 0;

  JUNK_TEST_TITLES.forEach((title) => {
    const row = getFirst(
      db.exec('SELECT id, total_volume FROM bingos WHERE title = ?', [title])
    );
    if (!row) return;
    if (Number(row.total_volume) !== 0) return;

    const squares = getAll(
      db.exec('SELECT description FROM bingo_squares WHERE bingo_id = ?', [row.id])
    );
    const isPlaceholder =
      squares.length > 0 &&
      squares.every((sq) => PLACEHOLDER_SQUARE_RE.test(String(sq.description ?? '').trim()));
    if (!isPlaceholder) return;

    db.run('DELETE FROM bingo_squares WHERE bingo_id = ?', [row.id]);
    db.run('DELETE FROM bingo_derived_markets WHERE bingo_id = ?', [row.id]);
    db.run('DELETE FROM price_history WHERE bingo_id = ?', [row.id]);
    db.run('DELETE FROM trades WHERE bingo_id = ?', [row.id]);
    db.run('DELETE FROM bingos WHERE id = ?', [row.id]);
    removed += 1;
  });

  return removed;
}

// ---------------------------------------------------------------------------
// Init database
// ---------------------------------------------------------------------------

export async function initDb() {
  const SQL = await initSqlJs();

  // Load existing database or create new one
  if (fs.existsSync(dbPath)) {
    const buffer = fs.readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  // Create tables
  db.run(`
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT UNIQUE NOT NULL,
            email TEXT UNIQUE,
            password_hash TEXT,
            avatar TEXT DEFAULT '{"character":"warrior","frame":"default","background":"purple","badge":null,"effect":null}',
            owned_cosmetics TEXT DEFAULT '["default","purple","warrior","mage"]',
            rewards TEXT DEFAULT '[]',
            stats TEXT DEFAULT '{"gamesPlayed":0,"gamesWon":0,"totalBingos":0,"currentStreak":0,"bestStreak":0,"urs":{"correctTrades":0,"totalTrades":0,"resolvedTrades":0}}',
            leagues TEXT DEFAULT '[]',
            is_guest INTEGER DEFAULT 0,
            is_verified INTEGER DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS wallets (
            user_id TEXT PRIMARY KEY,
            coins INTEGER DEFAULT 1000
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS transactions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            type TEXT NOT NULL,
            amount INTEGER NOT NULL,
            description TEXT,
            timestamp TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS bingos (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT,
            creator_id TEXT,
            status TEXT DEFAULT 'open',
            resolution_time TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            description TEXT DEFAULT '',
            game_mode TEXT DEFAULT 'market_bingo',
            grid_size INTEGER DEFAULT 3,
            currency TEXT DEFAULT 'coins',
            ends_at TEXT,
            tags TEXT DEFAULT '[]',
            total_volume INTEGER DEFAULT 0,
            resolved_at TEXT
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS bingo_squares (
            id TEXT PRIMARY KEY,
            bingo_id TEXT NOT NULL,
            description TEXT NOT NULL,
            outcome_type TEXT DEFAULT 'boolean',
            initial_probability REAL DEFAULT 0.5,
            status TEXT DEFAULT 'open',
            resolved_outcome INTEGER DEFAULT NULL,
            position INTEGER,
            yes_shares REAL DEFAULT 0,
            no_shares REAL DEFAULT 0,
            liquidity REAL DEFAULT 100,
            current_price REAL DEFAULT 0.5,
            volume INTEGER DEFAULT 0
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS trades (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            square_id TEXT NOT NULL,
            direction TEXT NOT NULL,
            amount INTEGER NOT NULL,
            price_at_trade REAL,
            timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
            resolved INTEGER DEFAULT 0,
            payout INTEGER DEFAULT NULL,
            bingo_id TEXT,
            market_id TEXT,
            market_kind TEXT DEFAULT 'square',
            side TEXT DEFAULT 'BUY',
            cost_coins INTEGER DEFAULT 0
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS bingo_derived_markets (
            id TEXT PRIMARY KEY,
            bingo_id TEXT NOT NULL,
            market_type TEXT NOT NULL,
            code TEXT NOT NULL,
            label TEXT NOT NULL,
            square_positions TEXT NOT NULL,
            multiplier REAL DEFAULT 1.0,
            initial_probability REAL DEFAULT 0.25,
            yes_shares REAL DEFAULT 0,
            no_shares REAL DEFAULT 0,
            liquidity REAL DEFAULT 100,
            current_price REAL DEFAULT 0.25,
            volume INTEGER DEFAULT 0,
            status TEXT DEFAULT 'open',
            resolved_outcome INTEGER DEFAULT NULL
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS price_history (
            id TEXT PRIMARY KEY,
            bingo_id TEXT NOT NULL,
            market_id TEXT NOT NULL,
            price REAL NOT NULL,
            volume INTEGER DEFAULT 0,
            timestamp TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS leaderboard (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            username TEXT,
            timeframe TEXT NOT NULL,
            score REAL DEFAULT 0,
            rank INTEGER DEFAULT 0,
            net_profit INTEGER DEFAULT 0,
            wins INTEGER DEFAULT 0,
            losses INTEGER DEFAULT 0,
            total_predictions INTEGER DEFAULT 0,
            win_rate REAL DEFAULT 0,
            current_streak INTEGER DEFAULT 0,
            last_updated TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user_id, timeframe)
        )
    `);

  db.run(`
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            expires_at TEXT
        )
    `);

  // Ensure all new columns exist on pre-existing on-disk databases (idempotent)
  ensureColumn('users', 'is_verified', 'INTEGER DEFAULT 0');
  ensureColumn('wallets', 'coins', 'INTEGER DEFAULT 1000');
  ensureColumn('bingos', 'description', "TEXT DEFAULT ''");
  ensureColumn('bingos', 'game_mode', "TEXT DEFAULT 'market_bingo'");
  ensureColumn('bingos', 'grid_size', 'INTEGER DEFAULT 3');
  ensureColumn('bingos', 'currency', "TEXT DEFAULT 'coins'");
  ensureColumn('bingos', 'ends_at', 'TEXT');
  ensureColumn('bingos', 'tags', "TEXT DEFAULT '[]'");
  ensureColumn('bingos', 'total_volume', 'INTEGER DEFAULT 0');
  ensureColumn('bingos', 'resolved_at', 'TEXT');
  ensureColumn('bingo_squares', 'yes_shares', 'REAL DEFAULT 0');
  ensureColumn('bingo_squares', 'no_shares', 'REAL DEFAULT 0');
  ensureColumn('bingo_squares', 'liquidity', 'REAL DEFAULT 100');
  ensureColumn('bingo_squares', 'current_price', 'REAL DEFAULT 0.5');
  ensureColumn('bingo_squares', 'volume', 'INTEGER DEFAULT 0');
  ensureColumn('trades', 'bingo_id', 'TEXT');
  ensureColumn('trades', 'market_id', 'TEXT');
  ensureColumn('trades', 'market_kind', "TEXT DEFAULT 'square'");
  ensureColumn('trades', 'side', "TEXT DEFAULT 'BUY'");
  ensureColumn('trades', 'cost_coins', 'INTEGER DEFAULT 0');

  // Remove legacy broken junk test markets (zero-volume placeholder boards)
  cleanupJunkTestBingos();

  // Backfill trades.market_id = square_id where missing
  db.run(
    `UPDATE trades SET market_id = square_id
     WHERE market_id IS NULL OR market_id = ''`
  );

  // Backfill bingo_id on trades when inferable from the square
  if (columnExists('trades', 'bingo_id')) {
    db.run(
      `UPDATE trades SET bingo_id = (
         SELECT bingo_squares.bingo_id FROM bingo_squares WHERE bingo_squares.id = trades.square_id
       )
       WHERE (bingo_id IS NULL OR bingo_id = '')
         AND EXISTS (SELECT 1 FROM bingo_squares WHERE bingo_squares.id = trades.square_id)`
    );
  }

  // Backfill derived markets for existing open bingos that lack them
  const openBingos = getAll(db.exec(`SELECT * FROM bingos WHERE status = 'open'`));
  openBingos.forEach((bingoRow) => {
    try {
      generateDerivedMarketsForBingo(bingoRow);
    } catch (err) {
      console.error(`Derived market backfill failed for bingo ${bingoRow.id}:`, err.message);
    }
  });

  // Seed flagship markets + rich price history + leaderboard (idempotent)
  seedFlagshipMarkets();
  seedLeaderboard();

  saveDb();
  return db;
}

// Save database to file
export function saveDb() {
  if (db) {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(dbPath, buffer);
  }
}

// Get database instance
export function getDb() {
  return db;
}

// Helper function to parse JSON fields from database
export function parseUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    avatar: JSON.parse(row.avatar || '{}'),
    ownedCosmetics: JSON.parse(row.owned_cosmetics || '[]'),
    rewards: JSON.parse(row.rewards || '[]'),
    stats: JSON.parse(row.stats || '{}'),
    leagues: JSON.parse(row.leagues || '[]'),
    isGuest: Boolean(row.is_guest),
    isVerified: Boolean(row.is_verified),
    createdAt: row.created_at,
  };
}

// Convert result to object
function rowToObject(columns, values) {
  if (!values) return null;
  const obj = {};
  columns.forEach((col, i) => {
    obj[col] = values[i];
  });
  return obj;
}

// Query helpers
export function getFirst(result) {
  if (result.length === 0 || result[0].values.length === 0) return null;
  return rowToObject(result[0].columns, result[0].values[0]);
}

export function getAll(result) {
  if (result.length === 0) return [];
  return result[0].values.map((row) => rowToObject(result[0].columns, row));
}

// ---------------------------------------------------------------------------
// Wallet + leaderboard helpers
// ---------------------------------------------------------------------------

export function ensureUserWallet(userId, defaultCoins = 1000) {
  if (!db || !userId) return null;
  const existing = getFirst(db.exec('SELECT * FROM wallets WHERE user_id = ?', [userId]));
  if (existing) return existing;

  db.run('INSERT INTO wallets (user_id, coins) VALUES (?, ?)', [userId, defaultCoins]);
  saveDb();
  return getFirst(db.exec('SELECT * FROM wallets WHERE user_id = ?', [userId]));
}

export function updateLeaderboardForUser(userId, deltaProfit = 0, isWin = false, isLoss = false) {
  if (!db || !userId) return null;

  const userRow = getFirst(db.exec('SELECT username FROM users WHERE id = ?', [userId]));
  const wallet = getFirst(db.exec('SELECT coins FROM wallets WHERE user_id = ?', [userId]));
  const username = userRow?.username || 'Anonymous';
  const now = new Date().toISOString();
  const profitDelta = Math.round(Number(deltaProfit) || 0);

  const entries = {};

  LEADERBOARD_TIMEFRAMES.forEach((timeframe) => {
    const existing = getFirst(
      db.exec('SELECT * FROM leaderboard WHERE user_id = ? AND timeframe = ?', [userId, timeframe])
    );

    const prev = existing || {
      id: `lb_${userId}_${timeframe}`,
      net_profit: 0,
      wins: 0,
      losses: 0,
      total_predictions: 0,
      current_streak: 0,
    };

    const netProfit = (Number(prev.net_profit) || 0) + profitDelta;
    const wins = (Number(prev.wins) || 0) + (isWin ? 1 : 0);
    const losses = (Number(prev.losses) || 0) + (isLoss ? 1 : 0);
    const totalPredictions =
      Math.max((Number(prev.total_predictions) || 0) + (isWin || isLoss ? 1 : 0), wins + losses);
    const currentStreak = isWin
      ? (Number(prev.current_streak) || 0) + 1
      : isLoss
        ? 0
        : Number(prev.current_streak) || 0;
    const winRate = totalPredictions > 0 ? (wins / totalPredictions) * 100 : 0;
    const score = computeLeaderboardScore({
      netProfit,
      wins,
      losses,
      currentStreak,
    });

    const id = existing?.id || `lb_${userId}_${timeframe}_${Date.now()}`;
    const rank = existing?.rank || 0;

    if (existing) {
      db.run(
        `UPDATE leaderboard SET
           username = ?,
           score = ?,
           net_profit = ?,
           wins = ?,
           losses = ?,
           total_predictions = ?,
           win_rate = ?,
           current_streak = ?,
           last_updated = ?
         WHERE id = ?`,
        [
          username,
          Math.round(score * 100) / 100,
          netProfit,
          wins,
          losses,
          totalPredictions,
          Math.round(winRate * 100) / 100,
          currentStreak,
          now,
          id,
        ]
      );
    } else {
      db.run(
        `INSERT INTO leaderboard
          (id, user_id, username, timeframe, score, rank, net_profit, wins, losses, total_predictions, win_rate, current_streak, last_updated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          userId,
          username,
          timeframe,
          Math.round(score * 100) / 100,
          rank,
          netProfit,
          wins,
          losses,
          totalPredictions,
          Math.round(winRate * 100) / 100,
          currentStreak,
          now,
        ]
      );
    }

    // Recompute stored ranks for this timeframe (ordered by score)
    const ranked = getAll(
      db.exec(
        'SELECT id FROM leaderboard WHERE timeframe = ? ORDER BY score DESC, win_rate DESC, net_profit DESC',
        [timeframe]
      )
    );
    ranked.forEach((row, index) => {
      db.run('UPDATE leaderboard SET rank = ? WHERE id = ?', [index + 1, row.id]);
    });

    entries[timeframe] = getFirst(
      db.exec('SELECT * FROM leaderboard WHERE user_id = ? AND timeframe = ?', [userId, timeframe])
    );
  });

  saveDb();
  return { userId, username, walletCoins: wallet?.coins ?? null, entries };
}
