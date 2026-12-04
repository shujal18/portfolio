/* Dependency-free local image-sequence viewer. No frame generation, blending,
   raster retouching, external requests, or assumptions about actual display Hz. */
'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const ui = Object.fromEntries(['story', 'stage', 'portrait', 'title', 'sequence-info', 'scrub', 'frame-readout', 'reset', 'previous', 'play', 'next', 'background', 'time', 'status', 'dimensions', 'mode-label', 'notice', 'notice-kicker', 'notice-title', 'notice-message', 'retry', 'loading', 'loading-frame', 'progress-bar', 'refresh-note', 'provenance', 'back-to-start'].map((id) => [id, $(id)]));
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const pad = (value) => String(value).padStart(4, '0');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let config, store, context;
  let cssWidth = 0, cssHeight = 0, pixelRatio = 1;
  const state = {
    ready: false, mode: 'scroll', target: 0, eased: 0, wanted: 0, shown: -1,
    direction: 1, playing: false, playStart: 0, playOffset: 0,
    raf: 0, lastTick: 0, needsDraw: true, planIndex: -1, planDirection: 0,
    errorIndex: null, lastUI: '', scrollStart: 0, scrollRange: 1, scrollDirty: true
  };

  function validateConfig(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The local sequence-config.js file is missing or invalid. Extract all viewer files together.');
    const number = (key, min, max, integer = false, fallback) => {
      const value = raw[key] === undefined ? fallback : raw[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new Error(`Invalid sequence setting: ${key}.`);
      return value;
    };
    if (!['ready', 'pending'].includes(raw.status)) throw new Error('Sequence status must explicitly be "ready" or "pending".');
    const result = {
      status: raw.status,
      title: typeof raw.title === 'string' ? raw.title.slice(0, 100) : 'Portrait in motion',
      frameCount: number('frameCount', 1, 20000, true),
      startFrame: number('startFrame', 0, 10000000, true, 1),
      durationSeconds: number('durationSeconds', .05, 7200),
      fps: number('fps', 1, 240),
      scrollScreens: number('scrollScreens', 2, 30, false, 7),
      easingMs: number('easingMs', 0, 600, false, 95),
      cacheFrames: number('cacheFrames', 4, 32, true, 18),
      cacheMiB: number('cacheMiB', 16, 192, false, 96),
      loadConcurrency: number('loadConcurrency', 1, 4, true, 3),
      prefetchAhead: number('prefetchAhead', 1, 24, true, 12),
      pendingMessage: typeof raw.pendingMessage === 'string' ? raw.pendingMessage : 'The frame assets are not ready in this viewer build.',
      provenance: typeof raw.provenance === 'string' ? raw.provenance : 'This viewer displays the local sequence images without creating or interpolating frames.'
    };
    if (typeof raw.framePattern !== 'string' || raw.framePattern.length > 400) throw new Error('A local framePattern is required.');
    const pattern = raw.framePattern;
    const tokens = [...pattern.matchAll(/\{index(?::0?([1-8]))?\}/g)];
    if (tokens.length !== 1) throw new Error('framePattern must contain one {index} or {index:04} token.');
    const sample = pattern.replace(tokens[0][0], '0001');
    let decoded;
    try { decoded = decodeURIComponent(sample); } catch { throw new Error('The frame path contains invalid escaped characters.'); }
    if (/^[a-z][a-z0-9+.-]*:/i.test(decoded) || /^[\/\\]/.test(decoded) || /[\u0000-\u0020\\?#{}]/.test(decoded) || decoded.split('/').some((part) => part === '..') || !/\.(png|webp|jpe?g|avif)$/i.test(decoded)) throw new Error('Frames must use relative local PNG, WebP, JPEG, or AVIF paths inside this viewer folder.');
    result.framePattern = pattern;
    result.frameURL = (index) => pattern.replace(tokens[0][0], String(index + result.startFrame).padStart(Number(tokens[0][1] || 0), '0'));
    return result;
  }

  function showNotice(title, message, { retry = false, kicker = 'Sequence viewer' } = {}) {
    ui.notice.hidden = false;
    ui['notice-kicker'].textContent = kicker;
    ui['notice-title'].textContent = title;
    ui['notice-message'].textContent = message;
    ui.retry.hidden = !retry;
  }

  function release(entry) {
    if (!entry) return;
    if (typeof entry.drawable.close === 'function') entry.drawable.close();
    else if (entry.drawable instanceof HTMLImageElement) entry.drawable.removeAttribute('src');
  }

  /* At most loadConcurrency image loads/decodes are active. A changed target
     replaces the queued window, so rapid scrolls do not build a stale backlog.
     Bitmaps are closed on eviction; the visible and requested frames are retained. */
  class FrameStore {
    constructor(settings, notify) {
      this.settings = settings;
      this.notify = notify;
      this.cache = new Map();
      this.failed = new Map();
      this.active = new Map();
      this.queue = [];
      this.window = new Set();
      this.bytes = 0;
      this.maxBytes = settings.cacheMiB * 1024 * 1024;
      this.target = 0;
      this.displayed = -1;
      this.disposed = false;
    }
    get(index) {
      const entry = this.cache.get(index);
      if (entry) { this.cache.delete(index); this.cache.set(index, entry); }
      return entry;
    }
    plan(index, direction) {
      this.target = index;
      const wanted = [index];
      for (let offset = 1; offset <= this.settings.prefetchAhead; offset++) wanted.push(index + offset * direction);
      for (let offset = 1; offset <= 4; offset++) wanted.push(index - offset * direction);
      this.window = new Set(wanted.filter((i) => i >= 0 && i < this.settings.frameCount));
      this.queue = [...this.window].filter((i) => !this.cache.has(i) && !this.active.has(i) && !this.failed.has(i));
      this.drain();
      this.trim();
    }
    trim() {
      for (const [index, entry] of this.cache) {
        if (this.cache.size <= this.settings.cacheFrames && this.bytes <= this.maxBytes) break;
        if (index === this.displayed || index === this.target) continue;
        this.cache.delete(index);
        this.bytes -= entry.bytes;
        release(entry);
      }
    }
    async decode(index) {
      const url = this.settings.frameURL(index);
      const img = new Image();
      img.decoding = 'async';
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          img.onload = img.onerror = null;
          img.removeAttribute('src');
          reject(new Error('Image loading timed out.'));
        }, 20000);
        img.onload = () => { clearTimeout(timeout); img.onload = img.onerror = null; resolve(); };
        img.onerror = () => { clearTimeout(timeout); img.onload = img.onerror = null; img.removeAttribute('src'); reject(new Error('The image could not be read.')); };
        img.src = url;
      });
      let drawable = img;
      try {
        if (typeof img.decode === 'function') await img.decode();
        const width = img.naturalWidth, height = img.naturalHeight;
        const bytes = width * height * 4;
        if (!width || !height || width > 16384 || height > 16384 || bytes > this.maxBytes / 2) throw new Error('This frame exceeds the viewer decode budget. Use smaller viewer assets or increase cacheMiB.');
        if (typeof createImageBitmap === 'function') {
          try { drawable = await createImageBitmap(img); }
          catch { drawable = img; }
        }
        if (drawable !== img) img.removeAttribute('src');
        return { drawable, width, height, bytes, url };
      } catch (error) {
        img.removeAttribute('src');
        throw error;
      }
    }
    drain() {
      if (this.disposed) return;
      while (this.active.size < this.settings.loadConcurrency && this.queue.length) {
        const index = this.queue.shift();
        if (this.cache.has(index) || this.active.has(index) || this.failed.has(index)) continue;
        const task = this.decode(index);
        this.active.set(index, task);
        task.then((entry) => {
          if (this.disposed || (!this.window.has(index) && index !== this.displayed)) release(entry);
          else { this.cache.set(index, entry); this.bytes += entry.bytes; this.trim(); }
        }).catch((error) => {
          if (!this.disposed) this.failed.set(index, error instanceof Error ? error.message : 'Image decode failed.');
        }).finally(() => {
          this.active.delete(index);
          if (this.disposed) return;
          this.drain();
          this.notify();
        });
      }
    }
    retry(index) { this.failed.delete(index); this.plan(index, state.direction); }
    dispose() {
      this.disposed = true;
      this.queue = [];
      for (const entry of this.cache.values()) release(entry);
      this.cache.clear();
      this.bytes = 0;
    }
  }

  function schedule() {
    if (!state.ready || document.hidden || state.raf) return;
    state.raf = requestAnimationFrame(tick);
  }

  function updateScrollGeometry() {
    const rect = ui.story.getBoundingClientRect();
    state.scrollStart = rect.top + window.scrollY;
    state.scrollRange = Math.max(1, ui.story.offsetHeight - window.innerHeight);
    state.scrollDirty = false;
  }

  function scrollPosition() {
    if (state.scrollDirty) updateScrollGeometry();
    return clamp((window.scrollY - state.scrollStart) / state.scrollRange, 0, 1);
  }

  function resize() {
    const rect = ui.portrait.getBoundingClientRect();
    cssWidth = Math.max(1, rect.width);
    cssHeight = Math.max(1, rect.height);
    pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(cssWidth * pixelRatio));
    const height = Math.max(1, Math.round(cssHeight * pixelRatio));
    if (ui.portrait.width !== width || ui.portrait.height !== height) {
      ui.portrait.width = width;
      ui.portrait.height = height;
      state.needsDraw = true;
    }
    state.scrollDirty = true;
    schedule();
  }

  function draw(index, entry) {
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, cssWidth, cssHeight);
    const scale = Math.min(cssWidth / entry.width, cssHeight / entry.height);
    const width = entry.width * scale, height = entry.height * scale;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(entry.drawable, (cssWidth - width) / 2, (cssHeight - height) / 2, width, height);
    state.shown = index;
    state.needsDraw = false;
    store.displayed = index;
    store.trim();
    ui.stage.dataset.frame = String(index + config.startFrame);
    ui.stage.dataset.drawWidth = String(width);
    ui.stage.dataset.drawHeight = String(height);
    ui['frame-readout'].textContent = `${pad(index + config.startFrame)} / ${pad(config.startFrame + config.frameCount - 1)}`;
    ui.dimensions.textContent = `${entry.width} × ${entry.height} px · native proportions`;
  }

  function updateUI() {
    const loading = state.shown !== state.wanted;
    const failed = store.failed.has(state.wanted);
    if (failed) { state.playing = false; if (state.mode === 'playback') state.mode = 'paused'; }
    ui.stage.dataset.target = String(state.wanted + config.startFrame);
    ui.stage.dataset.cacheSize = String(store.cache.size);
    ui.stage.dataset.cacheBytes = String(store.bytes);
    ui.stage.dataset.activeLoads = String(store.active.size);
    ui.stage.dataset.playing = String(state.playing);
    ui.stage.dataset.mode = state.mode;
    ui.loading.hidden = !loading || failed;
    ui['loading-frame'].textContent = pad(state.wanted + config.startFrame);
    ui.scrub.value = String(state.wanted + 1);
    ui.scrub.setAttribute('aria-valuetext', `Frame ${state.wanted + 1} of ${config.frameCount}`);
    ui['progress-bar'].style.transform = `scaleX(${config.frameCount === 1 ? 0 : state.eased / (config.frameCount - 1)})`;
    const atEnd = state.wanted === config.frameCount - 1 && !state.playing;
    ui.play.textContent = state.playing ? 'Pause' : atEnd ? 'Replay' : 'Play';
    ui.play.setAttribute('aria-pressed', String(state.playing));
    ui.previous.disabled = state.wanted === 0;
    ui.next.disabled = state.wanted === config.frameCount - 1;
    const seconds = config.frameCount === 1 ? 0 : state.eased / (config.frameCount - 1) * config.durationSeconds;
    ui.time.textContent = `${seconds.toFixed(2)} / ${config.durationSeconds.toFixed(2)} s`;
    ui['mode-label'].textContent = state.playing ? 'Playing' : state.mode === 'scroll' ? 'Scroll to explore' : atEnd ? 'End of sequence' : 'Paused';
    const status = failed ? `Frame ${pad(state.wanted + config.startFrame)} unavailable` : loading ? `Loading ${pad(state.wanted + config.startFrame)}${state.shown >= 0 ? ` · showing ${pad(state.shown + config.startFrame)}` : ''}` : `${state.playing ? 'Playing' : atEnd ? 'End' : state.mode === 'scroll' ? 'Scroll' : 'Paused'} · ${config.frameURL(state.shown)}`;
    if (status !== state.lastUI) { ui.status.textContent = status; state.lastUI = status; }
    if (failed && state.errorIndex !== state.wanted) {
      state.errorIndex = state.wanted;
      state.playing = false;
      showNotice('This frame could not be loaded', `${config.frameURL(state.wanted)} — ${store.failed.get(state.wanted)} Extract the complete package and keep its frame folders beside index.html.`, { retry: true, kicker: 'Frame unavailable' });
      ui.stage.dataset.state = 'error';
    } else if (!failed && state.errorIndex !== null) {
      state.errorIndex = null;
      ui.notice.hidden = true;
      ui.stage.dataset.state = state.shown >= 0 ? 'ready' : 'loading';
    }
    if (!failed && state.shown >= 0) { ui.notice.hidden = true; ui.stage.dataset.state = 'ready'; }
  }

  function tick(timestamp) {
    state.raf = 0;
    if (!state.ready || document.hidden) return;
    const dt = state.lastTick ? Math.max(0, timestamp - state.lastTick) : 16.67;
    state.lastTick = timestamp;
    const before = state.eased;
    if (state.playing) {
      const progress = clamp(state.playOffset + (timestamp - state.playStart) / (config.durationSeconds * 1000), 0, 1);
      state.target = state.eased = progress * (config.frameCount - 1);
      if (progress >= 1) { state.playing = false; state.mode = 'paused'; }
    } else if (state.mode === 'scroll') {
      state.target = scrollPosition() * (config.frameCount - 1);
      const alpha = reduceMotion.matches || config.easingMs === 0 ? 1 : 1 - Math.exp(-dt / config.easingMs);
      state.eased += (state.target - state.eased) * alpha;
      if (Math.abs(state.target - state.eased) < .01) state.eased = state.target;
    }
    if (Math.abs(state.eased - before) > .001) state.direction = state.eased >= before ? 1 : -1;
    state.wanted = clamp(Math.round(state.eased), 0, config.frameCount - 1);
    if (state.planIndex !== state.wanted || state.planDirection !== state.direction) {
      state.planIndex = state.wanted;
      state.planDirection = state.direction;
      store.plan(state.wanted, state.direction);
    }
    const entry = store.get(state.wanted);
    if (entry && (state.shown !== state.wanted || state.needsDraw)) draw(state.wanted, entry);
    else if (state.needsDraw && state.shown >= 0) {
      const previous = store.get(state.shown);
      if (previous) draw(state.shown, previous);
    }
    updateUI();
    if (state.playing || (state.mode === 'scroll' && Math.abs(state.target - state.eased) > .01)) schedule();
    else state.lastTick = 0;
  }

  function seek(index) {
    if (!state.ready) return;
    const next = clamp(Math.round(index), 0, config.frameCount - 1);
    state.direction = next >= state.eased ? 1 : -1;
    state.playing = false;
    state.mode = 'paused';
    state.target = state.eased = next;
    state.lastTick = 0;
    schedule();
  }

  function reset() {
    if (state.ready) seek(0);
    updateScrollGeometry();
    window.scrollTo({ top: state.scrollStart, behavior: 'instant' });
  }

  function togglePlay() {
    if (!state.ready) return;
    if (state.playing) { state.playing = false; state.mode = 'paused'; }
    else {
      if (state.eased >= config.frameCount - 1) state.eased = 0;
      state.playOffset = config.frameCount === 1 ? 0 : state.eased / (config.frameCount - 1);
      state.playStart = performance.now();
      state.mode = 'playback';
      state.playing = true;
    }
    state.lastTick = 0;
    schedule();
  }

  ui.background.addEventListener('change', () => { ui.stage.dataset.background = ui.background.value; });
  ui.scrub.addEventListener('input', () => seek(Number(ui.scrub.value) - 1));
  ui.previous.addEventListener('click', () => seek(state.wanted - 1));
  ui.next.addEventListener('click', () => seek(state.wanted + 1));
  ui.reset.addEventListener('click', reset);
  ui['back-to-start'].addEventListener('click', reset);
  ui.play.addEventListener('click', togglePlay);
  ui.retry.addEventListener('click', () => {
    if (!state.ready) { window.location.reload(); return; }
    store.retry(state.wanted);
    state.errorIndex = null;
    ui.notice.hidden = true;
    schedule();
  });
  window.addEventListener('scroll', () => {
    if (!state.ready) return;
    state.playing = false;
    state.mode = 'scroll';
    schedule();
  }, { passive: true });
  window.addEventListener('resize', resize, { passive: true });
  new ResizeObserver(resize).observe(ui.stage);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      state.playing = false;
      if (state.mode === 'playback') state.mode = 'paused';
      cancelAnimationFrame(state.raf);
      state.raf = 0;
      state.lastTick = 0;
    } else schedule();
  });
  document.addEventListener('keydown', (event) => {
    if (!state.ready || event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input, select, textarea, button, [contenteditable="true"]')) return;
    if (event.code === 'Space') { event.preventDefault(); togglePlay(); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); seek(state.wanted - 1); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); seek(state.wanted + 1); }
  });
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) { store?.dispose(); cancelAnimationFrame(state.raf); }
  });

  try {
    config = validateConfig(window.PORTRAIT_SEQUENCE);
    ui.title.textContent = config.title;
    document.title = `${config.title} — Scroll portrait`;
    ui.story.style.height = `${config.scrollScreens * 100}svh`;
    ui.provenance.textContent = config.provenance;
    ui['sequence-info'].textContent = `${config.frameCount.toLocaleString()} ${config.status === 'pending' ? 'planned frames' : 'frames'} · ${config.durationSeconds.toFixed(0)} s · ${config.fps} samples/s`;
    ui['refresh-note'].textContent = `${config.fps} sequence samples per second is a playback target. Visible updates depend on your display refresh rate, browser, and image decoding speed; scrolling follows your pace. Playback stops at the final frame.`;
    ui.time.textContent = `0.00 / ${config.durationSeconds.toFixed(2)} s`;
    if (config.status === 'pending') {
      ui.story.style.height = '100svh';
      ui.stage.dataset.state = 'pending';
      ui['mode-label'].textContent = 'Assets pending';
      ui.status.textContent = 'Viewer ready · sequence assets pending';
      showNotice('The sequence assets are not ready', config.pendingMessage, { kicker: 'Planned sequence' });
      return;
    }
    context = ui.portrait.getContext('2d', { alpha: true, desynchronized: true });
    if (!context) throw new Error('This browser could not create a 2D canvas. Try a current browser with canvas support.');
    store = new FrameStore(config, schedule);
    state.ready = true;
    ui.scrub.max = String(config.frameCount);
    for (const key of ['scrub', 'reset', 'previous', 'play', 'next']) ui[key].disabled = false;
    ui.stage.dataset.state = 'loading';
    ui.notice.hidden = true;
    resize();
    schedule();
  } catch (error) {
    ui.stage.dataset.state = 'configuration-error';
    ui['mode-label'].textContent = 'Configuration required';
    ui.status.textContent = 'Viewer configuration could not be loaded';
    showNotice('The viewer could not start', error instanceof Error ? error.message : 'The sequence configuration is invalid.', { retry: true, kicker: 'Configuration error' });
  }
})();
