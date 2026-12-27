// API Client for the PolyBingo backend

function resolveApiOrigin() {
    if (import.meta.env.VITE_API_ORIGIN) {
        return String(import.meta.env.VITE_API_ORIGIN).replace(/\/+$/, '');
    }
    if (typeof window !== 'undefined' && window.location?.hostname) {
        const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
        return `${protocol}//${window.location.hostname}:3001`;
    }
    return 'http://localhost:3001';
}

export const API_ORIGIN = resolveApiOrigin();
const API_BASE = API_ORIGIN + '/api';

const TOKEN_KEY = 'bingo_token';

// ---------------------------------------------------------------------------
// Auth token storage
// ---------------------------------------------------------------------------

export function getToken() {
    try {
        return localStorage.getItem(TOKEN_KEY);
    } catch {
        return null;
    }
}

export function setToken(token) {
    try {
        if (token) {
            localStorage.setItem(TOKEN_KEY, token);
        } else {
            localStorage.removeItem(TOKEN_KEY);
        }
    } catch {
        // Storage unavailable (private mode) — ignore
    }
}

// ---------------------------------------------------------------------------
// Query + fetch helpers
// ---------------------------------------------------------------------------

function buildQuery(params = {}) {
    const search = new URLSearchParams();
    Object.entries(params || {}).forEach(([key, value]) => {
        if (value === undefined || value === null || value === '') return;
        if (Array.isArray(value)) {
            if (value.length > 0) search.set(key, value.join(','));
        } else if (typeof value === 'boolean') {
            search.set(key, value ? '1' : '0');
        } else {
            search.set(key, String(value));
        }
    });
    const qs = search.toString();
    return qs ? `?${qs}` : '';
}

async function fetchAPI(endpoint, options = {}) {
    const token = getToken();
    const { headers: headerOverrides, ...rest } = options;

    const config = {
        ...rest,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(headerOverrides || {}),
        },
    };

    let response;
    try {
        response = await fetch(`${API_BASE}${endpoint}`, config);
    } catch {
        const offline = new Error('OFFLINE');
        offline.status = 0;
        throw offline;
    }

    const contentType = response.headers.get('content-type');
    const isJson = contentType && contentType.includes('application/json');
    let payload = null;

    if (isJson) {
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }
    }

    if (!response.ok) {
        const message =
            (payload && (payload.error || payload.message)) ||
            `API Error: ${response.status} ${response.statusText}`;
        const error = new Error(message);
        error.status = response.status;
        error.data = payload;
        throw error;
    }

    if (payload !== null) return payload;

    const text = await response.text();
    if (!text) return {};
    try {
        return JSON.parse(text);
    } catch {
        throw new Error('Invalid JSON response');
    }
}

function withCoins(user, coins) {
    if (!user) return null;
    if (coins === undefined || coins === null) return user;
    return { ...user, coins: Number(coins) };
}

