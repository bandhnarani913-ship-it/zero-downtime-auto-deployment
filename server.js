const express = require('express');
const os = require('os');
const path = require('path');
const client = require('prom-client');

const app = express();
const PORT = process.env.PORT || 3000;
const VERSION = process.env.APP_VERSION || '1.0.0';
const COLOR = process.env.DEPLOY_COLOR || 'blue';
const BROKEN = process.env.BROKEN || 'none'; // none | health | errors  (used to demo rollback)
const startedAt = Date.now();
let requestsServed = 0;

// ---- Prometheus metrics ----
client.collectDefaultMetrics();
const reqs = new client.Counter({ name: 'http_requests_total', help: 'Total HTTP requests', labelNames: ['route', 'status', 'version'] });
const dur = new client.Histogram({ name: 'http_request_duration_seconds', help: 'Request duration', labelNames: ['route', 'version'], buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1] });
new client.Gauge({ name: 'app_info', help: 'Running app version', labelNames: ['version', 'color'] }).set({ version: VERSION, color: COLOR }, 1);

app.use((req, res, next) => {
  const route = ['/health', '/api/info', '/metrics'].includes(req.path) ? req.path : 'static';
  if (route === '/metrics') return next();
  const end = dur.startTimer({ route, version: VERSION });
  res.on('finish', () => { end(); reqs.inc({ route, status: res.statusCode, version: VERSION }); });
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) =>
  BROKEN === 'health' ? res.status(500).json({ status: 'unhealthy' }) : res.json({ status: 'ok' }));

app.get('/api/info', (req, res) => {
  if (BROKEN === 'errors' && Math.random() < 0.5) return res.status(500).json({ error: 'simulated bug' });
  requestsServed++;
  res.json({ version: VERSION, color: COLOR, pod: os.hostname(), uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000), requestsServed });
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', client.register.contentType);
  res.end(await client.register.metrics());
});

module.exports = app;

if (require.main === module) {
  const server = app.listen(PORT, '0.0.0.0', () =>
    console.log(`Server on :${PORT} version=${VERSION} color=${COLOR} broken=${BROKEN}`));
  // Graceful shutdown: finish running requests before the pod stops
  process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  });
}
