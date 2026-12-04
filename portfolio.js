/* ============================================================
   Shujal — portfolio script
   Scroll-driven canvas portrait built from a real frame sequence.

   The frame names are defined in ONE place (SEQUENCE below).
   Change the pattern, count, or padding and the whole site follows.
   ============================================================ */
'use strict';

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const pad = (value, size) => String(value).padStart(size, '0');

  /* ---------------- sequence configuration ----------------
     frames/frame0001.webp … frames/frame1200.webp
     If the files are renamed, only edit `pattern` / `frameCount`. */
  const SEQUENCE = {
    frameCount: 1200,
    startFrame: 1,
    pad: 4,
    pattern: 'frames/frame{index}.webp',
    durationSeconds: 10,
    fps: 120,
    scrollScreens: 6.4
  };

  const frameURL = (index) => {
    const number = index + SEQUENCE.startFrame;
    return SEQUENCE.pattern.replace('{index}', pad(number, SEQUENCE.pad));
  };

  /* ---------------- elements ---------------- */
  const hero = $('#hero');
  const heroBg = $('.hero-bg');
  const canvas = $('#sequence');
  const context = canvas.getContext('2d', { alpha: true, desynchronized: true });
  const frameReadout = $('#frameReadout');
  const hudBar = $('#hudBar');
  const loader = $('#loader');
  const loaderBar = $('#loaderBar');
  const loaderNote = $('#loaderNote');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  if (!canvas || !context) return;

  /* ---------------- frame cache ----------------
     Bounded cache with a prefetch window. Decodes are capped so a fast
     scroll cannot flood the browser with stale image work. */
  const inRange = (index) => index >= 0 && index < SEQUENCE.frameCount;

  class FrameStore {
    constructor({ cacheLimit = 26, concurrency = 4, ahead = 18, behind = 6 } = {}) {
      this.cache = new Map();
      this.failed = new Map();
      this.active = new Map();
      this.queue = [];
      this.window = new Set();
      this.cacheLimit = cacheLimit;
      this.concurrency = concurrency;
      this.ahead = ahead;
      this.behind = behind;
      this.target = 0;
      this.displayed = -1;
      this.disposed = false;
      this.onReady = null;
    }

    get(index) {
      const entry = this.cache.get(index);
      if (entry) {
        // refresh LRU order
        this.cache.delete(index);
        this.cache.set(index, entry);
      }
      return entry;
    }

    plan(index, direction) {
      if (this.disposed) return;
      this.target = index;
      const wanted = [index];
      for (let step = 1; step <= this.ahead; step++) {
        const forward = index + step * direction;
        if (inRange(forward)) wanted.push(forward);
      }
      for (let step = 1; step <= this.behind; step++) {
        const backward = index - step * direction;
        if (inRange(backward)) wanted.push(backward);
      }
      this.window = new Set(wanted);
      this.queue = wanted.filter(
        (i) => !this.cache.has(i) && !this.active.has(i) && !this.failed.has(i)
      );
      this.drain();
      this.trim();
    }

    trim() {
      for (const [index, entry] of this.cache) {
        if (this.cache.size <= this.cacheLimit) break;
        if (index === this.displayed || index === this.target) continue;
        this.cache.delete(index);
        release(entry);
      }
    }

    async decode(index) {
      const url = frameURL(index);
      const img = new Image();
      img.decoding = 'async';
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          img.onload = img.onerror = null;
          img.removeAttribute('src');
          reject(new Error('Image loading timed out.'));
        }, 20000);
        img.onload = () => {
          clearTimeout(timeout);
          img.onload = img.onerror = null;
          resolve();
        };
        img.onerror = () => {
          clearTimeout(timeout);
          img.onload = img.onerror = null;
          img.removeAttribute('src');
          reject(new Error('The image could not be read.'));
        };
        img.src = url;
      });

      let drawable = img;
      try {
        if (typeof img.decode === 'function') await img.decode().catch(() => {});
        const width = img.naturalWidth;
        const height = img.naturalHeight;
        if (!width || !height) throw new Error('Empty image.');
        if (typeof createImageBitmap === 'function') {
          try {
            drawable = await createImageBitmap(img);
          } catch {
            drawable = img;
          }
        }
        if (drawable !== img) img.removeAttribute('src');
        return { drawable, width, height, url };
      } catch (error) {
        img.removeAttribute('src');
        throw error;
      }
    }

    drain() {
      if (this.disposed) return;
      while (this.active.size < this.concurrency && this.queue.length) {
        const index = this.queue.shift();
        if (this.cache.has(index) || this.active.has(index) || this.failed.has(index)) continue;
        const task = this.decode(index);
        this.active.set(index, task);
        task
          .then((entry) => {
            if (this.disposed) {
              release(entry);
              return;
            }
            if (!this.window.has(index) && index !== this.displayed) {
              release(entry);
              return;
            }
            this.cache.set(index, entry);
            this.trim();
            if (this.onReady) this.onReady(index, entry);
          })
          .catch((error) => {
            if (!this.disposed) {
              this.failed.set(index, error instanceof Error ? error.message : 'Decode failed.');
              if (this.onReady) this.onReady(index, null);
            }
          })
          .finally(() => {
            this.active.delete(index);
            if (!this.disposed) this.drain();
          });
      }
    }

    dispose() {
      this.disposed = true;
      this.queue = [];
      for (const entry of this.cache.values()) release(entry);
      this.cache.clear();
    }
  }

  function release(entry) {
    if (!entry) return;
    if (typeof entry.drawable.close === 'function') entry.drawable.close();
    else if (entry.drawable instanceof HTMLImageElement) entry.drawable.removeAttribute('src');
  }

  /* ---------------- state ---------------- */
  const state = {
    target: 0,
    eased: 0,
    wanted: 0,
    shown: -1,
    direction: 1,
    planIndex: -1,
    planDirection: 0,
    raf: 0,
    lastTick: 0,
    cssWidth: 0,
    cssHeight: 0,
    pixelRatio: 1,
    booted: false,
    scrollStart: 0,
    scrollRange: 1,
    geometryDirty: true
  };

  const store = new FrameStore();
  store.onReady = (index, entry) => {
    if (!state.booted && index === state.wanted) {
      if (entry) hideLoader();
      else failLoader(index);
    }
    schedule();
  };

  /* ---------------- sizing / drawing ---------------- */
  function resize() {
    const rect = hero.getBoundingClientRect();
    state.cssWidth = Math.max(1, window.innerWidth);
    state.cssHeight = Math.max(1, Math.min(window.innerHeight, rect.height || window.innerHeight));
    state.pixelRatio = Math.min(2, window.devicePixelRatio || 1);

    // Use the sticky viewport, not the tall hero, for canvas backing size.
    const sticky = hero.firstElementChild;
    const stickyRect = sticky ? sticky.getBoundingClientRect() : rect;
    state.cssWidth = Math.max(1, stickyRect.width || window.innerWidth);
    state.cssHeight = Math.max(1, stickyRect.height || window.innerHeight);

    const width = Math.round(state.cssWidth * state.pixelRatio);
    const height = Math.round(state.cssHeight * state.pixelRatio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      state.shown = -1; // force redraw
    }
    state.geometryDirty = true;
    schedule();
  }

  function draw(index, entry) {
    const dpr = state.pixelRatio;
    const cw = state.cssWidth;
    const ch = state.cssHeight;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, cw, ch);

    const iw = entry.width || entry.drawable.width || 1;
    const ih = entry.height || entry.drawable.height || 1;

    let scale;
    if (cw < 820) {
      // Narrow screens: fill the height so the character stays readable.
      scale = (ch * 0.98) / ih;
    } else {
      // Wide screens: contain the full portrait.
      scale = Math.min(cw / iw, (ch * 0.98) / ih);
    }
    const width = iw * scale;
    const height = ih * scale;
    const x = (cw - width) / 2;
    const y = (ch - height) / 2;

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(entry.drawable, x, y, width, height);

    state.shown = index;
    store.displayed = index;
    store.trim();
  }

  /* ---------------- scroll geometry / loop ---------------- */
  function updateGeometry() {
    const rect = hero.getBoundingClientRect();
    state.scrollStart = rect.top + window.scrollY;
    state.scrollRange = Math.max(1, hero.offsetHeight - window.innerHeight);
    state.geometryDirty = false;
  }

  function scrollProgress() {
    if (state.geometryDirty) updateGeometry();
    return clamp((window.scrollY - state.scrollStart) / state.scrollRange, 0, 1);
  }

  function schedule() {
    if (state.raf) return;
    state.raf = requestAnimationFrame(tick);
  }

  function tick(timestamp) {
    state.raf = 0;
    const dt = state.lastTick ? Math.max(0, timestamp - state.lastTick) : 16.67;
    state.lastTick = timestamp;

    const progress = scrollProgress();
    state.target = progress * (SEQUENCE.frameCount - 1);

    const before = state.eased;
    const alpha = reduceMotion.matches ? 1 : 1 - Math.exp(-dt / 110);
    state.eased += (state.target - state.eased) * alpha;
    if (Math.abs(state.target - state.eased) < 0.01) state.eased = state.target;
    if (Math.abs(state.eased - before) > 0.001) {
      state.direction = state.eased >= before ? 1 : -1;
    }

    state.wanted = clamp(Math.round(state.eased), 0, SEQUENCE.frameCount - 1);

    if (state.planIndex !== state.wanted || state.planDirection !== state.direction) {
      state.planIndex = state.wanted;
      state.planDirection = state.direction;
      store.plan(state.wanted, state.direction);
    }

    const entry = store.get(state.wanted);
    if (entry) {
      if (state.shown !== state.wanted) draw(state.wanted, entry);
      if (!state.booted) {
        state.booted = true;
        hideLoader();
      }
    } else if (state.shown < 0) {
      // Nothing drawn yet; keep the loading note honest.
      loaderNote.textContent = `Reading frame ${pad(state.wanted + SEQUENCE.startFrame, SEQUENCE.pad)}…`;
    }

    updateHUD(progress);
    paintHeroProgress(progress);

    if (Math.abs(state.target - state.eased) > 0.01) {
      schedule();
    } else {
      state.lastTick = 0;
    }
  }

  let lastReadout = '';
  function updateHUD(progress) {
    const current = pad(state.wanted + SEQUENCE.startFrame, SEQUENCE.pad);
    const last = pad(SEQUENCE.frameCount - 1 + SEQUENCE.startFrame, SEQUENCE.pad);
    const readout = `${current} / ${last}`;
    if (readout !== lastReadout) {
      frameReadout.textContent = readout;
      lastReadout = readout;
    }
    hudBar.style.transform = `scaleX(${progress.toFixed(4)})`;
  }

  function paintHeroProgress(progress) {
    hero.style.setProperty('--p', progress.toFixed(4));
    if (!heroBg) return;
    heroBg.style.opacity = String(1 - progress * 0.78);
    heroBg.style.transform = `translate(-50%, ${(-54 - progress * 5).toFixed(2)}%) scale(${(1 - progress * 0.06).toFixed(4)})`;
  }

  let loaderHidden = false;
  function hideLoader() {
    if (loaderHidden) return;
    loaderHidden = true;
    loaderBar.style.width = '100%';
    loaderNote.textContent = 'Ready.';
    setTimeout(() => loader.classList.add('is-hidden'), 160);
  }

  function failLoader(index) {
    const name = frameURL(index);
    loaderNote.textContent = `Could not load ${name}. Check that the frames folder sits beside index.html.`;
    loaderBar.style.width = '100%';
    loaderBar.style.background = '#e8542f';
  }

  /* ---------------- boot ---------------- */
  function boot() {
    hero.style.height = `${SEQUENCE.scrollScreens * 100}svh`;
    resize();
    store.plan(0, 1);
    schedule();
  }

  /* ---------------- events ---------------- */
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('orientationchange', resize, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      state.lastTick = 0;
      schedule();
    }
  });
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
      store.dispose();
      cancelAnimationFrame(state.raf);
    }
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(resize).observe(hero);
  }

  /* ---------------- nav + mobile menu ---------------- */
  const nav = $('#nav');
  const menuBtn = $('#menuBtn');
  const mobileMenu = $('#mobileMenu');

  const closeMenu = () => {
    if (!menuBtn) return;
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.setAttribute('aria-label', 'Open menu');
    if (mobileMenu) mobileMenu.hidden = true;
  };

  if (menuBtn && mobileMenu) {
    menuBtn.addEventListener('click', () => {
      const open = menuBtn.getAttribute('aria-expanded') === 'true';
      menuBtn.setAttribute('aria-expanded', String(!open));
      menuBtn.setAttribute('aria-label', open ? 'Open menu' : 'Close menu');
      mobileMenu.hidden = open;
    });
    mobileMenu.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu));
  }

  let navSolid = false;
  const onScrollNav = () => {
    const solid = window.scrollY > 40;
    if (solid !== navSolid) {
      navSolid = solid;
      nav.classList.toggle('is-solid', solid);
    }
  };
  window.addEventListener('scroll', onScrollNav, { passive: true });
  onScrollNav();

  /* ---------------- reveal on scroll ---------------- */
  const revealItems = [...document.querySelectorAll('[data-reveal]')];
  if (typeof IntersectionObserver === 'function' && !reduceMotion.matches) {
    const revealer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            revealer.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }
    );
    revealItems.forEach((item) => revealer.observe(item));
  } else {
    revealItems.forEach((item) => item.classList.add('is-visible'));
  }

  /* ---------------- footer year ---------------- */
  const year = $('#year');
  if (year) year.textContent = String(new Date().getFullYear());

  boot();
})();
