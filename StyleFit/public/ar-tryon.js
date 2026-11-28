/**
 * StyleFit — AR Try-On Studio (ar.html)
 *
 * Pipeline:
 *   camera (getUserMedia) or uploaded photo
 *     -> MediaPipe Pose Landmarker (free, runs in the browser)
 *     -> shoulder / hip / knee anchors
 *     -> garment cut-out prepared from the product image (see prepareGarment)
 *     -> affine-aligned garment drawn on #ar-composite-canvas
 *   The canvas is the single render surface, so a capture is exactly what the user sees.
 *
 * Depends on script.js (STYLEFIT_PRODUCTS, getProductById, getCurrentUser, showToast).
 *
 * Optional self-hosting (e.g. offline demos): define before this script
 *   window.STYLEFIT_AR_CONFIG = { mediapipeBase: 'vendor/tasks-vision', poseModel: 'vendor/pose_landmarker_lite.task' };
 * Optional transparent garment assets: add `arImage: 'assets/ar/<id>.png'` to a product in script.js.
 */
(function () {
  'use strict';

  const MP_VERSION = '0.10.21';
  const AR_CONFIG = window.STYLEFIT_AR_CONFIG || {};
  const MP_BASES = AR_CONFIG.mediapipeBase
    ? [AR_CONFIG.mediapipeBase]
    : [
        `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`,
        `https://unpkg.com/@mediapipe/tasks-vision@${MP_VERSION}`
      ];
  const POSE_MODEL_URL = AR_CONFIG.poseModel ||
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
  const TRACKER_TIMEOUT_MS = 25000;

  // MediaPipe Pose landmark indices
  const LM = {
    NOSE: 0, L_EYE: 2, R_EYE: 5, MOUTH_L: 9, MOUTH_R: 10,
    L_SHOULDER: 11, R_SHOULDER: 12, L_HIP: 23, R_HIP: 24,
    L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28
  };
  const VIS_MIN = 0.5;

  /*
   * Category-specific placement.
   * Upper garments are anchored to the shoulders (+ hips); lower garments to the hips (+ knees).
   * `top`/`bottom` are cut levels along the body axis of the product photo:
   *   upper frame: 0 = shoulder line, 1 = hip line, ~2 = knees, ~3 = ankles
   *   lower frame: 0 = hip line, 1 = knee line, ~2 = ankles
   */
  const CATEGORY_PROFILES = {
    'Tops':          { frame: 'upper', top: -0.12, bottom: 1.3 },
    'Dresses':       { frame: 'upper', top: -0.12, bottom: 2.5 },
    'Outerwear':     { frame: 'upper', top: -0.12, bottom: 2.3 },
    'Skirts':        { frame: 'lower', top: -0.22, bottom: 1.6 },
    'Pants & Jeans': { frame: 'lower', top: -0.22, bottom: 2.08 }
  };
  const SILHOUETTE_LENGTH = {
    'slim-contour': 1.25, 'boxy-drape': 1.3, 'cozy-knit': 1.35,
    'boxy-jacket': 1.05, 'trench-outer': 2.4, 'cocoon-wrap': 2.3,
    'drape-fluid': 2.55, 'tiered-relaxed': 2.4, 'tailored-wrap': 2.4,
    'bias-midi': 1.6, 'pleated-maxi': 1.95, 'column-skirt': 1.35,
    'wide-leg': 2.08, 'straight-denim': 2.08, 'tapered-trouser': 2.05
  };

  function getProfile(product) {
    const base = CATEGORY_PROFILES[product.category] || CATEGORY_PROFILES['Tops'];
    const len = SILHOUETTE_LENGTH[product.arSilhouette];
    return Object.assign({}, base, len ? { bottom: len } : {});
  }

  // The catalogue is loaded from the server by script.js; wait for it before building the studio.
  document.addEventListener('DOMContentLoaded', () => {
    (window.StyleFitCatalogReady || Promise.resolve()).then(initARTryOn);
  });

  function initARTryOn() {
    if (!document.querySelector('.atelier-dressing-suite')) return;
    if (typeof STYLEFIT_PRODUCTS === 'undefined') {
      console.error('AR Try-On: script.js (product catalog) must load before ar-tryon.js');
      return;
    }
    if (!STYLEFIT_PRODUCTS.length) {
      const name = document.getElementById('ar-current-garment-name');
      if (name) name.textContent = 'Catalogue unavailable';
      showToast('The product catalogue could not be loaded, so there is nothing to try on yet.');
      return;
    }

    /* ---------------------------------------------------------------- Elements */
    const $ = (id) => document.getElementById(id);
    const video = $('ar-live-video');
    const canvas = $('ar-composite-canvas');
    const ctx = canvas.getContext('2d');
    const garmentOverlay = $('garment-ar-overlay');
    const garmentOverlayImg = $('garment-overlay-img');
    const detectionPill = $('body-detection-pill');
    const detectionDot = $('detection-dot');
    const detectionText = $('body-detection-text');
    const statusPill = $('ar-scan-status-pill');
    const statusText = $('ar-scan-status-text');
    const reticle = $('ar-target-reticle');
    const modeTag = $('viewfinder-mode-tag');
    const telemetryStatus = $('telemetry-status');
    const telemetryRegion = $('telemetry-region');
    const telemetryScore = $('telemetry-score');
    const alertBox = $('webcam-permission-alert');
    const alertTitle = $('webcam-permission-title');
    const alertMessage = $('webcam-permission-message');
    const cameraCta = $('ar-camera-cta');
    const cameraCtaText = $('ar-camera-cta-text');
    const garmentList = $('ar-garment-list');
    const scaleSlider = $('slider-garment-scale');
    const ySlider = $('slider-garment-y');
    const xSlider = $('slider-garment-x');
    const opacitySlider = $('slider-garment-opacity');
    const zoomBtn = $('btn-ar-zoom');
    const compareBtn = $('btn-ar-compare');
    const modeWebcamBtn = $('btn-mode-webcam');
    const modeUploadBtn = $('btn-mode-upload');
    const startButtons = [$('btn-ar-start-camera'), $('btn-request-cam-perm'), $('btn-launch-sim-camera')].filter(Boolean);
    const stopButtons = [$('btn-ar-stop-camera'), $('btn-toggle-camera-source')].filter(Boolean);
    const captureButtons = [$('btn-ar-shutter'), $('btn-ar-capture-tryon')].filter(Boolean);
    const photoInput = $('ar-photo-input');
    const dropzone = $('ar-upload-dropzone');
    const presetCards = document.querySelectorAll('.preset-model-card');

    const CW = canvas.width;
    const CH = canvas.height;

    /* ---------------------------------------------------------------- State */
    const state = {
      mode: 'webcam',            // 'webcam' | 'upload'
      product: null,
      garment: null,             // prepared garment for state.product
      garmentLoadId: 0,
      stream: null,
      cameraStarting: null,      // promise while getUserMedia is pending
      rafId: null,
      lastVideoTime: -1,
      lastDetectTs: 0,
      pose: null,                // latest landmarks (normalized to the source frame)
      poseSeenAt: 0,
      smooth: null,              // smoothed anchor points in canvas space
      trackingState: 'idle',
      mirror: true,
      zoomLevels: [1, 1.25, 1.5],
      zoomIdx: 0,
      scale: 1,
      sizeMul: 1,
      offsetX: 0,
      offsetY: 0,
      opacity: 0.95,
      compareBefore: false,
      photo: null,               // {img, pose} for upload mode
      photoSrc: document.querySelector('.preset-model-card.active')?.getAttribute('data-model-src') || null,
      photoLoadId: 0
    };

    /* ---------------------------------------------------------------- Body tracker (MediaPipe) */
    const tracker = {
      vision: null, video: null, image: null, error: null,
      ready: null // promise resolving to true/false
    };

    function withTimeout(promise, ms, label) {
      return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms))
      ]);
    }

    async function createLandmarker(PoseLandmarker, fileset, runningMode, withMasks) {
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate },
        runningMode,
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputSegmentationMasks: withMasks
      });
      try {
        return await PoseLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch (gpuErr) {
        console.warn('AR Try-On: GPU delegate unavailable, using CPU.', gpuErr);
        return PoseLandmarker.createFromOptions(fileset, opts('CPU'));
      }
    }

    function loadTracker() {
      if (tracker.ready) return tracker.ready;
      tracker.ready = (async () => {
        let lastErr = null;
        for (const base of MP_BASES) {
          try {
            const mod = await withTimeout(import(`${base}/vision_bundle.mjs`), TRACKER_TIMEOUT_MS, 'MediaPipe download');
            const fileset = await mod.FilesetResolver.forVisionTasks(`${base}/wasm`);
            tracker.video = await withTimeout(createLandmarker(mod.PoseLandmarker, fileset, 'VIDEO', false), TRACKER_TIMEOUT_MS, 'Pose model');
            tracker.image = await withTimeout(createLandmarker(mod.PoseLandmarker, fileset, 'IMAGE', true), TRACKER_TIMEOUT_MS, 'Pose model');
            return true;
          } catch (err) {
            lastErr = err;
            console.warn(`AR Try-On: could not load MediaPipe from ${base}`, err);
          }
        }
        tracker.error = lastErr;
        return false;
      })();
      return tracker.ready;
    }

    function landmarksFrom(result) {
      return result && result.landmarks && result.landmarks[0] ? result.landmarks[0] : null;
    }

    /* ---------------------------------------------------------------- Geometry helpers */
    const P = (x, y) => ({ x, y });
    const add = (a, b) => P(a.x + b.x, a.y + b.y);
    const sub = (a, b) => P(a.x - b.x, a.y - b.y);
    const mul = (a, k) => P(a.x * k, a.y * k);
    const mid = (a, b) => P((a.x + b.x) / 2, (a.y + b.y) / 2);
    const len = (a) => Math.hypot(a.x, a.y);
    const dot = (a, b) => a.x * b.x + a.y * b.y;
    const perp = (a) => P(-a.y, a.x);
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

    function visible(lms, ...idx) {
      return idx.every((i) => lms[i] && (lms[i].visibility ?? 1) >= VIS_MIN &&
        lms[i].x > -0.05 && lms[i].x < 1.05 && lms[i].y > -0.05 && lms[i].y < 1.05);
    }

    // Express C relative to the A-B segment: C = mid + alpha*u + beta*n, u = B - A, n = perp(u)
    function relativeCoords(A, B, C) {
      const u = sub(B, A); const n = perp(u); const m = mid(A, B); const d = sub(C, m);
      const uu = dot(u, u) || 1;
      return { alpha: dot(d, u) / uu, beta: dot(d, n) / uu };
    }

    // Place C on the user's body using the garment's own proportions. `awayFrom` is a point
    // on the opposite side of the body (head for upper garments, shoulders for lower ones).
    function estimateThird(A, B, rel, awayFrom) {
      const u = sub(B, A); const m = mid(A, B);
      let n = perp(u);
      let C = add(m, add(mul(u, rel.alpha), mul(n, rel.beta)));
      const towardsC = sub(C, m);
      const wrongSide = awayFrom
        ? dot(towardsC, sub(awayFrom, m)) > 0
        : towardsC.y < 0; // without a reference point assume gravity: garment hangs down
      if (wrongSide) C = add(m, add(mul(u, rel.alpha), mul(n, -rel.beta)));
      return C;
    }

    // Solve the affine transform that maps triangle p onto triangle q.
    function affineFrom3(p, q) {
      const [p1, p2, p3] = p;
      const det = p1.x * (p2.y - p3.y) - p2.x * (p1.y - p3.y) + p3.x * (p1.y - p2.y);
      if (Math.abs(det) < 1e-6) return null;
      const solve = (r1, r2, r3) => ({
        a: (r1 * (p2.y - p3.y) - r2 * (p1.y - p3.y) + r3 * (p1.y - p2.y)) / det,
        b: (p1.x * (r2 - r3) - p2.x * (r1 - r3) + p3.x * (r1 - r2)) / det,
        c: (p1.x * (p2.y * r3 - p3.y * r2) - p2.x * (p1.y * r3 - p3.y * r1) + p3.x * (p1.y * r2 - p2.y * r1)) / det
      });
      const X = solve(q[0].x, q[1].x, q[2].x);
      const Y = solve(q[0].y, q[1].y, q[2].y);
      return { a: X.a, b: Y.a, c: X.b, d: Y.b, e: X.c, f: Y.c };
    }

    /* ---------------------------------------------------------------- Image helpers */
    function loadImage(src) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => resolve({ img, corsOk: true });
        img.onerror = () => {
          // Retry without CORS so we can at least show it (the canvas becomes non-exportable).
          const plain = new Image();
          plain.onload = () => resolve({ img: plain, corsOk: false });
          plain.onerror = () => reject(new Error(`Could not load image ${src}`));
          plain.src = src;
        };
        img.src = src;
      });
    }

    function rgbToYCbCr(r, g, b) {
      return [
        0.299 * r + 0.587 * g + 0.114 * b,
        128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
        128 + 0.5 * r - 0.418688 * g - 0.081312 * b
      ];
    }

    // Colour distance in YCbCr with chroma weighted over brightness (shading changes Y most).
    function colorDist(p, q) {
      return Math.hypot(p.cb - q.cb, p.cr - q.cr, (p.y - q.y) * 0.3);
    }

    // Lighting changes brightness far more than hue, so limb tests compare chroma only.
    function chromaDist(p, q) {
      return Math.hypot(p.cb - q.cb, p.cr - q.cr);
    }

    function median(arr) {
      if (!arr.length) return 0;
      const s = Float32Array.from(arr).sort();
      return s[s.length >> 1];
    }

    // Median YCbCr colour of masked pixels in a box
    function sampleColor(data, w, h, mask, cx, cy, half, minMask) {
      const ys = [], cbs = [], crs = [];
      const x0 = Math.max(0, Math.floor(cx - half)), x1 = Math.min(w - 1, Math.ceil(cx + half));
      const y0 = Math.max(0, Math.floor(cy - half)), y1 = Math.min(h - 1, Math.ceil(cy + half));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x;
          if (mask && mask[i] < minMask) continue;
          const [Y, Cb, Cr] = rgbToYCbCr(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
          ys.push(Y); cbs.push(Cb); crs.push(Cr);
        }
      }
      if (ys.length < 30) return null;
      return { y: median(ys), cb: median(cbs), cr: median(crs) };
    }

    function alphaBounds(data, w, h) {
      let minX = w, minY = h, maxX = -1, maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3] > 12) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
    }

    function rowExtent(data, w, y) {
      let lo = -1, hi = -1;
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 40) { if (lo < 0) lo = x; hi = x; }
      }
      return lo < 0 ? 0 : hi - lo + 1;
    }

    /* ---------------------------------------------------------------- Garment preparation */
    const garmentCache = new Map();

    function prepareGarment(product) {
      if (!garmentCache.has(product.id)) {
        const job = buildGarment(product).catch((err) => {
          garmentCache.delete(product.id);
          throw err;
        });
        garmentCache.set(product.id, job);
      }
      return garmentCache.get(product.id);
    }

    async function buildGarment(product) {
      const profile = getProfile(product);
      const src = product.arImage || product.image;
      const { img, corsOk } = await loadImage(src);

      const scale = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const work = document.createElement('canvas');
      work.width = w; work.height = h;
      const wctx = work.getContext('2d', { willReadFrequently: true });
      wctx.drawImage(img, 0, 0, w, h);

      if (!corsOk) {
        // Pixels are unreadable: show the photo as a soft-edged card and say so.
        const card = featheredCard(work);
        return finishGarment(card, fallbackAnchors(null, card.width, card.height, profile), 'photo-card', profile, false);
      }

      const imageData = wctx.getImageData(0, 0, w, h);

      if (product.arImage) {
        // Transparent asset supplied: use its alpha as-is.
        return finishGarment(work, null, 'asset', profile, true, imageData);
      }

      // 1) Preferred: the product photo shows a model wearing the garment.
      //    Find the model's pose + person mask, keep the garment band, drop head/skin/background.
      let poseCut = null;
      if (await loadTracker()) {
        try {
          poseCut = cutoutWithPose(work, imageData, profile);
        } catch (err) {
          console.warn('AR Try-On: pose cut-out failed for', product.id, err);
        }
      }
      if (poseCut) {
        wctx.putImageData(poseCut.imageData, 0, 0);
        return finishGarment(work, poseCut.anchors, 'pose-cutout', profile, true);
      }

      // 2) Fallback: plain/studio background -> key it out from the image border.
      if (keyOutBackground(imageData, w, h)) {
        wctx.putImageData(imageData, 0, 0);
        return finishGarment(work, null, 'keyed', profile, true, imageData);
      }

      // 3) Busy background and no model detected: soft-edged photo card.
      const card = featheredCard(work);
      return finishGarment(card, fallbackAnchors(null, card.width, card.height, profile), 'photo-card', profile, true);
    }

    function cutoutWithPose(work, imageData, profile) {
      const w = work.width, h = work.height;
      const result = tracker.image.detect(work);
      const lms = landmarksFrom(result);
      const maskObj = result.segmentationMasks && result.segmentationMasks[0];
      if (!lms || !maskObj) { if (maskObj) maskObj.close(); return null; }
      const mask = maskObj.getAsFloat32Array().slice();
      const mw = maskObj.width, mh = maskObj.height;
      maskObj.close();
      if (mw !== w || mh !== h) return null;

      const px = (i) => P(lms[i].x * w, lms[i].y * h);
      let A, B, C, cEstimated = false, origin, axisEnd;
      let levelMap = (t) => t;

      if (profile.frame === 'upper') {
        if (!visible(lms, LM.L_SHOULDER, LM.R_SHOULDER)) return null;
        A = px(LM.L_SHOULDER); B = px(LM.R_SHOULDER);
        if (visible(lms, LM.L_HIP, LM.R_HIP)) {
          C = mid(px(LM.L_HIP), px(LM.R_HIP));
        } else {
          C = add(mid(A, B), P(0, len(sub(B, A)) * 1.45)); cEstimated = true;
        }
        origin = mid(A, B); axisEnd = C;
        // Remap nominal knee (2) / ankle (3) levels to this photo's real proportions.
        const axis = sub(axisEnd, origin); const L2 = dot(axis, axis);
        const lvl = (p) => dot(sub(p, origin), axis) / L2;
        const knee = visible(lms, LM.L_KNEE, LM.R_KNEE) ? lvl(mid(px(LM.L_KNEE), px(LM.R_KNEE))) : 2;
        const ankle = visible(lms, LM.L_ANKLE, LM.R_ANKLE) ? lvl(mid(px(LM.L_ANKLE), px(LM.R_ANKLE))) : knee + 1;
        levelMap = (t) => (t <= 1 ? t : t <= 2 ? 1 + (t - 1) * (knee - 1) : knee + (t - 2) * (ankle - knee));
      } else {
        if (!visible(lms, LM.L_HIP, LM.R_HIP)) return null;
        A = px(LM.L_HIP); B = px(LM.R_HIP);
        if (visible(lms, LM.L_KNEE, LM.R_KNEE)) {
          C = mid(px(LM.L_KNEE), px(LM.R_KNEE));
        } else {
          C = add(mid(A, B), P(0, len(sub(B, A)) * 2.2)); cEstimated = true;
        }
        origin = mid(A, B); axisEnd = C;
        const axis = sub(axisEnd, origin); const L2 = dot(axis, axis);
        const ankle = visible(lms, LM.L_ANKLE, LM.R_ANKLE)
          ? dot(sub(mid(px(LM.L_ANKLE), px(LM.R_ANKLE)), origin), axis) / L2 : 2;
        levelMap = (t) => (t <= 1 ? t : 1 + (t - 1) * (ankle - 1));
      }

      const axis = sub(axisEnd, origin);
      const L2 = dot(axis, axis);
      if (L2 < 100) return null;
      const topT = levelMap(profile.top);
      const bottomT = levelMap(profile.bottom);
      const feather = 0.035;

      const data = imageData.data;

      // Skin model from the model's face, used to drop visible neck/arms/legs.
      let skin = null, fabric = null;
      if (visible(lms, LM.NOSE, LM.MOUTH_L, LM.MOUTH_R, LM.L_EYE, LM.R_EYE)) {
        const eyeDist = len(sub(px(LM.L_EYE), px(LM.R_EYE)));
        const c = mid(px(LM.NOSE), mid(px(LM.MOUTH_L), px(LM.MOUTH_R)));
        skin = sampleColor(data, w, h, mask, c.x, c.y, Math.max(4, eyeDist * 0.35), 0.6);
      }
      if (skin) {
        // Torso-centre fabric colour: if it is close to the skin tone, skin removal would eat the garment.
        const centre = add(origin, mul(axis, profile.frame === 'upper' ? 0.5 : 0.4));
        fabric = sampleColor(data, w, h, mask, centre.x, centre.y, len(sub(B, A)) * 0.15, 0.6);
        if (!fabric || colorDist(fabric, skin) < 16) skin = null;
      }

      // Bare arms/legs of the model: a limb is "bare" when the middle of the segment has the skin's hue.
      // Inside a bare limb's capsule everything that is not clearly fabric is dropped.
      const bareLimbs = [];
      if (skin) {
        const bodyScale = visible(lms, LM.L_SHOULDER, LM.R_SHOULDER)
          ? len(sub(px(LM.L_SHOULDER), px(LM.R_SHOULDER))) : len(sub(B, A)) * 1.6;
        const LIMBS = [ // [from, to, radius (x shoulder width), start along segment]
          [11, 13, 0.24, 0.3], [13, 15, 0.22, 0], [15, 19, 0.22, 0], [12, 14, 0.24, 0.3], [14, 16, 0.22, 0], [16, 20, 0.22, 0],
          [23, 25, 0.26, 0.35], [25, 27, 0.24, 0], [24, 26, 0.26, 0.35], [26, 28, 0.24, 0]
        ];
        LIMBS.forEach(([i, j, r, start]) => {
          if (!visible(lms, i, j)) return;
          const p = px(i), q = px(j);
          const c = mid(p, q);
          const sample = sampleColor(data, w, h, mask, c.x, c.y, Math.max(3, r * bodyScale * 0.35), 0.5);
          if (sample && chromaDist(sample, skin) < chromaDist(sample, fabric)) {
            bareLimbs.push({ p: add(p, mul(sub(q, p), start)), q, r: r * bodyScale });
          }
        });
      }
      const inBareLimb = (x, y) => bareLimbs.some(({ p, q, r }) => {
        const d = sub(q, p); const L = dot(d, d) || 1;
        const t = clamp(((x - p.x) * d.x + (y - p.y) * d.y) / L, 0, 1);
        return Math.hypot(x - (p.x + d.x * t), y - (p.y + d.y * t)) < r;
      });
      const strictSkin = skin && colorDist(fabric, skin) > 30;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const t = ((x - origin.x) * axis.x + (y - origin.y) * axis.y) / L2;
          let a = smoothstep(topT - feather, topT + feather, t) * (1 - smoothstep(bottomT - feather, bottomT + feather, t));
          if (a > 0) a *= clamp((mask[i] - 0.45) / 0.3, 0, 1);
          if (a > 0 && skin) {
            const [Y, Cb, Cr] = rgbToYCbCr(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
            const c = { y: Y, cb: Cb, cr: Cr };
            if (bareLimbs.length && inBareLimb(x, y)) {
              // Keep only pixels that are clearly fabric and well inside the person mask (drops edge halos).
              const dS = chromaDist(c, skin), dF = chromaDist(c, fabric);
              a *= smoothstep(0.62, 0.75, dS / ((dS + dF) || 1)) * (1 - smoothstep(7, 11, dF)) * clamp((mask[i] - 0.75) / 0.15, 0, 1);
            } else if (strictSkin && Y > skin.y * 0.4 && Y < skin.y * 1.6) {
              a *= smoothstep(6, 11, Math.hypot(Cb - skin.cb, Cr - skin.cr));
            }
          }
          data[i * 4 + 3] = Math.round(a * 255);
        }
      }
      removeSmallFragments(data, w, h);
      return { imageData, anchors: { A, B, C, cEstimated } };
    }

    // Drop leftover slivers (edges of removed arms, stray background) that are not attached to the garment.
    function removeSmallFragments(data, w, h) {
      const label = new Int32Array(w * h).fill(-1);
      const sizes = [];
      const stack = [];
      for (let start = 0; start < w * h; start++) {
        if (label[start] !== -1 || data[start * 4 + 3] < 40) continue;
        const id = sizes.length;
        let size = 0;
        stack.push(start);
        label[start] = id;
        while (stack.length) {
          const i = stack.pop();
          size++;
          const x = i % w;
          const nbrs = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
          for (const n of nbrs) {
            if (n < 0 || n >= w * h || label[n] !== -1 || data[n * 4 + 3] < 40) continue;
            label[n] = id;
            stack.push(n);
          }
        }
        sizes.push(size);
      }
      if (sizes.length < 2) return;
      const keep = Math.max(...sizes) * 0.08;
      for (let i = 0; i < w * h; i++) {
        const id = label[i];
        if (id >= 0 && sizes[id] < keep) data[i * 4 + 3] = 0;
        else if (id < 0 && data[i * 4 + 3] < 40) data[i * 4 + 3] = 0;
      }
    }

    // Flood-fill the background from the image border when it is a plain colour.
    function keyOutBackground(imageData, w, h) {
      const data = imageData.data;
      const border = [];
      const step = Math.max(1, Math.floor((w + h) / 400));
      for (let x = 0; x < w; x += step) { border.push(x, (h - 1) * w + x); }
      for (let y = 0; y < h; y += step) { border.push(y * w, y * w + w - 1); }
      const rs = [], gs = [], bs = [];
      border.forEach((i) => { rs.push(data[i * 4]); gs.push(data[i * 4 + 1]); bs.push(data[i * 4 + 2]); });
      const bg = [median(rs), median(gs), median(bs)];
      const dists = border.map((i) => Math.hypot(data[i * 4] - bg[0], data[i * 4 + 1] - bg[1], data[i * 4 + 2] - bg[2]));
      const spread = median(dists);
      const plainShare = dists.filter((d) => d < 30).length / dists.length;
      if (spread > 18 || plainShare < 0.7) return false; // busy background

      const tol = 30 + spread * 2;
      const seen = new Uint8Array(w * h);
      const stack = [];
      border.forEach((i) => stack.push(i));
      while (stack.length) {
        const i = stack.pop();
        if (seen[i]) continue;
        seen[i] = 1;
        const d = Math.hypot(data[i * 4] - bg[0], data[i * 4 + 1] - bg[1], data[i * 4 + 2] - bg[2]);
        if (d > tol) continue;
        data[i * 4 + 3] = d > tol * 0.7 ? Math.round(255 * (d - tol * 0.7) / (tol * 0.3)) : 0;
        const x = i % w, y = (i / w) | 0;
        if (x > 0) stack.push(i - 1);
        if (x < w - 1) stack.push(i + 1);
        if (y > 0) stack.push(i - w);
        if (y < h - 1) stack.push(i + w);
      }
      const bounds = alphaBounds(data, w, h);
      return !!bounds && bounds.w * bounds.h < w * h * 0.97;
    }

    function featheredCard(source) {
      const c = document.createElement('canvas');
      c.width = source.width; c.height = source.height;
      const cctx = c.getContext('2d');
      cctx.drawImage(source, 0, 0);
      cctx.globalCompositeOperation = 'destination-in';
      const g = cctx.createRadialGradient(c.width / 2, c.height / 2, Math.min(c.width, c.height) * 0.3,
        c.width / 2, c.height / 2, Math.max(c.width, c.height) * 0.62);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      cctx.fillStyle = g;
      cctx.fillRect(0, 0, c.width, c.height);
      return c;
    }

    // Anchor guesses from the garment's silhouette when no model pose is available.
    // A = subject's left (image right), B = subject's right (image left), like MediaPipe on a front photo.
    function fallbackAnchors(imageData, w, h, profile) {
      const data = imageData ? imageData.data : null;
      const b = data ? (alphaBounds(data, w, h) || { x: 0, y: 0, w, h }) : { x: 0, y: 0, w, h };
      const cx = b.x + b.w / 2;
      const rowW = (fy) => data ? rowExtent(data, w, Math.round(b.y + b.h * fy)) || b.w : b.w;
      if (profile.frame === 'upper') {
        const sy = b.y + b.h * (data ? 0.05 : 0.12);
        const sw = data ? rowW(0.1) * 0.62 : b.w * 0.45;
        const hy = sy + (b.y + b.h - sy) / Math.max(1, profile.bottom);
        return { A: P(cx + sw / 2, sy), B: P(cx - sw / 2, sy), C: P(cx, hy), cEstimated: true };
      }
      const hy = b.y + b.h * 0.08;
      const hw = rowW(0.08) * 0.62;
      const ky = hy + (b.y + b.h - hy) / Math.max(1, profile.bottom);
      return { A: P(cx + hw / 2, hy), B: P(cx - hw / 2, hy), C: P(cx, ky), cEstimated: true };
    }

    // Crop to visible pixels and store anchors relative to the cropped canvas.
    function finishGarment(source, anchors, method, profile, exportable, imageData) {
      let w = source.width, h = source.height;
      if (!anchors) anchors = fallbackAnchors(imageData, w, h, profile);
      let canvasOut = source;
      let bounds = null;
      if (method !== 'photo-card' && exportable) {
        const sctx = source.getContext('2d', { willReadFrequently: true });
        bounds = alphaBounds(sctx.getImageData(0, 0, w, h).data, w, h);
      }
      if (bounds) {
        const pad = 4;
        const x = Math.max(0, bounds.x - pad), y = Math.max(0, bounds.y - pad);
        const cw = Math.min(w - x, bounds.w + pad * 2), ch = Math.min(h - y, bounds.h + pad * 2);
        canvasOut = document.createElement('canvas');
        canvasOut.width = cw; canvasOut.height = ch;
        canvasOut.getContext('2d').drawImage(source, x, y, cw, ch, 0, 0, cw, ch);
        const shift = (p) => P(p.x - x, p.y - y);
        anchors = { A: shift(anchors.A), B: shift(anchors.B), C: shift(anchors.C), cEstimated: anchors.cEstimated };
      }
      return {
        canvas: canvasOut,
        anchors,
        rel: relativeCoords(anchors.A, anchors.B, anchors.C),
        method,
        frame: profile.frame,
        exportable
      };
    }

    /* ---------------------------------------------------------------- Frame source mapping */
    function sourceSize(src) {
      if (src instanceof HTMLVideoElement) return { w: src.videoWidth, h: src.videoHeight };
      return { w: src.naturalWidth || src.width, h: src.naturalHeight || src.height };
    }

    // Cover-crop the source to the canvas aspect ratio, then apply digital zoom.
    function computeCrop(sw, sh) {
      const zoom = state.zoomLevels[state.zoomIdx];
      const ratio = CW / CH;
      let cw = sw, ch = sw / ratio;
      if (ch > sh) { ch = sh; cw = sh * ratio; }
      cw /= zoom; ch /= zoom;
      return { x: (sw - cw) / 2, y: (sh - ch) / 2, w: cw, h: ch, srcW: sw, srcH: sh };
    }

    function toCanvas(lm, crop) {
      let x = ((lm.x * crop.srcW) - crop.x) / crop.w * CW;
      const y = ((lm.y * crop.srcH) - crop.y) / crop.h * CH;
      if (state.mirror) x = CW - x;
      return P(x, y);
    }

    function drawSource(src, crop) {
      ctx.save();
      if (state.mirror) { ctx.translate(CW, 0); ctx.scale(-1, 1); }
      ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, CW, CH);
      ctx.restore();
    }

    /* ---------------------------------------------------------------- Anchors on the user */
    // Returns {A, B, C, head, cEstimated, confidence} in canvas space, or null.
    function userAnchors(lms, crop, garment) {
      const c = (i) => toCanvas(lms[i], crop);
      const conf = (...idx) => idx.reduce((s, i) => s + (lms[i].visibility ?? 1), 0) / idx.length;
      if (garment.frame === 'upper') {
        if (!visible(lms, LM.L_SHOULDER, LM.R_SHOULDER)) return null;
        const A = c(LM.L_SHOULDER), B = c(LM.R_SHOULDER);
        const head = visible(lms, LM.NOSE) ? c(LM.NOSE) : null;
        let C = null, cEstimated = true;
        if (visible(lms, LM.L_HIP, LM.R_HIP)) {
          const hips = mid(c(LM.L_HIP), c(LM.R_HIP));
          const ratio = len(sub(hips, mid(A, B))) / (len(sub(B, A)) || 1);
          if (ratio > 0.7 && ratio < 3.2) { C = hips; cEstimated = false; }
        }
        if (!C) C = estimateThird(A, B, garment.rel, head);
        return { A, B, C, head, cEstimated, confidence: conf(LM.L_SHOULDER, LM.R_SHOULDER, ...(cEstimated ? [] : [LM.L_HIP, LM.R_HIP])) };
      }
      if (!visible(lms, LM.L_HIP, LM.R_HIP)) return null;
      const A = c(LM.L_HIP), B = c(LM.R_HIP);
      const shoulders = visible(lms, LM.L_SHOULDER, LM.R_SHOULDER) ? mid(c(LM.L_SHOULDER), c(LM.R_SHOULDER)) : null;
      let C = null, cEstimated = true;
      if (visible(lms, LM.L_KNEE, LM.R_KNEE)) {
        const knees = mid(c(LM.L_KNEE), c(LM.R_KNEE));
        const ratio = len(sub(knees, mid(A, B))) / (len(sub(B, A)) || 1);
        if (ratio > 1 && ratio < 5) { C = knees; cEstimated = false; }
      }
      if (!C) C = estimateThird(A, B, garment.rel, shoulders);
      return { A, B, C, head: shoulders, cEstimated, confidence: conf(LM.L_HIP, LM.R_HIP, ...(cEstimated ? [] : [LM.L_KNEE, LM.R_KNEE])) };
    }

    // Fixed placement used when body tracking is unavailable (manual alignment with the sliders).
    function defaultAnchors(garment) {
      const upper = garment.frame === 'upper';
      const y = CH * (upper ? 0.3 : 0.5);
      const half = CW * (upper ? 0.14 : 0.1);
      const A = P(CW / 2 + (state.mirror ? -half : half), y);
      const B = P(CW / 2 + (state.mirror ? half : -half), y);
      return { A, B, C: estimateThird(A, B, garment.rel, null), head: null, cEstimated: true, confidence: 0 };
    }

    // Light-weight adaptive smoothing: steady when still, responsive when moving.
    function smoothAnchors(target) {
      const keys = ['A', 'B', 'C'];
      if (!state.smooth) {
        state.smooth = {};
        keys.forEach((k) => { state.smooth[k] = Object.assign({}, target[k]); });
        return state.smooth;
      }
      const scaleRef = len(sub(target.B, target.A)) || 1;
      keys.forEach((k) => {
        const s = state.smooth[k], t = target[k];
        const speed = len(sub(t, s)) / scaleRef;
        const alpha = clamp(0.45 + speed * 3, 0.45, 0.95);
        s.x += (t.x - s.x) * alpha;
        s.y += (t.y - s.y) * alpha;
      });
      return state.smooth;
    }

    /* ---------------------------------------------------------------- Garment drawing */
    function drawGarment(garment, anchors) {
      if (!garment || state.compareBefore) return;
      const g = garment.anchors;
      const M = affineFrom3([g.A, g.B, g.C], [anchors.A, anchors.B, anchors.C]);
      if (!M) return;

      const u = sub(anchors.B, anchors.A);
      const shoulderSpan = len(u) || 1;
      const centre = mid(mid(anchors.A, anchors.B), anchors.C);
      const k = state.scale * state.sizeMul;
      const unit = CW / 400; // slider offsets were designed for a ~400px wide preview

      ctx.save();
      // Keep the face clear: clip away everything on the head side of a line just above the anchors.
      if (anchors.head && garment.frame === 'upper') {
        const m = mid(anchors.A, anchors.B);
        let toHead = sub(anchors.head, m);
        const n = perp(u);
        const nUnit = mul(n, (dot(n, toHead) > 0 ? 1 : -1) / (len(n) || 1));
        const lift = Math.min(len(toHead) * 0.55, shoulderSpan * 0.35);
        const lineP = add(m, mul(nUnit, lift));
        const dir = mul(u, 1 / shoulderSpan);
        const far = Math.max(CW, CH) * 3;
        const p1 = add(lineP, mul(dir, far)), p2 = add(lineP, mul(dir, -far));
        const back = mul(nUnit, -far);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p2.x + back.x, p2.y + back.y); ctx.lineTo(p1.x + back.x, p1.y + back.y);
        ctx.closePath();
        ctx.clip();
      }
      ctx.translate(state.offsetX * unit + centre.x, state.offsetY * unit + centre.y);
      ctx.scale(k, k);
      ctx.translate(-centre.x, -centre.y);
      ctx.transform(M.a, M.b, M.c, M.d, M.e, M.f);
      ctx.globalAlpha = state.opacity;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 14;
      ctx.drawImage(garment.canvas, 0, 0);
      ctx.restore();
    }

    function drawIdleScene() {
      const bg = ctx.createLinearGradient(0, 0, 0, CH);
      bg.addColorStop(0, '#1E1B17'); bg.addColorStop(1, '#0A0A09');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, CW, CH);
      const garment = state.garment;
      if (!garment) return;
      // Preview of the prepared cut-out, fitted inside the viewport.
      const gw = garment.canvas.width, gh = garment.canvas.height;
      const fit = Math.min((CW * 0.7) / gw, (CH * 0.62) / gh);
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.drawImage(garment.canvas, (CW - gw * fit) / 2, CH * 0.08, gw * fit, gh * fit);
      ctx.restore();
    }

    /* ---------------------------------------------------------------- Status UI */
    const TRACKING_TEXT = {
      'idle': 'Waiting for camera',
      'starting': 'Starting camera...',
      'loading': 'Loading body tracker...',
      'detecting': 'Detecting body...',
      'detected': 'Body detected',
      'lost': 'No body detected',
      'no-tracker': 'Body tracking unavailable',
      'error': 'Camera unavailable',
      'photo-wait': 'Choose or upload a photo',
      'photo-analysing': 'Analysing photo...',
      'photo-detected': 'Body detected in photo',
      'photo-none': 'No body detected in photo'
    };

    function setTracking(stateName, detail) {
      const changed = state.trackingState !== stateName || detail !== state.trackingDetail;
      state.trackingState = stateName;
      state.trackingDetail = detail;
      if (!changed) return;
      const good = stateName === 'detected' || stateName === 'photo-detected';
      const text = TRACKING_TEXT[stateName] + (detail ? ` • ${detail}` : '');
      if (detectionPill) detectionPill.className = `body-detection-pill ${good ? 'locked' : 'searching'}`;
      if (detectionDot) detectionDot.className = `detection-dot ${good ? 'locked' : 'searching'}`;
      if (detectionText) detectionText.textContent = text;
      if (telemetryStatus) {
        telemetryStatus.textContent = TRACKING_TEXT[stateName];
        telemetryStatus.className = `telemetry-value${good ? ' active' : ''}`;
      }
      if (reticle) {
        const showGuide = stateName === 'detecting' || stateName === 'lost';
        reticle.style.display = showGuide ? 'block' : 'none';
      }
    }

    function setTelemetry(anchors) {
      if (!telemetryRegion || !telemetryScore) return;
      if (!anchors) { telemetryRegion.textContent = '—'; telemetryScore.textContent = '—'; return; }
      const upper = state.garment && state.garment.frame === 'upper';
      telemetryRegion.textContent = upper
        ? `Shoulders ✓ · Hips ${anchors.cEstimated ? 'estimated' : '✓'}`
        : `Hips ✓ · Knees ${anchors.cEstimated ? 'estimated' : '✓'}`;
      telemetryScore.textContent = anchors.confidence ? `${Math.round(anchors.confidence * 100)}%` : 'manual';
    }

    function showStatus(text) {
      if (!statusPill) return;
      if (text) {
        statusText.textContent = text;
        statusPill.style.display = 'inline-flex';
      } else {
        statusPill.style.display = 'none';
      }
    }

    function setModeTag(text, live) {
      if (!modeTag) return;
      modeTag.textContent = text;
      modeTag.className = `viewfinder-tag${live ? ' live-badge' : ''}`;
    }

    function cameraRunning() { return !!state.stream; }

    function refreshControls() {
      const live = cameraRunning();
      const webcam = state.mode === 'webcam';
      const canCapture = webcam ? live : !!state.photo;
      startButtons.forEach((b) => { if (b.id !== 'btn-launch-sim-camera') b.disabled = live || !!state.cameraStarting; });
      stopButtons.forEach((b) => { b.disabled = !live; });
      captureButtons.forEach((b) => { b.disabled = !canCapture; });
      if (cameraCta) cameraCta.style.display = webcam && !live ? 'flex' : 'none';
      if (garmentOverlay) {
        // The DOM preview is only shown until the cut-out is ready (idle webcam view).
        garmentOverlay.style.display = webcam && !live && !state.garment ? 'flex' : 'none';
      }
    }

    function hideCameraAlert() { if (alertBox) alertBox.style.display = 'none'; }

    function showCameraAlert(title, message) {
      if (!alertBox) return;
      alertTitle.textContent = title;
      alertMessage.innerHTML = message;
      alertBox.style.display = 'block';
    }

    /* ---------------------------------------------------------------- Camera */
    function describeCameraError(err) {
      const name = err && err.name;
      const hint = 'Webcam access needs a secure page: open the site from <code>http://localhost</code> or <code>https://</code>. Opening the HTML file directly (<code>file://</code>) is blocked by some browsers.';
      switch (name) {
        case 'NotAllowedError':
        case 'PermissionDeniedError':
          return ['Camera permission was denied',
            'Allow camera access from the camera / lock icon in the address bar, then press <strong>Retry Camera</strong>. ' +
            (window.isSecureContext ? '' : hint)];
        case 'NotFoundError':
        case 'DevicesNotFoundError':
          return ['No camera found', 'No webcam is connected or enabled on this device. Connect one and retry, or use a photo instead.'];
        case 'NotReadableError':
        case 'TrackStartError':
        case 'AbortError':
          return ['Camera is busy', 'Another app or browser tab may be using the camera. Close it and press <strong>Retry Camera</strong>.'];
        case 'OverconstrainedError':
          return ['Camera settings not supported', 'Your camera could not provide a usable video mode. Press <strong>Retry Camera</strong>.'];
        case 'SecurityError':
        case 'InsecureContext':
          return ['Camera blocked on this page', hint];
        case 'NoMediaDevices':
          return ['Camera API not available', 'This browser does not expose the camera API on this page. ' + hint];
        default:
          return ['Camera could not start', `${(err && err.message) || 'Unknown error'}. ${hint}`];
      }
    }

    async function startCamera() {
      if (state.stream) return;
      if (state.cameraStarting) return state.cameraStarting;
      if (state.mode !== 'webcam') switchMode('webcam');

      hideCameraAlert();
      setTracking('starting');
      setModeTag('○ STARTING CAMERA', false);
      if (cameraCtaText) cameraCtaText.textContent = 'Waiting for camera permission...';

      state.cameraStarting = (async () => {
        refreshControls();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          const e = new Error('mediaDevices unavailable');
          e.name = window.isSecureContext === false ? 'InsecureContext' : 'NoMediaDevices';
          throw e;
        }
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false
          });
        } catch (err) {
          if (err && err.name === 'OverconstrainedError') {
            return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          }
          throw err;
        }
      })();

      try {
        const stream = await state.cameraStarting;
        if (state.mode !== 'webcam') { stream.getTracks().forEach((t) => t.stop()); return; }
        state.stream = stream;
        video.srcObject = stream;
        await video.play();
        if (!video.videoWidth) {
          await new Promise((resolve) => video.addEventListener('loadedmetadata', resolve, { once: true }));
        }
        stream.getVideoTracks().forEach((track) => track.addEventListener('ended', () => {
          stopCamera();
          showCameraAlert('Camera disconnected', 'The camera stopped sending video. Press <strong>Retry Camera</strong> to reconnect.');
        }));
        state.smooth = null;
        state.pose = null;
        state.lastVideoTime = -1;
        setModeTag('● LIVE CAMERA', true);
        if (cameraCtaText) cameraCtaText.textContent = '';
        setTracking(tracker.video ? 'detecting' : 'loading');
        startLoop();
        showToast('Camera started. Step back so your shoulders and hips are visible.');
      } catch (err) {
        console.warn('AR Try-On: camera error', err);
        const [title, message] = describeCameraError(err);
        showCameraAlert(title, message);
        setTracking('error', title);
        setModeTag('○ CAMERA OFF', false);
        if (cameraCtaText) cameraCtaText.textContent = title + '. See the details below the viewer.';
        stopCamera(true);
      } finally {
        state.cameraStarting = null;
        refreshControls();
      }
    }

    function stopCamera(keepStatus) {
      stopLoop();
      if (state.stream) {
        state.stream.getTracks().forEach((t) => t.stop());
        state.stream = null;
      }
      if (video) {
        video.pause();
        video.srcObject = null;
      }
      state.pose = null;
      state.smooth = null;
      if (!keepStatus) {
        setTracking('idle');
        setModeTag('○ CAMERA OFF', false);
        setTelemetry(null);
        if (cameraCtaText) cameraCtaText.textContent = 'Stand 1.5–2 m (5–6 ft) from the camera so your shoulders and hips are in view.';
      }
      refreshControls();
      if (state.mode === 'webcam') renderIdle();
    }

    /* ---------------------------------------------------------------- Live render loop */
    function startLoop() {
      stopLoop();
      const tick = () => {
        state.rafId = requestAnimationFrame(tick);
        renderLiveFrame();
      };
      state.rafId = requestAnimationFrame(tick);
    }

    function stopLoop() {
      if (state.rafId) cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }

    function renderLiveFrame() {
      if (!state.stream || video.readyState < 2 || !video.videoWidth) return;
      const crop = computeCrop(video.videoWidth, video.videoHeight);

      // Run pose detection once per new video frame.
      if (tracker.video && video.currentTime !== state.lastVideoTime) {
        state.lastVideoTime = video.currentTime;
        const ts = Math.max(performance.now(), state.lastDetectTs + 1);
        state.lastDetectTs = ts;
        try {
          const lms = landmarksFrom(tracker.video.detectForVideo(video, ts));
          if (lms) { state.pose = lms; state.poseSeenAt = ts; }
        } catch (err) {
          console.warn('AR Try-On: pose detection error', err);
        }
      }

      drawSource(video, crop);

      const garment = state.garment;
      if (!tracker.video) {
        // Tracker still loading or failed: keep the camera usable with manual placement.
        if (tracker.error) setTracking('no-tracker', 'use the sliders to align');
        if (garment && tracker.error) {
          const anchors = defaultAnchors(garment);
          drawGarment(garment, anchors);
          setTelemetry(anchors);
        }
        return;
      }
      if (!garment) return;

      const now = performance.now();
      const fresh = state.pose && now - state.poseSeenAt < 700; // hold briefly through dropouts
      const anchors = fresh ? userAnchors(state.pose, crop, garment) : null;
      if (anchors) {
        const s = smoothAnchors(anchors);
        drawGarment(garment, Object.assign({}, anchors, s));
        setTracking('detected', anchors.cEstimated
          ? (garment.frame === 'upper' ? 'hips out of view' : 'knees out of view') : '');
        setTelemetry(anchors);
      } else {
        state.smooth = null;
        if (state.pose && now - state.poseSeenAt < 700) {
          setTracking('lost', garment.frame === 'upper' ? 'show your shoulders' : 'show your hips');
        } else {
          setTracking(state.poseSeenAt ? 'lost' : 'detecting', state.poseSeenAt ? 'step into view' : '');
        }
        setTelemetry(null);
      }
    }

    function renderIdle() {
      if (state.mode !== 'webcam' || state.stream) return;
      drawIdleScene();
    }

    /* ---------------------------------------------------------------- Upload / photo mode */
    async function loadPhoto(src) {
      const id = ++state.photoLoadId;
      state.photo = null;
      refreshControls();
      setTracking('photo-analysing');
      showStatus('Analysing photo...');
      try {
        const { img, corsOk } = await loadImage(src);
        if (id !== state.photoLoadId) return;
        let lms = null;
        if (corsOk && await loadTracker()) {
          try {
            const result = tracker.image.detect(img);
            lms = landmarksFrom(result);
            (result.segmentationMasks || []).forEach((m) => m.close()); // person mask not needed here
          } catch (err) { console.warn('AR Try-On: photo pose error', err); }
        }
        if (id !== state.photoLoadId) return;
        state.photo = { img, pose: lms, corsOk };
        if (!corsOk) setTracking('photo-none', 'image host blocks analysis');
        else if (!tracker.image) setTracking('no-tracker', 'use the sliders to align');
        else setTracking(lms ? 'photo-detected' : 'photo-none', lms ? '' : 'use a front-facing full-body photo');
      } catch (err) {
        console.warn(err);
        if (id === state.photoLoadId) setTracking('photo-none', 'could not load the photo');
      } finally {
        if (id === state.photoLoadId) showStatus(null);
        refreshControls();
        renderPhoto();
      }
    }

    function renderPhoto() {
      if (state.mode !== 'upload') return;
      if (!state.photo) { drawIdleScene(); return; }
      const { img, pose } = state.photo;
      const size = sourceSize(img);
      const crop = computeCrop(size.w, size.h);
      drawSource(img, crop);
      const garment = state.garment;
      if (!garment) return;
      const anchors = pose ? userAnchors(pose, crop, garment) : defaultAnchors(garment);
      setTelemetry(anchors);
      if (anchors) drawGarment(garment, anchors);
    }

    function readFile(file) {
      if (!file || !file.type.startsWith('image/')) { showToast('Please choose an image file.'); return; }
      const reader = new FileReader();
      reader.onload = (ev) => {
        presetCards.forEach((c) => c.classList.remove('active'));
        state.photoSrc = ev.target.result;
        loadPhoto(state.photoSrc);
      };
      reader.readAsDataURL(file);
    }

    /* ---------------------------------------------------------------- Rendering entry point */
    function rerender() {
      if (state.mode === 'upload') renderPhoto();
      else if (!state.stream) renderIdle();
      // live mode re-renders every frame on its own
    }

    /* ---------------------------------------------------------------- Mode switching */
    function switchMode(mode) {
      if (mode === state.mode) return;
      state.mode = mode;
      const webcam = mode === 'webcam';
      modeWebcamBtn?.classList.toggle('active', webcam);
      modeUploadBtn?.classList.toggle('active', !webcam);
      document.querySelector('.upload-mode-panel')?.classList.toggle('hidden', webcam);
      document.querySelector('.webcam-mode-panel')?.classList.toggle('hidden', !webcam);
      hideCameraAlert();
      if (webcam) {
        setTracking('idle');
        setModeTag('○ CAMERA OFF', false);
        renderIdle();
      } else {
        stopCamera(true);
        setModeTag('📸 PHOTO FIT', false);
        if (state.photo) { setTracking(state.photo.pose ? 'photo-detected' : 'photo-none'); renderPhoto(); }
        else if (state.photoSrc) loadPhoto(state.photoSrc);
        else { setTracking('photo-wait'); renderPhoto(); }
      }
      refreshControls();
    }

    /* ---------------------------------------------------------------- Product selection */
    function renderGarmentList() {
      if (!garmentList) return;
      garmentList.innerHTML = '';
      STYLEFIT_PRODUCTS.forEach((p, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-outline btn-sm ar-garment-btn';
        btn.setAttribute('data-garment', p.id);
        btn.style.cssText = 'border-color: rgba(255,255,255,0.18); color:#fff; justify-content: flex-start; text-align: left;';
        const name = document.createElement('span');
        name.textContent = `${i + 1}. ${p.name}`;
        btn.appendChild(name);
        btn.appendChild(document.createTextNode(`  •  $${Math.round(p.price)}`));
        garmentList.appendChild(btn);
      });
      garmentList.addEventListener('click', (e) => {
        const btn = e.target.closest('.ar-garment-btn');
        if (btn) selectProduct(btn.getAttribute('data-garment'));
      });
    }

    async function selectProduct(id) {
      const product = getProductById(id);
      state.product = product;
      const loadId = ++state.garmentLoadId;

      const title = $('ar-current-garment-name');
      const subtitle = $('ar-current-garment-subtitle');
      if (title) title.textContent = product.name;
      if (subtitle) subtitle.textContent = product.subtitle;
      document.querySelectorAll('.ar-garment-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-garment') === product.id));
      const buy = $('btn-ar-buy-now');
      if (buy) {
        buy.href = `product.html?id=${product.id}`;
        buy.textContent = `Order ${product.name} ($${product.price.toFixed(2)})`;
      }
      if (garmentOverlayImg) garmentOverlayImg.src = product.image;
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('id', product.id);
        history.replaceState(null, '', url);
      } catch (e) { /* file:// or sandboxed: ignore */ }

      // Keep showing the previous garment until the new one is ready.
      showStatus(tracker.image || tracker.error ? `Preparing ${product.name}...` : `Loading body tracker and preparing ${product.name}...`);
      refreshControls();
      try {
        const garment = await prepareGarment(product);
        if (loadId !== state.garmentLoadId) return;
        state.garment = garment;
        if (garment.method === 'photo-card') {
          showToast(garment.exportable
            ? 'This product photo has a busy background, so it is shown as a soft-edged photo rather than a clean cut-out.'
            : 'The image host blocked pixel access: the garment is shown as a photo and captures are disabled for it.');
        }
      } catch (err) {
        console.warn('AR Try-On: garment preparation failed', err);
        if (loadId === state.garmentLoadId) showToast(`Could not load the image for ${product.name}.`);
      } finally {
        if (loadId === state.garmentLoadId) showStatus(null);
        refreshControls();
        rerender();
      }
    }

    /* ---------------------------------------------------------------- Capture */
    function capture() {
      if (state.mode === 'webcam' && !state.stream) { showToast('Start the camera first.'); return; }
      if (state.mode === 'upload' && !state.photo) { showToast('Choose a photo first.'); return; }
      if (state.mode === 'webcam') renderLiveFrame(); // make sure the canvas holds the latest composite

      let dataUrl;
      try {
        dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      } catch (err) {
        console.warn('AR Try-On: capture blocked', err);
        showToast('Capture blocked: an image on this page does not allow cross-origin use.');
        return;
      }
      const flash = document.querySelector('.ar-flash-overlay');
      if (flash) {
        flash.classList.add('flashing');
        setTimeout(() => flash.classList.remove('flashing'), 220);
      }
      showSnapshot(dataUrl);
    }

    function showSnapshot(dataUrl) {
      let modal = $('ar-snapshot-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'ar-snapshot-modal';
        modal.className = 'google-modal-backdrop';
        document.body.appendChild(modal);
        modal.addEventListener('click', (e) => {
          const action = e.target.closest('[data-snap-action]')?.getAttribute('data-snap-action');
          if (action === 'retake' || action === 'close' || e.target === modal) modal.style.display = 'none';
          if (action === 'retake') showToast(state.mode === 'webcam' ? 'Live preview resumed. Capture again when ready.' : 'Adjust the garment and capture again.');
        });
      }
      const product = state.product;
      const size = document.querySelector('.ar-size-btn.active')?.textContent.trim() || 'M';
      const user = (typeof getCurrentUser === 'function' && getCurrentUser()?.name) || '';
      modal.innerHTML = `
        <div class="google-modal-card" style="text-align: center; max-width: 480px; padding: 2.2rem; background: #181614; color: #FFFFFF; border: 1px solid rgba(234, 223, 201, 0.2);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.6rem;">
            <span class="badge badge-olive" style="font-size: 0.75rem;">StyleFit Try-On Capture</span>
            <span style="font-size: 0.72rem; color: #B8B1A4;">${new Date().toLocaleString()}</span>
          </div>
          <div style="border-radius: 14px; overflow: hidden; background: #000; aspect-ratio: 4/5; margin: 1rem 0; position: relative; box-shadow: 0 16px 36px rgba(0,0,0,0.5); border: 1px solid rgba(255,255,255,0.12);">
            <img id="ar-snapshot-img" src="${dataUrl}" alt="Captured try-on" style="width: 100%; height: 100%; object-fit: cover;">
            <div style="position: absolute; bottom: 0; left: 0; right: 0; background: linear-gradient(180deg, transparent, rgba(0,0,0,0.88)); color: #fff; padding: 1.2rem; text-align: left;">
              <strong class="ar-snap-name" style="font-family: var(--font-serif); font-size: 1.2rem; display: block; color: #FFFFFF;"></strong>
              <span class="ar-snap-meta" style="font-size: 0.82rem; color: #EADFC9;"></span>
            </div>
          </div>
          <div class="ar-snapshot-actions">
            <a href="${dataUrl}" download="StyleFit-TryOn-${product.id}.jpg" class="btn btn-primary btn-sm">Download Photo</a>
            <button type="button" class="btn btn-secondary btn-sm" data-snap-action="retake">Retake</button>
            <a href="product.html?id=${product.id}" class="btn btn-outline btn-sm" style="border-color: rgba(255,255,255,0.3); color: #fff;">View Product</a>
            <button type="button" class="btn btn-outline btn-sm" style="border-color: rgba(255,255,255,0.3); color: #fff;" data-snap-action="close">Close</button>
          </div>
        </div>`;
      modal.querySelector('.ar-snap-name').textContent = product.name;
      modal.querySelector('.ar-snap-meta').textContent = `Size ${size}${user ? ` • ${user}` : ''} • 2D preview`;
      modal.style.display = 'flex';
    }

    /* ---------------------------------------------------------------- Event wiring (each bound once) */
    modeWebcamBtn?.addEventListener('click', () => switchMode('webcam'));
    modeUploadBtn?.addEventListener('click', () => switchMode('upload'));
    $('btn-fallback-to-upload')?.addEventListener('click', () => switchMode('upload'));
    startButtons.forEach((b) => b.addEventListener('click', () => startCamera()));
    stopButtons.forEach((b) => b.addEventListener('click', () => { stopCamera(); showToast('Camera stopped.'); }));
    captureButtons.forEach((b) => b.addEventListener('click', capture));

    $('btn-ar-rotate')?.addEventListener('click', () => {
      state.mirror = !state.mirror;
      state.smooth = null;
      rerender();
      showToast(state.mirror ? 'Mirror view (selfie style)' : 'Camera view (not mirrored)');
    });

    zoomBtn?.addEventListener('click', () => {
      state.zoomIdx = (state.zoomIdx + 1) % state.zoomLevels.length;
      state.smooth = null;
      zoomBtn.innerHTML = `<span>${state.zoomLevels[state.zoomIdx]}x</span>`;
      rerender();
    });

    compareBtn?.addEventListener('click', () => {
      state.compareBefore = !state.compareBefore;
      compareBtn.classList.toggle('btn-primary', state.compareBefore);
      compareBtn.classList.toggle('btn-outline', !state.compareBefore);
      compareBtn.textContent = state.compareBefore ? 'Viewing: Without Garment' : 'Compare Before & After';
      rerender();
    });

    const bindSlider = (el, key) => el?.addEventListener('input', (e) => { state[key] = parseFloat(e.target.value); rerender(); });
    bindSlider(scaleSlider, 'scale');
    bindSlider(ySlider, 'offsetY');
    bindSlider(xSlider, 'offsetX');
    bindSlider(opacitySlider, 'opacity');

    $('btn-reset-alignment')?.addEventListener('click', () => {
      Object.assign(state, { scale: 1, offsetX: 0, offsetY: 0, opacity: 0.95 });
      if (scaleSlider) scaleSlider.value = '1';
      if (ySlider) ySlider.value = '0';
      if (xSlider) xSlider.value = '0';
      if (opacitySlider) opacitySlider.value = '0.95';
      rerender();
      showToast('Garment alignment reset.');
    });

    const sizeNames = { XS: 'Extra Small', S: 'Small', M: 'Medium', L: 'Large', XL: 'Extra Large' };
    const sizeMultipliers = { XS: 0.92, S: 0.96, M: 1.0, L: 1.05, XL: 1.1 };
    document.querySelectorAll('.ar-size-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.ar-size-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const size = btn.textContent.trim();
        state.sizeMul = sizeMultipliers[size] || 1;
        const label = $('ar-size-label');
        if (label) label.textContent = `Size ${sizeNames[size] || size} (${size})`;
        rerender();
      });
    });

    photoInput?.addEventListener('change', (e) => readFile(e.target.files && e.target.files[0]));
    if (dropzone) {
      dropzone.addEventListener('click', (e) => { if (photoInput && e.target !== photoInput) photoInput.click(); });
      dropzone.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && photoInput) { e.preventDefault(); photoInput.click(); } });
      ['dragenter', 'dragover'].forEach((n) => dropzone.addEventListener(n, (e) => { e.preventDefault(); dropzone.classList.add('drag-active'); }));
      ['dragleave', 'drop'].forEach((n) => dropzone.addEventListener(n, (e) => { e.preventDefault(); dropzone.classList.remove('drag-active'); }));
      dropzone.addEventListener('drop', (e) => readFile(e.dataTransfer && e.dataTransfer.files[0]));
    }
    presetCards.forEach((card) => {
      card.addEventListener('click', () => {
        presetCards.forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        state.photoSrc = card.getAttribute('data-model-src');
        loadPhoto(state.photoSrc);
      });
    });

    // Release the camera when leaving the page; pause rendering while the tab is hidden.
    window.addEventListener('pagehide', () => stopCamera(true));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else if (state.stream) startLoop();
    });

    /* ---------------------------------------------------------------- Boot */
    renderGarmentList();
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'upload') switchMode('upload');
    else { setTracking('idle'); drawIdleScene(); }
    refreshControls();
    showStatus('Loading body tracker...');
    selectProduct(params.get('id') || STYLEFIT_PRODUCTS[0].id);

    loadTracker().then((ok) => {
      if (!ok) {
        showToast('Body tracking library could not be loaded (offline or blocked). The camera still works; align the garment with the sliders.');
        if (state.stream) setTracking('no-tracker', 'use the sliders to align');
      } else if (state.stream && state.trackingState === 'loading') {
        setTracking('detecting');
      }
      if (statusText && statusText.textContent === 'Loading body tracker...') showStatus(null);
    });

    // Small hook for automated tests and debugging.
    window.StyleFitAR = {
      get state() { return state; },
      tracker,
      startCamera,
      stopCamera,
      capture,
      selectProduct,
      prepareGarment
    };
  }
})();
