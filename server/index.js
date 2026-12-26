import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

import { initDb } from './db.js';
import { initSocket, getPublicRooms } from './socket.js';
import usersRouter from './routes/users.js';
import walletsRouter from './routes/wallets.js';

import bingosRouter from './routes/bingos.js';
import tradesRouter from './routes/trades.js';
import leaderboardRouter from './routes/leaderboard.js';
import marketsRouter from './routes/markets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

const HOST = process.env.HOST || '0.0.0.0';

const LOCAL_OR_PRIVATE_ORIGIN_RE =
    /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/;

// Middleware
app.use(cors({
    origin(origin, callback) {
        if (!origin || LOCAL_OR_PRIVATE_ORIGIN_RE.test(origin)) {
            return callback(null, true);
        }
        return callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    credentials: true,
}));
app.use(express.json());

// Request logging
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
    next();
});

// API Routes
app.use('/api/users', usersRouter);
app.use('/api/wallets', walletsRouter);
app.use('/api/bingos', bingosRouter);
app.use('/api/trades', tradesRouter);
app.use('/api/leaderboard', leaderboardRouter);
app.use('/api/markets', marketsRouter);

// Public live rooms listing
app.get('/api/rooms', (req, res) => {
    try {
        res.json({ rooms: getPublicRooms() });
    } catch (err) {
        console.error('Error listing rooms:', err);
        res.status(500).json({ error: 'Failed to list rooms' });
    }
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Error handling
app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({ error: 'Internal server error' });
});

// Serve static files in production
const distPath = path.join(__dirname, '../dist');
app.use(express.static(distPath));

// Handle SPA routing - return index.html for all non-API routes
app.get('*', (req, res) => {
    if (req.path.startsWith('/api')) {
        return res.status(404).json({ error: 'API endpoint not found' });
    }
    res.sendFile(path.join(distPath, 'index.html'));
});


// Start server after DB init
async function start() {
    try {
        await initDb();
        console.log('📦 Database initialized');

        // Create HTTP server
        const { createServer } = await import('http');
        const httpServer = createServer(app);

        // Initialize Socket.IO
        const io = initSocket(httpServer);
        app.set('io', io);
        console.log('🔌 Socket.IO initialized');

        httpServer.listen(PORT, HOST, () => {
            console.log(`🎲 Bingo API Server running on http://${HOST}:${PORT}`);
            console.log(`   Database: ${path.join(__dirname, 'bingo.db')}`);
        });
    } catch (error) {
        console.error('Failed to start server:', error);
        process.exit(1);
    }
}

start();
