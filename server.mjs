// LCD panel server: polls the TRCC api for system stats, serves the web UI,
// streams snapshots over SSE and runs the pump LCD streamer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLcdStream } from './lcd-stream.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const FONT_ROUTES = {
  '/fonts/orbitron/': path.join(__dirname, 'node_modules', '@fontsource', 'orbitron', 'files'),
  '/fonts/rajdhani/': path.join(__dirname, 'node_modules', '@fontsource', 'rajdhani', 'files'),
};

const PORT = Number(process.env.PORT || 4130);
const BIND = process.env.BIND || '0.0.0.0';
const TRCC_API = (process.env.TRCC_API || 'http://127.0.0.1:8096').replace(/\/+$/, '');
const LCD_ENABLED = (process.env.LCD_ENABLED ?? '1') === '1';
const LCD_DEVICE_KEY = process.env.LCD_DEVICE_KEY || '87ad:70db';
const LCD_FPS = Number(process.env.LCD_FPS || 15);

const POLL_MS = 1000;
const POLL_TIMEOUT_MS = 900;
const HISTORY_LEN = 120;
const SSE_PING_MS = 15000;
const HISTORY_KEYS = ['cpu_temp', 'cpu_usage', 'gpu0_usage', 'gpu1_usage', 'gpu0_temp', 'gpu1_temp', 'gpu0_vram', 'gpu1_vram', 'ram_percent'];

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const log = (level, msg) => {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${msg}`;
  if (level === 'warn' || level === 'error') console.error(line);
  else console.log(line);
};

// ---- metrics -------------------------------------------------------------

const EMPTY_SNAPSHOT = () => ({
  ts: 0,
  ok: false,
  cpu: { temp: null, usage: null, freq_mhz: null },
  gpus: [0, 1].map((i) => ({
    name: `GPU ${i + 1}`,
    temp: null,
    usage: null,
    power_w: null,
    clock_mhz: null,
    vram_used_gb: null,
    vram_total_gb: null,
  })),
  ram: { percent: null, used_gb: null, total_gb: null, temp: null },
});

let snapshot = EMPTY_SNAPSHOT();
const history = Object.fromEntries(HISTORY_KEYS.map((k) => [k, []]));
let trccOk = false;
let trccLoggedDown = false;

function toNum(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const r1 = (n) => (n === null ? null : Math.round(n * 10) / 10);
const mbToGb = (v) => {
  const n = toNum(v);
  return n === null ? null : r1(n / 1024);
};

function mapSnapshot(flat) {
  const g = (k) => toNum(flat[k]);
  const gpu = (i) => ({
    name: `GPU ${i + 1}`,
    temp: r1(g(`gpu:${i}:temp`)),
    usage: r1(g(`gpu:${i}:usage`)),
    power_w: r1(g(`gpu:${i}:power`)),
    clock_mhz: r1(g(`gpu:${i}:clock`)),
    vram_used_gb: mbToGb(flat[`gpu:${i}:vram_used`]),
    vram_total_gb: mbToGb(flat[`gpu:${i}:vram_total`]),
  });
  return {
    ts: Date.now(),
    ok: true,
    cpu: {
      temp: r1(g('cpu:temp')),
      usage: r1(g('cpu:usage')),
      freq_mhz: r1(g('cpu:freq')),
    },
    gpus: [gpu(0), gpu(1)],
    ram: {
      percent: r1(g('memory:percent')),
      used_gb: mbToGb(flat['memory:used']),
      total_gb: mbToGb(flat['memory:total']),
      temp: r1(g('memory:temp')),
    },
  };
}

function vramPercent(g) {
  if (g.vram_used_gb == null || !g.vram_total_gb) return null;
  return Math.round((g.vram_used_gb / g.vram_total_gb) * 1000) / 10;
}

function pushHistory(snap) {
  const values = snap
    ? {
        cpu_temp: snap.cpu.temp,
        cpu_usage: snap.cpu.usage,
        gpu0_usage: snap.gpus[0].usage,
        gpu1_usage: snap.gpus[1].usage,
        gpu0_temp: snap.gpus[0].temp,
        gpu1_temp: snap.gpus[1].temp,
        gpu0_vram: vramPercent(snap.gpus[0]),
        gpu1_vram: vramPercent(snap.gpus[1]),
        ram_percent: snap.ram.percent,
      }
    : {};
  for (const k of HISTORY_KEYS) {
    const arr = history[k];
    arr.push(values[k] ?? null);
    if (arr.length > HISTORY_LEN) arr.shift();
  }
}

const sseClients = new Set();

function broadcast() {
  const line = `data: ${JSON.stringify(snapshot)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(line);
    } catch {
      sseClients.delete(res);
    }
  }
}

