const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_PORT = 3999;
const TMP_AUDIT = path.join(os.tmpdir(), 'zd_test_audit_' + Date.now() + '.json');

async function req(p, opts = {}) {
  const res = await fetch(`http://127.0.0.1:${TEST_PORT}${p}`, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text };
}

(async () => {
  const child = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(TEST_PORT), AUDIT_FILE: TMP_AUDIT },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await new Promise(r => setTimeout(r, 900));
  let passed = 0;
  try {
    const h = await req('/health');
    assert.strictEqual(h.status, 200);
    assert.strictEqual(h.json.status, 'ok');
    console.log('PASS 1: GET /health -> 200 ok'); passed++;

    const info = await req('/api/info');
    assert.strictEqual(info.status, 200);
    assert.ok(info.json.version && info.json.pod);
    console.log('PASS 2: GET /api/info -> version & pod returned'); passed++;

    const unauth = await req('/api/deploy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.strictEqual(unauth.status, 401);
    console.log('PASS 3: POST /api/deploy without JWT -> 401 Unauthorized'); passed++;

    const vLogin = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'viewer', password: 'viewer123' }) });
    assert.strictEqual(vLogin.status, 200);
    assert.strictEqual(vLogin.json.role, 'viewer');
    console.log('PASS 4: POST /api/login (viewer) -> JWT issued'); passed++;

    const vDeploy = await req('/api/deploy', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + vLogin.json.token }, body: '{}' });
    assert.strictEqual(vDeploy.status, 403);
    console.log('PASS 5: POST /api/deploy as viewer -> 403 RBAC Denied'); passed++;

    const aLogin = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
    assert.strictEqual(aLogin.status, 200);
    assert.strictEqual(aLogin.json.role, 'admin');
    console.log('PASS 6: POST /api/login (admin) -> JWT issued'); passed++;

    const aDeploy = await req('/api/deploy', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + aLogin.json.token }, body: JSON.stringify({ version: 'v1.2.4', strategy: 'canary' }) });
    assert.strictEqual(aDeploy.status, 200);
    assert.strictEqual(aDeploy.json.version, '1.2.4');
    console.log('PASS 7: POST /api/deploy as admin -> 200 & version updated'); passed++;

    const met = await req('/metrics');
    assert.strictEqual(met.status, 200);
    assert.ok(met.text.includes('app_info{'));
    console.log('PASS 8: GET /metrics -> Prometheus metrics valid'); passed++;

    console.log(`\nALL ${passed}/8 API & RBAC TESTS PASSED!`);
  } finally {
    child.kill();
    if (fs.existsSync(TMP_AUDIT)) fs.unlinkSync(TMP_AUDIT);
  }
})().catch(err => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