// Convenience body builder: POST/PUT/PATCH/DELETE with JSON body
function requestJson(endpoint, method, body) {
    return fetchAPI(endpoint, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export const usersAPI = {
    async signup(username, email, password) {
        const data = await fetchAPI('/users/signup', {
            method: 'POST',
            body: JSON.stringify({ username, email, password }),
        });
        setToken(data.token);
        return withCoins(data.user, data.coins);
    },

    async login(email, password) {
        const data = await fetchAPI('/users/login', {
            method: 'POST',
            body: JSON.stringify({ email, password }),
        });
        setToken(data.token);
        return withCoins(data.user, data.coins);
    },

    async guest() {
        const data = await fetchAPI('/users/guest', { method: 'POST' });
        setToken(data.token);
        return withCoins(data.user, data.coins);
    },

    async logout() {
        try {
            await fetchAPI('/users/logout', { method: 'POST' });
        } catch {
            // Ignore server errors on logout — token is cleared locally regardless
        }
        setToken(null);
    },

    async getSession() {
        const data = await fetchAPI('/users/session');
        return withCoins(data.user, data.coins);
    },

    async getById(userId) {
        const data = await fetchAPI(`/users/${encodeURIComponent(userId)}`);
        return withCoins(data.user, data.coins);
    },

    async update(userId, updates) {
        const data = await requestJson(`/users/${encodeURIComponent(userId)}`, 'PUT', updates);
        return withCoins(data.user, data.coins);
    },

    async search(query) {
        const data = await fetchAPI(`/users/search${buildQuery({ q: query })}`);
        return data.users || [];
    },
};

// ---------------------------------------------------------------------------
// Wallets
// ---------------------------------------------------------------------------

export const walletsAPI = {
    async get(userId) {
        const data = await fetchAPI(`/wallets/${encodeURIComponent(userId)}`);
        return {
            coins: Number(data.coins) || 0,
            transactions: Array.isArray(data.transactions) ? data.transactions : [],
        };
    },

    async earn(userId, amount, description) {
        return requestJson(`/wallets/${encodeURIComponent(userId)}/earn`, 'POST', {
            amount,
            reason: description,
        });
    },

    async spend(userId, amount, description) {
        return requestJson(`/wallets/${encodeURIComponent(userId)}/spend`, 'POST', {
            amount,
            reason: description,
        });
    },

    async topup(userId) {
        return requestJson(`/wallets/${encodeURIComponent(userId)}/topup`, 'POST');
    },
};

// ---------------------------------------------------------------------------
// Bingos / markets
// ---------------------------------------------------------------------------

export const bingosAPI = {
    async getAll(params = {}) {
        const data = await fetchAPI(`/bingos${buildQuery(params)}`);
        return Array.isArray(data) ? data : (data.bingos || []);
    },

    async getById(id) {
        return fetchAPI(`/bingos/${encodeURIComponent(id)}`);
    },

    async create(data) {
        return requestJson('/bingos', 'POST', data);
    },

    async resolveSquare(bingoId, squareId, data) {
        const body =
            data && typeof data === 'object' && !Array.isArray(data)
                ? data
                : { outcome: data };
        return requestJson(
            `/bingos/${encodeURIComponent(bingoId)}/squares/${encodeURIComponent(squareId)}/resolve`,
            'POST',
            body
        );
    },

    async resolve(bingoId, data) {
        const body =
            data && typeof data === 'object' && !Array.isArray(data) && data.outcomeResults !== undefined
                ? data
                : { outcomeResults: data };
        return requestJson(`/bingos/${encodeURIComponent(bingoId)}/resolve`, 'POST', body);
    },
};

// ---------------------------------------------------------------------------
// LMSR Markets
// ---------------------------------------------------------------------------

export const marketsAPI = {
    async getByBingo(bingoId) {
        return fetchAPI(`/markets/${encodeURIComponent(bingoId)}`);
    },

    async getPrice(marketId, params = {}) {
        // Backwards-compatible positional form: getPrice(id, direction, shares)
        let query = params;
        if (typeof params === 'string') {
            query = { direction: params, shares: arguments[2] };
        }
        return fetchAPI(`/markets/${encodeURIComponent(marketId)}/price${buildQuery(query)}`);
    },

    async trade(marketId, data) {
        // Backwards-compatible positional form: trade(id, userId, direction, shares)
        const body =
            data && typeof data === 'object' && !Array.isArray(data)
                ? data
                : {
                    userId: arguments[1],
                    direction: arguments[2],
                    shares: arguments[3],
                };
        return requestJson(`/markets/${encodeURIComponent(marketId)}/trade`, 'POST', body);
    },

    // Legacy aliases
    async getMarkets(bingoId) {
        return this.getByBingo(bingoId);
    },
};

// ---------------------------------------------------------------------------
// Trades / positions
// ---------------------------------------------------------------------------

export const tradesAPI = {
    async getByUser(userId) {
        const data = await fetchAPI(`/trades/user/${encodeURIComponent(userId)}`);
        return Array.isArray(data) ? data : (data.trades || []);
    },

    async getPositions(userId) {
        const data = await fetchAPI(`/trades/positions/${encodeURIComponent(userId)}`);
        return {
            positions: Array.isArray(data.positions) ? data.positions : [],
            summary: data.summary || {},
        };
    },

    async create(data) {
        return requestJson('/trades', 'POST', data);
    },
};

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

export const leaderboardAPI = {
    async get(timeframe = 'all_time') {
        const data = await fetchAPI(`/leaderboard${buildQuery({ timeframe })}`);
        return {
            timeframe: data.timeframe || timeframe,
            entries: Array.isArray(data.entries) ? data.entries : [],
        };
    },

    async getUserRank(userId, timeframe = 'all_time') {
        const data = await fetchAPI(
            `/leaderboard/user/${encodeURIComponent(userId)}${buildQuery({ timeframe })}`
        );
        return {
            rank: data.rank ?? null,
            entry: data.entry || null,
        };
    },

    async update(data = {}) {
        return requestJson('/leaderboard/refresh', 'POST', data);
    },
};

// ---------------------------------------------------------------------------
// Live rooms
// ---------------------------------------------------------------------------

export const roomsAPI = {
    async getAll() {
        const data = await fetchAPI('/rooms');
        return Array.isArray(data) ? data : (data.rooms || []);
    },
};

// ---------------------------------------------------------------------------
// Health + legacy aliases (kept so older screens keep working while they migrate)
// ---------------------------------------------------------------------------

export async function checkAPIHealth() {
    try {
        await fetchAPI('/health');
        return true;
    } catch {
        return false;
    }
}

export const userAPI = {
    signup: (...args) => usersAPI.signup(...args),
    login: (...args) => usersAPI.login(...args),
    loginAsGuest: () => usersAPI.guest(),
    getSession: () => usersAPI.getSession(),
    updateUser: (userId, updates) => usersAPI.update(userId, updates),
    logout: () => usersAPI.logout(),
    getUser: (userId) => usersAPI.getById(userId),
    searchUsers: (query) => usersAPI.search(query),
};

export const walletAPI = {
    getWallet: (userId) => walletsAPI.get(userId),
    earnCoins: (userId, amount, reason) => walletsAPI.earn(userId, amount, reason),
    spendCoins: (userId, amount, reason) => walletsAPI.spend(userId, amount, reason),
    topupCoins: (userId) => walletsAPI.topup(userId),
};

export const bingoAPI = {
    getBingos: (params) => bingosAPI.getAll(params),
    getBingo: (id) => bingosAPI.getById(id),
    createBingo: (data) => bingosAPI.create(data),
};

export const tradeAPI = {
    getTrades: (userId) => tradesAPI.getByUser(userId),
    placeTrade: (userId, squareId, direction, amount) =>
        tradesAPI.create({ userId, squareId, direction, amount }),
};
