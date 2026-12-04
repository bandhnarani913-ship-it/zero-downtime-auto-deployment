const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const client = require('prom-client');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;
const COLOR = process.env.DEPLOY_COLOR || 'blue';
const BROKEN = process.env.BROKEN || 'none';
const JWT_SECRET = process.env.JWT_SECRET || 'zd-local-dev-secret-2026';
const DEFAULT_VER = process.env.APP_VERSION || '1.2.3';
const DATA_DIR = path.join(os.tmpdir(), 'zd-data');
const AUDIT_FILE = process.env.AUDIT_FILE || path.join(DATA_DIR, 'audit.json');
const startedAt = Date.now();
let requestsServed = 0;
let cachedVersion = DEFAULT_VER;

const USERS = {
  admin: { password: 'admin123', role: 'admin' },
  viewer: { password: 'viewer123', role: 'viewer' }
};

// ---- Optional Cloud PostgreSQL (Neon / Supabase / Render Postgres via DATABASE_URL) ----
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
    })
  : null;

let dbReadyPromise = null;
function ensureDb() {
  if (!pool) return Promise.resolve(false);
  if (!dbReadyPromise) {
    dbReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS app_state (
          id INT PRIMARY KEY,
          active_version TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit_events (
          id SERIAL PRIMARY KEY,
          time TEXT NOT NULL,
          version TEXT NOT NULL,
          strategy TEXT NOT NULL,
          actor TEXT NOT NULL,
          outcome TEXT NOT NULL,
          ok BOOLEAN NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      const st = await pool.query('SELECT active_version FROM app_state WHERE id = 1');
      if (st.rows.length === 0) {
        await pool.query('INSERT INTO app_state (id, active_version) VALUES (1, $1)', [DEFAULT_VER]);
      } else {
        cachedVersion = st.rows[0].active_version;
      }
      const ev = await pool.query('SELECT COUNT(*)::int AS cnt FROM audit_events');
      if (ev.rows[0].cnt === 0) {
        await pool.query(
          'INSERT INTO audit_events (time, version, strategy, actor, outcome, ok) VALUES ($1, $2, $3, $4, $5, $6)',
          ['Initial', 'v' + DEFAULT_VER, 'Baseline', 'System', 'Live (3/3 Pods)', true]
        );
      }
      return true;
    })().catch(err => {
      console.error('Postgres init failed, falling back to local file:', err.message);
      dbReadyPromise = null;
      return false;
    });
  }
  return dbReadyPromise;
}

// ---- Local JSON fallback ----
function readLocalState() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(AUDIT_FILE)) {
    const initial = {
      activeVersion: DEFAULT_VER,
      history: [{ time: 'Initial', version: 'v' + DEFAULT_VER, strategy: 'Baseline', actor: 'System', outcome: 'Live (3/3 Pods)', ok: true }]
    };
    fs.writeFileSync(AUDIT_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(AUDIT_FILE, 'utf8'));
}
function writeLocalState(state) {
  fs.writeFileSync(AUDIT_FILE, JSON.stringify(state, null, 2));
}

async function getState() {
  if (await ensureDb()) {
    const st = await pool.query('SELECT active_version FROM app_state WHERE id = 1');
    const ev = await pool.query('SELECT time, version, strategy, actor, outcome, ok FROM audit_events ORDER BY id DESC LIMIT 50');
    cachedVersion = st.rows[0] ? st.rows[0].active_version : DEFAULT_VER;
    return { activeVersion: cachedVersion, history: ev.rows };
  }
  const local = readLocalState();
  cachedVersion = local.activeVersion;
  return local;
}

async function addAuditEntry(entry, newActiveVer) {
  if (await ensureDb()) {
    if (newActiveVer) {
      cachedVersion = newActiveVer;
      await pool.query('UPDATE app_state SET active_version = $1 WHERE id = 1', [newActiveVer]);
    }
    await pool.query(
      'INSERT INTO audit_events (time, version, strategy, actor, outcome, ok) VALUES ($1, $2, $3, $4, $5, $6)',
      [entry.time, entry.version, entry.strategy, entry.actor, entry.outcome, entry.ok]
    );
    return cachedVersion;
  }
  const st = readLocalState();
  if (newActiveVer) st.activeVersion = newActiveVer;
  st.history.unshift(entry);
  st.history = st.history.slice(0, 50);
  writeLocalState(st);
  cachedVersion = st.activeVersion;
  return cachedVersion;
}

async function resetAllAudit() {
  const initialRow = { time: 'Initial', version: 'v1.2.3', strategy: 'Baseline', actor: 'System', outcome: 'Live (3/3 Pods)', ok: true };
  if (await ensureDb()) {
    cachedVersion = '1.2.3';
    await pool.query('UPDATE app_state SET active_version = $1 WHERE id = 1', ['1.2.3']);
    await pool.query('TRUNCATE audit_events RESTART IDENTITY');
    await pool.query(
      'INSERT INTO audit_events (time, version, strategy, actor, outcome, ok) VALUES ($1, $2, $3, $4, $5, $6)',
      [initialRow.time, initialRow.version, initialRow.strategy, initialRow.actor, initialRow.outcome, initialRow.ok]
    );
    return { activeVersion: '1.2.3', history: [initialRow] };
  }
  const reset = { activeVersion: '1.2.3', history: [initialRow] };
  writeLocalState(reset);
  cachedVersion = '1.2.3';
  return reset;
}