async function pollOnce() {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), POLL_TIMEOUT_MS);
  try {
    const res = await fetch(`${TRCC_API}/system/metrics`, {
      signal: ac.signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const flat = await res.json();
    if (!flat || typeof flat !== 'object' || Array.isArray(flat)) throw new Error('unexpected payload');
    snapshot = mapSnapshot(flat);
    pushHistory(snapshot);
    trccOk = true;
    if (trccLoggedDown) log('info', 'TRCC metrics reachable again');
    trccLoggedDown = false;
  } catch (e) {
    // Keep the last values, mark them stale, and record a null sample.
    snapshot = { ...snapshot, ok: false };
    pushHistory(null);
    trccOk = false;
    if (!trccLoggedDown) log('warn', `TRCC metrics poll failed: ${e.name === 'AbortError' ? 'timeout' : e.message}`);
    trccLoggedDown = true;
  } finally {
    clearTimeout(timer);
    broadcast();
  }
}

let polling = false;
const pollTimer = setInterval(async () => {
  if (polling) return;
  polling = true;
  try {
    await pollOnce();
  } finally {
    polling = false;
  }
}, POLL_MS);

const pingTimer = setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': ping\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, SSE_PING_MS);

// ---- static files --------------------------------------------------------

const realOr = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};
const PUBLIC_REAL = realOr(PUBLIC_DIR);
const FONT_REAL = Object.fromEntries(Object.entries(FONT_ROUTES).map(([prefix, dir]) => [prefix, realOr(dir)]));

// Resolve `rel` under `base`; return null if it escapes `base`.
function resolveInside(base, rel) {
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const full = path.resolve(base, decoded.replace(/^[/\\]+/, ''));
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

async function serveFile(req, res, filePath, base, cache) {
  let real;
  try {
    real = await fs.promises.realpath(filePath);
  } catch {
    return sendText(res, 404, 'not found');
  }
  if (real !== base && !real.startsWith(base + path.sep)) return sendText(res, 404, 'not found');
  let st;
  try {
    st = await fs.promises.stat(real);
  } catch {
    return sendText(res, 404, 'not found');
  }
  if (!st.isFile()) return sendText(res, 404, 'not found');
  const type = CONTENT_TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': st.size,
    'Cache-Control': cache,
  });
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(real);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

// ---- responses -----------------------------------------------------------

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

// ---- routes --------------------------------------------------------------

let lcd = null;
const lcdStatus = () =>
  lcd
    ? lcd.status()
    : { running: false, connected: false, frames_sent: 0, fps_actual: 0, last_error: null };

async function route(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return sendText(res, 405, 'method not allowed');
  }
  const { pathname } = new URL(req.url, 'http://localhost');

  if (pathname === '/' || pathname === '/index.html') {
    return serveFile(req, res, path.join(PUBLIC_DIR, 'index.html'), PUBLIC_REAL, 'no-cache');
  }
  if (pathname === '/lcd') {
    return serveFile(req, res, path.join(PUBLIC_DIR, 'lcd.html'), PUBLIC_REAL, 'no-cache');
  }
  if (pathname.startsWith('/static/')) {
    const full = resolveInside(PUBLIC_DIR, pathname.slice('/static/'.length));
    if (!full) return sendText(res, 404, 'not found');
    return serveFile(req, res, full, PUBLIC_REAL, 'public, max-age=3600');
  }
  for (const [prefix, dir] of Object.entries(FONT_ROUTES)) {
    if (!pathname.startsWith(prefix)) continue;
    const full = resolveInside(dir, pathname.slice(prefix.length));
    if (!full) return sendText(res, 404, 'not found');
    return serveFile(req, res, full, FONT_REAL[prefix], 'public, max-age=86400');
  }

  if (pathname === '/api/metrics') {
    return sendJson(res, 200, snapshot);
  }
  if (pathname === '/api/history') {
    return sendJson(res, 200, history);
  }
  if (pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
    sseClients.add(res);
    res.on('close', () => sseClients.delete(res));
    return;
  }
  if (pathname === '/healthz') {
    return sendJson(res, 200, { ok: true, trcc: trccOk, lcd: lcdStatus() });
  }
  return sendText(res, 404, 'not found');
}

// ---- server --------------------------------------------------------------

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    log('error', `request failed: ${e.message}`);
    if (!res.headersSent) sendText(res, 500, 'internal error');
    else res.end();
  });
});

server.listen(PORT, BIND, () => {
  log('info', `lcd-panel listening on ${BIND}:${PORT}`);
  if (LCD_ENABLED) {
    const wsBase = TRCC_API.replace(/^http/, 'ws');
    lcd = startLcdStream({
      url: `http://127.0.0.1:${PORT}/lcd`,
      wsUrl: `${wsBase}/devices/${LCD_DEVICE_KEY}/display/frames`,
      fps: LCD_FPS,
      log,
    });
    log('info', `lcd streamer started (${LCD_FPS} fps, device ${LCD_DEVICE_KEY})`);
  } else {
    log('info', 'lcd streamer disabled (LCD_ENABLED != 1)');
  }
});

pollOnce();

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', `${signal} received, shutting down`);
  clearInterval(pollTimer);
  clearInterval(pingTimer);
  for (const res of sseClients) res.end();
  sseClients.clear();
  if (lcd) await lcd.stop().catch((e) => log('error', `lcd stop failed: ${e.message}`));
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
