// Mirrors the /lcd page onto the AIO pump LCD through the TRCC websocket.
// Headless Chromium runs the page; CDP screencast delivers JPEG frames;
// the newest frame is sent to the TRCC api at `fps`, with a keepalive resend.
import { chromium } from 'playwright-core';

const CHROMIUM_PATH = '/usr/bin/chromium';
const CHROMIUM_ARGS = [
  '--disable-gpu',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--force-color-profile=srgb',
  '--hide-scrollbars',
];
const VIEWPORT = 480;
const SEND_BUFFER_LIMIT = 512 * 1024;
const KEEPALIVE_MS = 500;
const RELAUNCH_DELAY_MS = 5000;
const RELOAD_EVERY_MS = 6 * 60 * 60 * 1000;
const WS_BACKOFF_MIN_MS = 1000;
const WS_BACKOFF_MAX_MS = 10000;
const FPS_WINDOW_MS = 5000;

const errMsg = (e) => (e && e.message ? e.message : String(e));

export function startLcdStream({ url, wsUrl, fps = 15, log = () => {} }) {
  const frameFps = Number(fps) > 0 ? Number(fps) : 15;
  const state = {
    running: true,
    connected: false,
    frames_sent: 0,
    fps_actual: 0,
    last_error: null,
  };

  let latest = null; // Buffer with the newest JPEG frame
  let latestSeq = 0; // bumps on every screencast frame
  let sentSeq = -1; // seq of the frame last sent
  let lastSendAt = 0;
  const sendTimes = []; // timestamps of recent sends, for fps_actual

  let browser = null;
  let generation = 0; // handlers from an older browser are ignored
  let relaunchTimer = null;
  let reloadTimer = null;

  let ws = null;
  let wsRetryTimer = null;
  let wsBackoff = WS_BACKOFF_MIN_MS;

  let sendTimer = null;

  const fail = (where, e) => {
    state.last_error = `${where}: ${errMsg(e)}`;
    log('warn', `lcd-stream ${state.last_error}`);
  };

  // ---- sender -------------------------------------------------------------

  function computeFps(now) {
    while (sendTimes.length && now - sendTimes[0] > FPS_WINDOW_MS) sendTimes.shift();
    state.fps_actual = Math.round((sendTimes.length / (FPS_WINDOW_MS / 1000)) * 10) / 10;
  }

  function tick() {
    if (!state.running) return;
    const now = Date.now();
    computeFps(now);
    // Watchdog: a socket that ended without onclose would block reconnects forever.
    if (ws && ws.readyState === WebSocket.CLOSED) dropSocket(ws);
    if (!ws && !wsRetryTimer) scheduleWsRetry();
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > SEND_BUFFER_LIMIT) return;
    if (!latest) return;
    const changed = latestSeq !== sentSeq;
    if (!changed && now - lastSendAt < KEEPALIVE_MS) return;
    try {
      ws.send(latest);
    } catch (e) {
      fail('send', e);
      return;
    }
    sentSeq = latestSeq;
    lastSendAt = now;
    state.frames_sent += 1;
    sendTimes.push(now);
  }

  // ---- websocket ----------------------------------------------------------

  function scheduleWsRetry() {
    if (!state.running || wsRetryTimer) return;
    const delay = wsBackoff;
    wsBackoff = Math.min(wsBackoff * 2, WS_BACKOFF_MAX_MS);
    wsRetryTimer = setTimeout(() => {
      wsRetryTimer = null;
      connectWs();
    }, delay);
  }

  function connectWs() {
    if (!state.running || ws) return;
    let sock;
    try {
      sock = new WebSocket(wsUrl);
    } catch (e) {
      fail('ws', e);
      scheduleWsRetry();
      return;
    }
    sock.binaryType = 'arraybuffer';
    ws = sock;
    sock.onopen = () => {
      wsBackoff = WS_BACKOFF_MIN_MS;
      state.connected = true;
      state.last_error = null;
      log('info', 'lcd-stream websocket connected');
    };
    sock.onerror = (ev) => {
      fail('ws', (ev && ev.message) || (ev && ev.type) || 'error');
      // A failed handshake does not always fire onclose; drop the socket and retry.
      if (sock.readyState !== WebSocket.OPEN) dropSocket(sock);
    };
    sock.onclose = () => {
      if (ws === sock && state.connected) log('warn', 'lcd-stream websocket closed');
      dropSocket(sock);
    };
  }

  function dropSocket(sock) {
    if (ws !== sock) return;
    ws = null;
    state.connected = false;
    try {
      sock.close();
    } catch {
      // already closed
    }
    scheduleWsRetry();
  }

  // ---- browser ------------------------------------------------------------

  async function closeBrowser() {
    generation += 1;
    if (reloadTimer) {
      clearInterval(reloadTimer);
      reloadTimer = null;
    }
    const b = browser;
    browser = null;
    if (b) await b.close().catch(() => {});
  }

  function scheduleRelaunch(reason) {
    if (!state.running || relaunchTimer) return;
    generation += 1; // ignore events from the browser that is going away
    state.last_error = `browser: ${reason}`;
    log('warn', `lcd-stream relaunching browser in ${RELAUNCH_DELAY_MS / 1000} s (${reason})`);
    relaunchTimer = setTimeout(async () => {
      relaunchTimer = null;
      await closeBrowser();
      launchBrowser();
    }, RELAUNCH_DELAY_MS);
  }

  async function startScreencast(session) {
    await session.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 85,
      maxWidth: VIEWPORT,
      maxHeight: VIEWPORT,
      // Chromium composites at 60 Hz; capture only every Nth frame (60/fps) so the
      // JPEG encode runs at the LCD rate instead of 60 times a second.
      everyNthFrame: Math.max(1, Math.round(60 / frameFps)),
    });
  }

  async function launchBrowser() {
    if (!state.running) return;
    const gen = generation;
    let b = null;
    try {
      b = await chromium.launch({
        executablePath: CHROMIUM_PATH,
        headless: true,
        args: CHROMIUM_ARGS,
      });
      if (!state.running || gen !== generation) {
        await b.close().catch(() => {});
        return;
      }
      browser = b;
      const page = await b.newPage({
        viewport: { width: VIEWPORT, height: VIEWPORT },
        deviceScaleFactor: 1,
      });
      b.on('disconnected', () => {
        if (gen === generation) scheduleRelaunch('browser disconnected');
      });
      page.on('crash', () => {
        if (gen === generation) scheduleRelaunch('page crashed');
      });
      await page.goto(url, { waitUntil: 'load' });

      const session = await page.context().newCDPSession(page);
      session.on('Page.screencastFrame', (evt) => {
        // Always ack, or Chromium stops sending frames.
        session.send('Page.screencastFrameAck', { sessionId: evt.sessionId }).catch(() => {});
        if (gen !== generation) return;
        latest = Buffer.from(evt.data, 'base64');
        latestSeq += 1;
      });
      await startScreencast(session);

      reloadTimer = setInterval(async () => {
        if (gen !== generation) return;
        try {
          await page.reload({ waitUntil: 'load' });
          await startScreencast(session);
          log('info', 'lcd-stream page reloaded (6 h)');
        } catch (e) {
          fail('reload', e);
          scheduleRelaunch('page reload failed');
        }
      }, RELOAD_EVERY_MS);

      state.last_error = null;
      log('info', 'lcd-stream browser ready');
    } catch (e) {
      fail('launch', e);
      if (b && browser !== b) await b.close().catch(() => {});
      await closeBrowser();
      scheduleRelaunch('launch failed');
    }
  }

  // ---- lifecycle ----------------------------------------------------------

  async function stop() {
    state.running = false;
    clearInterval(sendTimer);
    clearTimeout(wsRetryTimer);
    clearTimeout(relaunchTimer);
    wsRetryTimer = null;
    relaunchTimer = null;
    state.connected = false;
    if (ws) {
      const s = ws;
      ws = null;
      try {
        s.close();
      } catch {
        // already closed
      }
    }
    await closeBrowser();
    log('info', 'lcd-stream stopped');
  }

  function status() {
    computeFps(Date.now());
    return { ...state };
  }

  sendTimer = setInterval(tick, 1000 / frameFps);
  connectWs();
  launchBrowser();

  return { stop, status };
}