// ---- Prometheus metrics (prom-client) ----
client.collectDefaultMetrics();
const reqs = new client.Counter({ name: 'http_requests_total', help: 'Total HTTP requests', labelNames: ['route', 'status', 'version'] });
const dur = new client.Histogram({ name: 'http_request_duration_seconds', help: 'Request duration', labelNames: ['route', 'version'], buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1] });
const infoGauge = new client.Gauge({ name: 'app_info', help: 'Running app version', labelNames: ['version', 'color'] });

function signToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 86400000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  if (sig !== expected) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  return data.exp > Date.now() ? data : null;
}

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const user = verifyToken(token);
  if (!user) return res.status(401).json({ error: 'Unauthorized: Valid JWT token required' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'RBAC Denied: Admin role required' });
  req.user = user;
  next();
}

app.use((req, res, next) => {
  const route = ['/health', '/api/info', '/metrics', '/api/audit'].includes(req.path) ? req.path : 'static';
  if (route === '/metrics') return next();
  const end = dur.startTimer({ route, version: cachedVersion });
  res.on('finish', () => { end(); reqs.inc({ route, status: res.statusCode, version: cachedVersion }); });
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = USERS[username];
  if (!u || u.password !== password) return res.status(401).json({ error: 'Invalid username or password' });
  res.json({ token: signToken({ username, role: u.role }), username, role: u.role });
});

app.get('/health', async (req, res) => {
  const st = await getState();
  return BROKEN === 'health'
    ? res.status(500).json({ status: 'unhealthy' })
    : res.json({ status: 'ok', pod: os.hostname(), version: st.activeVersion, db: pool ? 'postgresql' : 'local' });
});

app.get('/api/info', async (req, res) => {
  if (BROKEN === 'errors' && Math.random() < 0.5) return res.status(500).json({ error: 'simulated bug' });
  requestsServed++;
  const st = await getState();
  infoGauge.set({ version: st.activeVersion, color: COLOR }, 1);
  res.json({
    version: st.activeVersion,
    color: COLOR,
    pod: os.hostname(),
    status: 'healthy',
    storage: pool ? 'PostgreSQL Cloud DB' : 'Local File',
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    requestsServed
  });
});

app.get('/api/audit', async (req, res) => {
  const st = await getState();
  res.json(st.history);
});

app.post('/api/deploy', requireAdmin, async (req, res) => {
  const { time, version, strategy, outcome } = req.body || {};
  const cleanVer = String(version || 'v1.2.4').replace(/^v/, '');
  const active = await addAuditEntry({
    time: time || new Date().toLocaleTimeString(),
    version: 'v' + cleanVer,
    strategy: strategy || 'rolling',
    actor: `${req.user.username} (${req.user.role})`,
    outcome: outcome || 'Live (Zero-Downtime)',
    ok: true
  }, cleanVer);
  res.json({ ok: true, version: active, pod: os.hostname() });
});

app.post('/api/rollback', requireAdmin, async (req, res) => {
  const { time, version, strategy, outcome } = req.body || {};
  const active = await addAuditEntry({
    time: time || new Date().toLocaleTimeString(),
    version: version || 'v1.2.4',
    strategy: strategy || 'canary',
    actor: `${req.user.username} (${req.user.role})`,
    outcome: outcome || ('Rolled Back to v' + cachedVersion),
    ok: false
  }, null);
  res.json({ ok: true, version: active, pod: os.hostname() });
});

function k8sScaleDeployment(replicas) {
  return new Promise((resolve) => {
    const tokenPath = '/var/run/secrets/kubernetes.io/serviceaccount/token';
    const nsPath = '/var/run/secrets/kubernetes.io/serviceaccount/namespace';
    const caPath = '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt';
    if (!fs.existsSync(tokenPath)) return resolve({ ok: true, mode: 'local', replicas });
    try {
      const token = fs.readFileSync(tokenPath, 'utf8').trim();
      const ns = fs.existsSync(nsPath) ? fs.readFileSync(nsPath, 'utf8').trim() : 'default';
      const ca = fs.existsSync(caPath) ? fs.readFileSync(caPath) : undefined;
      const body = JSON.stringify({ spec: { replicas } });
      const req = https.request({
        hostname: 'kubernetes.default.svc',
        port: 443,
        path: `/apis/apps/v1/namespaces/${ns}/deployments/zd-app/scale`,
        method: 'PATCH',
        ca,
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/merge-patch+json',
          'Content-Length': Buffer.byteLength(body)
        }
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, mode: 'kubernetes', replicas, detail: data }));
      });
      req.on('error', err => resolve({ ok: false, mode: 'kubernetes', error: err.message }));
      req.write(body);
      req.end();
    } catch (err) {
      resolve({ ok: false, mode: 'kubernetes', error: err.message });
    }
  });
}

app.post('/api/scale', requireAdmin, async (req, res) => {
  const replicas = Math.max(1, Math.min(10, parseInt((req.body || {}).replicas, 10) || 3));
  const result = await k8sScaleDeployment(replicas);
  res.status(result.ok ? 200 : 500).json(result);
});

app.delete('/api/audit', requireAdmin, async (req, res) => {
  const reset = await resetAllAudit();
  res.json({ ok: true, version: reset.activeVersion, history: reset.history });
});

app.get('/metrics', async (req, res) => {
  const st = await getState();
  infoGauge.set({ version: st.activeVersion, color: COLOR }, 1);
  res.set('Content-Type', client.register.contentType);
  res.end(await client.register.metrics());
});

module.exports = app;

if (require.main === module) {
  const server = app.listen(PORT, '0.0.0.0', () =>
    console.log(`Zero-Downtime Server on :${PORT} storage=${pool ? 'postgres' : 'local'} broken=${BROKEN}`));
  process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  });
}
