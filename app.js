(() => {
  'use strict';

  const t0 = performance.now();
  const metrics = {
    bootStartMs: t0,
    firstFramePaintedMs: null,
    coarseReadyMs: null,
    allFramesReadyMs: null,
    totalFrames: 142,
    loadedFrames: 0,
    fallbackDraws: 0,
    drawCount: 0,
    maxRafDeltaMs: 0,
    reducedMotion: false
  };
  window.__SBL_METRICS__ = metrics;

  const CHAPTERS = [
    {
      idx: 0,
      step: '01 / 04',
      title: 'Stage 01 空毛胚',
      desc: '冷調日光下的原始水泥背牆與深灰板岩地坪，留出對稱軸線的空白起點。',
      minP: 0.0,
      maxP: 0.20
    },
    {
      idx: 1,
      step: '02 / 04',
      title: 'Stage 02 月亮門立起',
      desc: '黑板岩疊石牆與正圓月亮門定錨視覺中心，兩側煙燻胡桃木層架同步落位。',
      minP: 0.20,
      maxP: 0.52
    },
    {
      idx: 2,
      step: '03 / 04',
      title: 'Stage 03 石島台進場',
      desc: '粗劈花崗岩中島鎮住軸心，胡桃木茶桌與扶手椅於右前景安頓座席。',
      minP: 0.52,
      maxP: 0.84
    },
    {
      idx: 3,
      step: '04 / 04',
      title: 'Stage 04 茶器就位，亮燈',
      desc: '青瓷茶器入架、左前景黑石水缽注水，2700K 暖光收束成靜謐東方茶藝廊。',
      minP: 0.84,
      maxP: 1.01
    }
  ];

  const trackEl = document.getElementById('scrub-track');
  const canvas = document.getElementById('build-canvas');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const loadPill = document.getElementById('load-pill');
  const chapterStepEl = document.getElementById('chapter-step');
  const chapterTitleEl = document.getElementById('chapter-title');
  const chapterDescEl = document.getElementById('chapter-desc');
  const progressFillEl = document.getElementById('progress-fill');
  const tickButtons = Array.from(document.querySelectorAll('.stage-tick'));
  const rmImages = Array.from(document.querySelectorAll('.rm-stage'));
  const btnReverse = document.getElementById('btn-reverse');
  const perfProbeEl = document.getElementById('sbl-perf-probe');
  if (perfProbeEl && new URLSearchParams(window.location.search).get('perf') === '1') {
    perfProbeEl.classList.remove('sr-only');
    perfProbeEl.classList.add('perf-visible');
    perfProbeEl.removeAttribute('aria-hidden');
  }

  function syncPerfProbe() {
    if (!perfProbeEl) return;
    const nav = performance.getEntriesByType('navigation')[0];
    const f0 = performance.getEntriesByName(new URL('./assets/frames/frame-000.webp', location.href).href)[0];
    const payload = {
      ...metrics,
      navDomContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd * 10) / 10 : null,
      navLoadEventEndMs: nav ? Math.round(nav.loadEventEnd * 10) / 10 : null,
      frame0ResponseEndMs: f0 ? Math.round(f0.responseEnd * 10) / 10 : null
    };
    perfProbeEl.textContent = JSON.stringify(payload);
  }

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let isReducedMotion = reducedMotionQuery.matches;
  metrics.reducedMotion = isReducedMotion;

  let frameCount = 142;
  const frames = new Array(200).fill(null);
  const frameLoading = new Set();

  let targetProgress = 0;
  let smoothProgress = 0;
  let activeChapterIdx = -1;
  let lastDrawnFrameIdx = -1;
  let needsCanvasResize = true;
  let rafId = null;
  let lastRafTime = 0;

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function frameUrl(idx) {
    return `./assets/frames/frame-${String(idx).padStart(3, '0')}.webp`;
  }

  function computeScrollProgress() {
    const rect = trackEl.getBoundingClientRect();
    const scrollable = Math.max(1, rect.height - window.innerHeight);
    return clamp(-rect.top / scrollable, 0, 1);
  }

  function getChapterIndex(p) {
    for (let i = 0; i < CHAPTERS.length; i++) {
      if (p >= CHAPTERS[i].minP && p < CHAPTERS[i].maxP) {
        return i;
      }
    }
    return CHAPTERS.length - 1;
  }

  function updateHUD(p) {
    progressFillEl.style.transform = `scaleX(${p.toFixed(4)})`;

    const cIdx = getChapterIndex(p);
    if (cIdx !== activeChapterIdx) {
      activeChapterIdx = cIdx;
      const ch = CHAPTERS[cIdx];
      chapterStepEl.textContent = ch.step;
      chapterTitleEl.textContent = ch.title;
      chapterDescEl.textContent = ch.desc;

      rmImages.forEach((img, idx) => {
        img.classList.toggle('is-active', idx === cIdx);
      });
    }

    const tickThresholds = [0, 0.30, 0.63, 0.90];
    tickButtons.forEach((btn, idx) => {
      btn.classList.toggle('is-active', idx === cIdx);
      btn.classList.toggle('is-passed', p >= tickThresholds[idx] && idx !== cIdx);
    });
  }

  function resizeCanvasIfNeeded() {
    if (!needsCanvasResize) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    needsCanvasResize = false;
    lastDrawnFrameIdx = -1;
  }

  function findNearestLoadedFrame(desiredIdx) {
    if (frames[desiredIdx]) return desiredIdx;
    for (let offset = 1; offset < frameCount; offset++) {
      const left = desiredIdx - offset;
      const right = desiredIdx + offset;
      if (left >= 0 && frames[left]) return left;
      if (right < frameCount && frames[right]) return right;
    }
    return -1;
  }

  /**
   * Smart architectural framing:
   * - Landscape / desktop: full-bleed cover centered on the symmetrical moon gate & granite island.
   * - Portrait / narrow mobile: protects the central 72% horizontal span (x = 14%..86%) so the
   *   circular moon gate (42%..58%), full rough-granite island (31%..69%), AND flanking smoked-walnut
   *   shelving are NEVER cropped off, positioning the gallery window cleanly above the chapter HUD.
   */
  function drawFrame(idx) {
    resizeCanvasIfNeeded();
    const actualIdx = findNearestLoadedFrame(idx);
    if (actualIdx === -1) return;
    if (actualIdx !== idx) {
      metrics.fallbackDraws++;
    }
    if (actualIdx === lastDrawnFrameIdx) return;

    const img = frames[actualIdx];
    const cw = canvas.width;
    const ch = canvas.height;
    const iw = img.width || 1280;
    const ih = img.height || 720;

    ctx.fillStyle = '#0b0c0d';
    ctx.fillRect(0, 0, cw, ch);

    const viewportAspect = cw / ch;
    const imgAspect = iw / ih;

    let drawW;
    let drawH;
    let drawX;
    let drawY;

    if (viewportAspect >= 1.08) {
      // Desktop / tablet landscape: full-bleed cover
      if (viewportAspect > imgAspect) {
        drawW = cw;
        drawH = cw / imgAspect;
      } else {
        drawH = ch;
        drawW = ch * imgAspect;
      }
      drawX = (cw - drawW) * 0.5;
      drawY = (ch - drawH) * 0.5;
    } else {
      // Portrait mobile: guarantee central 56% of the 16:9 width is visible (moon gate 42..58% + full island 31..69% + flanking shelves)
      const protectedSpan = viewportAspect < 0.62 ? 0.56 : 0.72;
      drawW = cw / protectedSpan;
      drawH = drawW / imgAspect;
      // Ensure image fits comfortably above the bottom chapter card + timeline without vertical overlap
      const maxPortraitH = ch * 0.58;
      if (drawH > maxPortraitH) {
        drawH = maxPortraitH;
        drawW = drawH * imgAspect;
      }
      drawX = (cw - drawW) * 0.5;
      // Position centered in the upper-middle gallery zone (below top badge, above chapter card)
      const topSafeOffset = ch * 0.085;
      const availableZone = ch * 0.64 - topSafeOffset;
      drawY = topSafeOffset + Math.max(0, (availableZone - drawH) * 0.42);
    }

    ctx.drawImage(img, drawX, drawY, drawW, drawH);

    // Subtle feathered top & bottom blend on portrait layout so edges melt seamlessly into obsidian
    if (viewportAspect < 1.08) {
      const feather = Math.max(18, drawH * 0.11);
      const topGrad = ctx.createLinearGradient(0, drawY, 0, drawY + feather);
      topGrad.addColorStop(0, '#0b0c0d');
      topGrad.addColorStop(1, 'rgba(11, 12, 13, 0)');
      ctx.fillStyle = topGrad;
      ctx.fillRect(0, drawY - 2, cw, feather + 2);

      const botGrad = ctx.createLinearGradient(0, drawY + drawH - feather, 0, drawY + drawH);
      botGrad.addColorStop(0, 'rgba(11, 12, 13, 0)');
      botGrad.addColorStop(1, '#0b0c0d');
      ctx.fillStyle = botGrad;
      ctx.fillRect(0, drawY + drawH - feather, cw, feather + 2);
    }

    lastDrawnFrameIdx = actualIdx;
    metrics.drawCount++;

    if (metrics.firstFramePaintedMs === null) {
      metrics.firstFramePaintedMs = Math.round((performance.now() - t0) * 10) / 10;
      syncPerfProbe();
    }
  }

  function tick(now) {
    if (lastRafTime > 0) {
      const dt = now - lastRafTime;
      if (dt < 250 && dt > metrics.maxRafDeltaMs) {
        metrics.maxRafDeltaMs = Math.round(dt * 10) / 10;
      }
    }
    lastRafTime = now;

    if (isReducedMotion) {
      smoothProgress = targetProgress;
      updateHUD(smoothProgress);
      rafId = null;
      lastRafTime = 0;
      return;
    }

    const diff = targetProgress - smoothProgress;
    if (Math.abs(diff) > 0.00025) {
      smoothProgress += diff * 0.16;
    } else {
      smoothProgress = targetProgress;
    }

    updateHUD(smoothProgress);
    const frameIdx = clamp(Math.round(smoothProgress * (frameCount - 1)), 0, frameCount - 1);
    drawFrame(frameIdx);

    if (Math.abs(targetProgress - smoothProgress) > 0.00025) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = null;
      lastRafTime = 0;
      syncPerfProbe();
    }
  }

  function scheduleRender() {
    targetProgress = computeScrollProgress();
    if (rafId === null) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function loadSingleFrame(idx) {
    if (idx < 0 || idx >= frameCount || frames[idx] || frameLoading.has(idx)) {
      return Promise.resolve();
    }
    frameLoading.add(idx);

    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = frameUrl(idx);

      const finish = (ok) => {
        frameLoading.delete(idx);
        if (ok) {
          frames[idx] = img;
          metrics.loadedFrames++;
          if (loadPill) {
            if (metrics.loadedFrames >= frameCount) {
              loadPill.textContent = '';
              loadPill.classList.add('is-ready');
            } else {
              loadPill.textContent = '載入中…';
            }
          }
          // Repaint immediately if this newly loaded frame improves current display
          const wanted = clamp(Math.round(smoothProgress * (frameCount - 1)), 0, frameCount - 1);
          if (lastDrawnFrameIdx !== wanted && !isReducedMotion) {
            drawFrame(wanted);
          }
        }
        resolve();
      };

      img.onload = () => {
        if (typeof img.decode === 'function') {
          img.decode().then(() => finish(true)).catch(() => finish(true));
        } else {
          finish(true);
        }
      };
      img.onerror = () => finish(false);
    });
  }

  async function runPool(indices, concurrency) {
    let cursor = 0;
    const workers = new Array(Math.min(concurrency, indices.length)).fill(0).map(async () => {
      while (cursor < indices.length) {
        const i = indices[cursor++];
        await loadSingleFrame(i);
      }
    });
    await Promise.all(workers);
  }

  async function preloadSequence() {
    try {
      const res = await fetch('./assets/frames/manifest.json');
      if (res.ok) {
        const manifest = await res.json();
        if (manifest && Number.isInteger(manifest.frameCount) && manifest.frameCount > 0) {
          frameCount = manifest.frameCount;
          metrics.totalFrames = frameCount;
        }
      }
    } catch (_) {
      // Fallback to default 142 frames
    }

    targetProgress = computeScrollProgress();
    smoothProgress = targetProgress;
    updateHUD(smoothProgress);

    if (isReducedMotion) {
      if (loadPill) {
        loadPill.textContent = '';
        loadPill.classList.add('is-ready');
      }
      metrics.firstFramePaintedMs = Math.round((performance.now() - t0) * 10) / 10;
      return;
    }

    // Tier 1: Initial visible frame + frame 0 immediately (zero white screen)
    const initialIdx = clamp(Math.round(smoothProgress * (frameCount - 1)), 0, frameCount - 1);
    await loadSingleFrame(initialIdx);
    drawFrame(initialIdx);
    if (initialIdx !== 0) {
      await loadSingleFrame(0);
    }

    // Tier 2: Key stage milestones + stride-6 skeleton across full 0..1 timeline
    const tier2 = [47, 94, frameCount - 1];
    for (let i = 0; i < frameCount; i += 6) {
      tier2.push(i);
    }
    await runPool(tier2, 6);
    metrics.coarseReadyMs = Math.round((performance.now() - t0) * 10) / 10;
    syncPerfProbe();

    // Tier 3: All remaining frames with bounded concurrency
    const tier3 = [];
    for (let i = 0; i < frameCount; i++) {
      if (!frames[i]) tier3.push(i);
    }
    await runPool(tier3, 8);
    metrics.allFramesReadyMs = Math.round((performance.now() - t0) * 10) / 10;
    syncPerfProbe();
  }

  // Event Listeners
  window.addEventListener('scroll', scheduleRender, { passive: true });
  window.addEventListener('resize', () => {
    needsCanvasResize = true;
    scheduleRender();
  }, { passive: true });

  reducedMotionQuery.addEventListener('change', (e) => {
    isReducedMotion = e.matches;
    metrics.reducedMotion = isReducedMotion;
    if (!isReducedMotion && metrics.loadedFrames < frameCount) {
      preloadSequence();
    }
    scheduleRender();
  });

  tickButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetP = parseFloat(btn.dataset.target || '0');
      const rect = trackEl.getBoundingClientRect();
      const trackTopDoc = window.scrollY + rect.top;
      const scrollable = Math.max(1, rect.height - window.innerHeight);
      const destY = trackTopDoc + targetP * scrollable;
      window.scrollTo({
        top: destY,
        behavior: isReducedMotion ? 'auto' : 'smooth'
      });
    });
  });

  if (btnReverse) {
    btnReverse.addEventListener('click', () => {
      window.scrollTo({
        top: 0,
        behavior: isReducedMotion ? 'auto' : 'smooth'
      });
    });
  }

  preloadSequence();
})();
