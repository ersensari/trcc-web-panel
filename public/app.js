/* ForgeLoop system panel: shared logic for lcd.html and index.html.
 * Strict ES5 only (old iOS Safari and old Android WebView): var and function only,
 * XMLHttpRequest instead of fetch, no Promises, arrows, classes, template literals. */
(function () {
  'use strict';

  var EM = '—';
  var DEG = '°';
  var SEP = '  ·  ';
  var POLL_MS = 2000;
  var SSE_RETRY_MS = 30000;
  var HISTORY_LEN = 120;

  var LEVEL_STOPS = {
    ok: ['#00e5ff', '#ff2bd6'],
    warn: ['#ffe08a', '#ffb020'],
    hot: ['#ff8fa3', '#ff3b5c']
  };

  var NAMES = (
    'statusDot clock fsBtn ' +
    'cpuGauge cpuVal cpuUsage cpuFreq cpuTemp cpuDetail cpuSpark ' +
    'gpu1Title gpu1Gauge gpu1Val gpu1Usage gpu1Power gpu1Clock gpu1Vram gpu1Temp gpu1TempL gpu1Spark gpu1Value gpu1Fill ' +
    'gpu2Title gpu2Gauge gpu2Val gpu2Usage gpu2Power gpu2Clock gpu2Vram gpu2Temp gpu2TempL gpu2Spark gpu2Value gpu2Fill ' +
    'ramGauge ramVal ramUsed ramTemp ramSpark ramValue ramFill ramTempL'
  ).split(' ');

  var page = document.body ? document.body.getAttribute('data-page') : '';
  var D = {};
  var sparks = {};
  var es = null;
  var retryTimer = null;
  var pollTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  /* ---------- value helpers ---------- */

  function toNum(v) {
    if (v === null || v === undefined || v === '') {
      return null;
    }
    var n = Number(v);
    return isNaN(n) ? null : n;
  }

  function clamp(x, lo, hi) {
    return x < lo ? lo : (x > hi ? hi : x);
  }

  // fmt(n, digits): null -> em dash
  function fmt(v, digits) {
    var n = toNum(v);
    return n === null ? EM : n.toFixed(digits || 0);
  }

  function withUnit(v, digits, unit) {
    var n = toNum(v);
    return n === null ? EM : n.toFixed(digits || 0) + unit;
  }

  function pairText(a, b, digits, unit) {
    if (toNum(a) === null && toNum(b) === null) {
      return EM;
    }
    return fmt(a, digits) + ' / ' + fmt(b, digits) + unit;
  }

  function tempText(t) {
    var n = toNum(t);
    return n === null ? EM : Math.round(n) + DEG;
  }

  function ghzText(mhz) {
    var n = toNum(mhz);
    return n === null ? EM : (n / 1000).toFixed(1) + ' GHz';
  }

  function levelForTemp(t) {
    var n = toNum(t);
    if (n === null) {
      return 'ok';
    }
    if (n >= 85) {
      return 'hot';
    }
    return n >= 75 ? 'warn' : 'ok';
  }

  function levelForPercent(p) {
    var n = toNum(p);
    if (n === null) {
      return 'ok';
    }
    if (n >= 90) {
      return 'hot';
    }
    return n >= 75 ? 'warn' : 'ok';
  }

  // 25 C = 0 %, 95 C = 100 %, clamped; null stays null
  function tempFraction(t) {
    var n = toNum(t);
    return n === null ? null : clamp((n - 25) / 70, 0, 1);
  }

  function percentFraction(p) {
    var n = toNum(p);
    return n === null ? null : clamp(n / 100, 0, 1);
  }

  function setText(el, s) {
    if (el) {
      el.textContent = s;
    }
  }

  function setLevel(el, level) {
    if (!el) {
      return;
    }
    var base = el.className.replace(/\s*is-(warn|hot)\b/g, '');
    el.className = (level === 'warn' || level === 'hot') ? base + ' is-' + level : base;
  }

  function setDot(online) {
    var el = D.statusDot;
    if (!el) {
      return;
    }
    el.className = online ? 'status on' : 'status off';
    el.setAttribute('title', online ? 'Live' : 'Offline');
  }

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  /* ---------- gauges ---------- */

  // Geometry is computed once from the track radius: arc = 75 % of the circumference.
  function initGauge(svg) {
    var track = svg.querySelector('.g-track');
    if (!track) {
      return;
    }
    var r = parseFloat(track.getAttribute('r'));
    var circ = 2 * Math.PI * r;
    var len = circ * 0.75;
    var dash = len + ' ' + circ;
    var parts = svg.querySelectorAll('.g-track, .g-val, .g-glow');
    for (var i = 0; i < parts.length; i++) {
      parts[i].setAttribute('stroke-dasharray', dash);
      // track shows the full 270-degree arc; value arcs start empty
      parts[i].style.strokeDashoffset =
        parts[i].getAttribute('class').indexOf('g-track') >= 0 ? '0px' : len.toFixed(2) + 'px';
    }
    svg.setAttribute('data-len', String(len));
  }

  // fraction: 0..1 or null (no data: no value arc)
  function setGauge(svg, fraction, level) {
    if (!svg) {
      return;
    }
    var len = parseFloat(svg.getAttribute('data-len')) || 0;
    var shown = fraction !== null && fraction >= 0.004;
    var parts = svg.querySelectorAll('.g-val, .g-glow');
    var off = shown ? len * (1 - fraction) : len;
    for (var i = 0; i < parts.length; i++) {
      parts[i].style.strokeDashoffset = off.toFixed(2) + 'px';
      parts[i].style.opacity = shown ? '1' : '0';
    }
    var lv = LEVEL_STOPS[level] ? level : 'ok';
    if (svg.getAttribute('data-level') !== lv) {
      svg.setAttribute('data-level', lv);
      var stops = svg.getElementsByTagName('stop');
      if (stops.length >= 2) {
        stops[0].setAttribute('stop-color', LEVEL_STOPS[lv][0]);
        stops[1].setAttribute('stop-color', LEVEL_STOPS[lv][1]);
      }
    }
  }

  function setBar(el, fraction) {
    if (!el) {
      return;
    }
    var pct = fraction === null ? 0 : clamp(fraction, 0, 1) * 100;
    el.style.width = pct.toFixed(2) + '%';
  }

  /* ---------- sparklines (dashboard) ---------- */

  // rgb: 'r,g,b' string; min/max: fixed range, or null for auto
  function Spark(canvas, rgb, min, max) {
    this.canvas = canvas;
    this.rgb = rgb;
    this.min = min;
    this.max = max;
    this.points = [];
  }

  Spark.prototype.trim = function () {
    if (this.points.length > HISTORY_LEN) {
      this.points.splice(0, this.points.length - HISTORY_LEN);
    }
  };

  Spark.prototype.push = function (v) {
    this.points.push(toNum(v));
    this.trim();
  };

  // history arrives oldest first; live points pushed before it arrived stay at the end
  Spark.prototype.seed = function (arr) {
    var fresh = [];
    if (arr && arr.length) {
      for (var i = 0; i < arr.length; i++) {
        fresh.push(toNum(arr[i]));
      }
    }
    this.points = fresh.concat(this.points);
    this.trim();
  };

  Spark.prototype.draw = function () {
    var c = this.canvas;
    if (!c || !c.getContext) {
      return;
    }
    var dpr = window.devicePixelRatio || 1;
    var w = c.clientWidth;
    var h = c.clientHeight;
    if (!w || !h) {
      return;
    }
    if (c.width !== Math.round(w * dpr)) {
      c.width = Math.round(w * dpr);
    }
    if (c.height !== Math.round(h * dpr)) {
      c.height = Math.round(h * dpr);
    }
    var ctx = c.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // baseline
    ctx.beginPath();
    ctx.moveTo(0, h - 0.5);
    ctx.lineTo(w, h - 0.5);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1;
    ctx.stroke();

    var pts = this.points;
    var n = pts.length;
    var mn = null;
    var mx = null;
    var i;
    var v;
    for (i = 0; i < n; i++) {
      v = pts[i];
      if (v === null) {
        continue;
      }
      if (mn === null || v < mn) {
        mn = v;
      }
      if (mx === null || v > mx) {
        mx = v;
      }
    }
    if (mn === null) {
      return;
    }
    var pad = (mx - mn) * 0.15 || 1;
    var lo = this.min !== null ? this.min : mn - pad;
    var hi = this.max !== null ? this.max : mx + pad;
    if (hi <= lo) {
      hi = lo + 1;
    }

    var step = w / (HISTORY_LEN - 1);
    var top = 4;
    var bottom = h - 4;
    var segs = [];
    var cur = null;
    for (i = 0; i < n; i++) {
      v = pts[i];
      if (v === null) {
        cur = null;
        continue;
      }
      var x = w - (n - 1 - i) * step;
      var y = bottom - clamp((v - lo) / (hi - lo), 0, 1) * (bottom - top);
      if (!cur) {
        cur = [];
        segs.push(cur);
      }
      cur.push([x, y]);
    }

    var s;
    var seg;
    var j;
    // soft fill under the line
    var grad = ctx.createLinearGradient(0, top, 0, bottom);
    grad.addColorStop(0, 'rgba(' + this.rgb + ',0.28)');
    grad.addColorStop(1, 'rgba(' + this.rgb + ',0)');
    for (s = 0; s < segs.length; s++) {
      seg = segs[s];
      if (seg.length < 2) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(seg[0][0], bottom);
      for (j = 0; j < seg.length; j++) {
        ctx.lineTo(seg[j][0], seg[j][1]);
      }
      ctx.lineTo(seg[seg.length - 1][0], bottom);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }
    // neon line
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(' + this.rgb + ',0.95)';
    ctx.shadowColor = 'rgba(' + this.rgb + ',0.7)';
    ctx.shadowBlur = 6;
    for (s = 0; s < segs.length; s++) {
      seg = segs[s];
      if (seg.length < 2) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(seg[0][0], seg[0][1]);
      for (j = 1; j < seg.length; j++) {
        ctx.lineTo(seg[j][0], seg[j][1]);
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  };

  function drawSparks() {
    for (var k in sparks) {
      if (sparks.hasOwnProperty(k)) {
        sparks[k].draw();
      }
    }
  }

  function pushSpark(key, v) {
    if (sparks[key]) {
      sparks[key].push(v);
    }
  }

  /* ---------- rendering ---------- */

  function vramFraction(g) {
    var u = toNum(g.vram_used_gb);
    var t = toNum(g.vram_total_gb);
    return (u === null || !t) ? null : clamp(u / t, 0, 1);
  }

  function vramPercent(g) {
    var f = vramFraction(g);
    return f === null ? null : f * 100;
  }

  function renderGpu(prefix, g, fallbackName) {
    setText(D[prefix + 'Title'], g.name || fallbackName);
    var vf = vramFraction(g);
    var lvVram = vf === null ? 'ok' : levelForPercent(vf * 100);
    setGauge(D[prefix + 'Gauge'], vf, lvVram);
    setText(D[prefix + 'Val'], fmt(g.vram_used_gb, 1));
    setText(D[prefix + 'Vram'], pairText(g.vram_used_gb, g.vram_total_gb, 1, ' GB'));
    var lv = levelForTemp(g.temp);
    setText(D[prefix + 'Temp'], withUnit(g.temp, 0, ' ' + DEG + 'C'));
    setLevel(D[prefix + 'Temp'], lv);
    setText(D[prefix + 'Usage'], withUnit(g.usage, 0, ' %'));
    var pw = toNum(g.power_w);
    setText(D[prefix + 'Power'], pw === null ? EM : pw.toFixed(pw < 10 ? 1 : 0) + ' W');
  }

  function renderDash(s) {
    var cpu = s.cpu || {};
    var gpus = s.gpus || [];
    var ram = s.ram || {};
    var g1 = gpus[0] || {};
    var g2 = gpus[1] || {};

    var lvCpu = levelForTemp(cpu.temp);
    setGauge(D.cpuGauge, tempFraction(cpu.temp), lvCpu);
    setText(D.cpuVal, tempText(cpu.temp));
    setLevel(D.cpuVal, lvCpu);
    setText(D.cpuUsage, withUnit(cpu.usage, 0, ' %'));
    setText(D.cpuFreq, ghzText(cpu.freq_mhz));

    renderGpu('gpu1', g1, 'GPU 1');
    renderGpu('gpu2', g2, 'GPU 2');

    var lvRam = levelForPercent(ram.percent);
    setGauge(D.ramGauge, percentFraction(ram.percent), lvRam);
    setText(D.ramVal, fmt(ram.percent, 0));
    setLevel(D.ramVal, lvRam);
    setText(D.ramUsed, pairText(ram.used_gb, ram.total_gb, 1, ' GB'));
    setText(D.ramTemp, withUnit(ram.temp, 0, ' ' + DEG + 'C'));

    pushSpark('cpu', cpu.temp);
    pushSpark('gpu1', vramPercent(g1));
    pushSpark('gpu2', vramPercent(g2));
    pushSpark('ram', ram.percent);
    drawSparks();
  }

  function renderLcdGpu(prefix, g) {
    var lv = levelForTemp(g.temp);
    setText(D[prefix + 'TempL'], tempText(g.temp));
    setLevel(D[prefix + 'TempL'], lv);
    setText(D[prefix + 'Value'], pairText(g.vram_used_gb, g.vram_total_gb, 1, ' GB'));
    setBar(D[prefix + 'Fill'], vramFraction(g));
  }

  function renderLcd(s) {
    var cpu = s.cpu || {};
    var gpus = s.gpus || [];
    var ram = s.ram || {};
    var lv = levelForTemp(cpu.temp);

    setGauge(D.cpuGauge, tempFraction(cpu.temp), lv);
    setText(D.cpuTemp, tempText(cpu.temp));
    setLevel(D.cpuTemp, lv);
    setText(D.cpuDetail, withUnit(cpu.usage, 0, ' %') + SEP + ghzText(cpu.freq_mhz));

    renderLcdGpu('gpu1', gpus[0] || {});
    renderLcdGpu('gpu2', gpus[1] || {});

    setText(D.ramValue, pairText(ram.used_gb, ram.total_gb, 1, ' GB'));
    setText(D.ramTempL, tempText(ram.temp));
    setLevel(D.ramTempL, levelForTemp(ram.temp));
    setBar(D.ramFill, percentFraction(ram.percent));
  }

  // One snapshot (SSE message or polled JSON). ok:false shows the offline dot and keeps values.
  function handle(s) {
    if (!s || typeof s !== 'object') {
      return;
    }
    var online = s.ok !== false;
    setDot(online);
    if (!online) {
      return;
    }
    if (page === 'dashboard') {
      renderDash(s);
    } else {
      renderLcd(s);
    }
  }

  /* ---------- transport: SSE with polling fallback ---------- */

  function newXhr() {
    try {
      return new XMLHttpRequest();
    } catch (e) {
      return null;
    }
  }

  function pollOnce() {
    var xhr = newXhr();
    if (!xhr) {
      return;
    }
    xhr.open('GET', '/api/metrics', true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) {
        return;
      }
      if (xhr.status === 200) {
        try {
          handle(JSON.parse(xhr.responseText));
        } catch (e) {
          setDot(false);
        }
      } else {
        setDot(false);
      }
    };
    xhr.send(null);
  }

  function startPolling() {
    if (pollTimer) {
      return;
    }
    pollOnce();
    pollTimer = setInterval(pollOnce, POLL_MS);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function scheduleRetry() {
    if (retryTimer) {
      return;
    }
    retryTimer = setTimeout(function () {
      retryTimer = null;
      connect();
    }, SSE_RETRY_MS);
  }

  function connect() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (!window.EventSource) {
      startPolling();
      return;
    }
    var src;
    try {
      src = new window.EventSource('/api/stream');
    } catch (e) {
      startPolling();
      scheduleRetry();
      return;
    }
    es = src;
    src.onmessage = function (ev) {
      var snap;
      stopPolling();
      try {
        snap = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      handle(snap);
    };
    src.onerror = function () {
      if (es === src) {
        es = null;
      }
      try {
        src.close();
      } catch (e) {
        /* already closed */
      }
      startPolling();
      scheduleRetry();
    };
  }

  /* ---------- dashboard extras ---------- */

  function tickClock() {
    var d = new Date();
    setText(D.clock, pad2(d.getHours()) + ':' + pad2(d.getMinutes()));
  }

  function activeFullscreen() {
    return document.fullscreenElement || document.webkitFullscreenElement ||
      document.mozFullScreenElement || document.msFullscreenElement || null;
  }

  function setupFullscreen() {
    var btn = D.fsBtn;
    var root = document.documentElement;
    if (!btn) {
      return;
    }
    var canRequest = root.requestFullscreen || root.webkitRequestFullscreen ||
      root.mozRequestFullScreen || root.msRequestFullscreen;
    if (!canRequest) {
      btn.style.display = 'none';
      return;
    }
    btn.onclick = function () {
      try {
        if (activeFullscreen()) {
          var exit = document.exitFullscreen || document.webkitExitFullscreen ||
            document.mozCancelFullScreen || document.msExitFullscreen;
          if (exit) {
            exit.call(document);
          }
        } else {
          var req = root.requestFullscreen || root.webkitRequestFullscreen ||
            root.mozRequestFullScreen || root.msRequestFullscreen;
          req.call(root);
        }
      } catch (e) {
        /* fullscreen refused by the browser */
      }
    };
    var onChange = function () {
      btn.textContent = activeFullscreen() ? 'EXIT' : 'FULLSCREEN';
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    document.addEventListener('mozfullscreenchange', onChange);
    document.addEventListener('MSFullscreenChange', onChange);
  }

  function loadHistory() {
    var xhr = newXhr();
    if (!xhr) {
      return;
    }
    xhr.open('GET', '/api/history', true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4 || xhr.status !== 200) {
        return;
      }
      var h;
      try {
        h = JSON.parse(xhr.responseText);
      } catch (e) {
        return;
      }
      if (!h) {
        return;
      }
      if (sparks.cpu) {
        sparks.cpu.seed(h.cpu_temp);
      }
      if (sparks.gpu1) {
        sparks.gpu1.seed(h.gpu0_vram);
      }
      if (sparks.gpu2) {
        sparks.gpu2.seed(h.gpu1_vram);
      }
      if (sparks.ram) {
        sparks.ram.seed(h.ram_percent);
      }
      drawSparks();
    };
    xhr.send(null);
  }

  function setupDashboard() {
    // CPU temp: fixed 20..100 C so the line does not jump; usage and RAM: 0..100 %
    sparks.cpu = new Spark(D.cpuSpark, '0,229,255', 20, 100);
    sparks.gpu1 = new Spark(D.gpu1Spark, '255,43,214', 0, 100);
    sparks.gpu2 = new Spark(D.gpu2Spark, '123,92,255', 0, 100);
    sparks.ram = new Spark(D.ramSpark, '0,229,255', 0, 100);

    tickClock();
    setInterval(tickClock, 1000);
    setupFullscreen();
    loadHistory();
    drawSparks();
    window.addEventListener('resize', drawSparks);
  }

  /* ---------- start ---------- */

  function init() {
    for (var i = 0; i < NAMES.length; i++) {
      D[NAMES[i]] = $(NAMES[i]);
    }

    var svgs = document.querySelectorAll('svg.gauge');
    for (var g = 0; g < svgs.length; g++) {
      initGauge(svgs[g]);
      setGauge(svgs[g], null, 'ok');
    }

    if (page === 'dashboard') {
      setupDashboard();
    }
    connect();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
