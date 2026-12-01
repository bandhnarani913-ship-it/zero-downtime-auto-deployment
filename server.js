const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'zd-local-dev-secret-2026';
const DATA_DIR = path.join(__dirname, 'data');
const AUDIT_FILE = process.env.AUDIT_FILE || path.join(DATA_DIR, 'audit.json');

const USERS = {
  admin: { password: 'admin123', role: 'admin' },
  viewer: { password: 'viewer123', role: 'viewer' }
};

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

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

function readState() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(AUDIT_FILE)) {
    const initial = {
      activeVersion: '1.2.3',
      history: [{ time: 'Initial', version: 'v1.2.3', strategy: 'Baseline', actor: 'System', outcome: 'Live (3/3 Pods)', ok: true }]
    };
    fs.writeFileSync(AUDIT_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(AUDIT_FILE, 'utf8'));
}

function writeState(state) {
  fs.writeFileSync(AUDIT_FILE, JSON.stringify(state, null, 2));
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = USERS[username];
  if (!u || u.password !== password) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  const token = signToken({ username, role: u.role });
  res.json({ token, username, role: u.role });
});

app.get('/health', (req, res) => {
  const st = readState();
  res.json({ status: 'ok', pod: os.hostname(), version: st.activeVersion });
});

app.get('/api/info', (req, res) => {
  const st = readState();
  res.json({ version: st.activeVersion, pod: os.hostname(), status: 'healthy' });
});

app.get('/api/audit', (req, res) => {
  res.json(readState().history);
});

app.delete('/api/audit', requireAdmin, (req, res) => {
  const reset = {
    activeVersion: '1.2.3',
    history: [{ time: 'Initial', version: 'v1.2.3', strategy: 'Baseline', actor: 'System', outcome: 'Live (3/3 Pods)', ok: true }]
  };
  writeState(reset);
  res.json({ ok: true, version: reset.activeVersion, history: reset.history });
});

app.post('/api/deploy', requireAdmin, (req, res) => {
  const st = readState();
  const { time, version, strategy, outcome } = req.body || {};
  const cleanVer = String(version || 'v1.2.4').replace(/^v/, '');
  st.activeVersion = cleanVer;
  st.history.unshift({
    time: time || new Date().toLocaleTimeString(),
    version: 'v' + cleanVer,
    strategy: strategy || 'rolling',
    actor: `${req.user.username} (${req.user.role})`,
    outcome: outcome || 'Live (Zero-Downtime)',
    ok: true
  });
  st.history = st.history.slice(0, 50);
  writeState(st);
  res.json({ ok: true, version: st.activeVersion, pod: os.hostname() });
});

app.post('/api/rollback', requireAdmin, (req, res) => {
  const st = readState();
  const { time, version, strategy, outcome } = req.body || {};
  st.history.unshift({
    time: time || new Date().toLocaleTimeString(),
    version: version || 'v1.2.4',
    strategy: strategy || 'canary',
    actor: `${req.user.username} (${req.user.role})`,
    outcome: outcome || ('Rolled Back to v' + st.activeVersion),
    ok: false
  });
  st.history = st.history.slice(0, 50);
  writeState(st);
  res.json({ ok: true, version: st.activeVersion, pod: os.hostname() });
});

app.get('/metrics', (req, res) => {
  const st = readState();
  res.type('text/plain').send(
    `app_info{version="${st.activeVersion}",pod="${os.hostname()}"} 1\n` +
    `app_deployments_total ${st.history.length}\n`
  );
});

app.listen(PORT, () => {
  console.log(`Zero-Downtime Backend (Step 2 - JWT RBAC) running at http://localhost:${PORT}`);
});
