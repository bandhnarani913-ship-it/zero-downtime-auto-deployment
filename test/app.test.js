const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.AUDIT_FILE = path.join(os.tmpdir(), 'zd_merged_test_' + Date.now() + '.json');
const app = require('../server');

test('health, info, metrics and JWT RBAC endpoints work', async () => {
  const s = app.listen(0);
  const base = `http://127.0.0.1:${s.address().port}`;
  try {
    assert.equal((await fetch(base + '/health')).status, 200);
    const info = await (await fetch(base + '/api/info')).json();
    assert.ok(info.version && info.pod);

    const m = await fetch(base + '/metrics');
    assert.equal(m.status, 200);
    assert.match(await m.text(), /http_requests_total/);

    // RBAC checks
    assert.equal((await fetch(base + '/api/deploy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);

    const vRes = await (await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'viewer', password: 'viewer123' })
    })).json();
    assert.equal(vRes.role, 'viewer');
    assert.equal((await fetch(base + '/api/deploy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + vRes.token }, body: '{}'
    })).status, 403);

    const aRes = await (await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' })
    })).json();
    assert.equal(aRes.role, 'admin');
    const dep = await fetch(base + '/api/deploy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + aRes.token },
      body: JSON.stringify({ version: 'v1.2.4', strategy: 'canary' })
    });
    assert.equal(dep.status, 200);
  } finally {
    s.closeAllConnections();
    s.close();
    if (fs.existsSync(process.env.AUDIT_FILE)) fs.unlinkSync(process.env.AUDIT_FILE);
  }
});
