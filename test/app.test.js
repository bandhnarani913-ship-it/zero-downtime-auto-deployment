const test = require('node:test');
const assert = require('node:assert');
const app = require('../server');

test('health, info and metrics endpoints work', async () => {
  const s = app.listen(0);
  const base = `http://localhost:${s.address().port}`;
  assert.equal((await fetch(base + '/health')).status, 200);
  const info = await (await fetch(base + '/api/info')).json();
  assert.ok(info.version && info.pod);
  const m = await fetch(base + '/metrics');
  assert.equal(m.status, 200);
  assert.match(await m.text(), /http_requests_total/);
  s.closeAllConnections();
  s.close();
});
