import { readPerformancePreference, subscribeToPerformancePreference } from '../performance-preference';

const STAR_PATH =
  'M0 -.98 C-.04 -.24 -.24 -.04 -.98 0 C-.24 .04 -.04 .24 0 .98 C.04 .24 .24 .04 .98 0 C.24 -.04 .04 -.24 0 -.98Z';
const PALETTE = ['99,123,255', '144,114,255', '185,133,255', '216,173,255', '247,232,255', '162,208,255'];
const SPACE_PALETTE = ['87,124,211', '121,154,231', '146,172,246', '190,207,252', '247,249,255', '203,221,255'];
const SPACE_MARK_PALETTE = ['62,103,255', '96,128,255', '145,105,255', '192,133,255', '222,207,255', '111,157,255'];
const TAU = 2 * Math.PI;
const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

function sampleScene(mask: CanvasRenderingContext2D, { space, compactScene }: { space: boolean; compactScene: boolean }) {
  let seed = 876512;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const noise = () => random() + random() + random() - 1.5;
  const path = new Path2D(STAR_PATH);

  function starPoint() {
    if (random() < 0.27) {
      const angle = random() * TAU;
      const radius = 0.6 + noise() * 0.023;
      return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, z: -0.16 + noise() * 0.09 };
    }

    let x: number;
    let y: number;
    do {
      x = random() * 1.96 - 0.98;
      y = random() * 1.96 - 0.98;
    } while (!mask.isPointInPath(path, x, y));

    const depth = Math.max(0, 1 - Math.hypot(x, y)) * 0.14 + 0.05;
    return { x, y, z: (random() < 0.72 ? depth : -depth) + noise() * 0.08 };
  }

  const randomColor = () => Math.floor(random() * PALETTE.length);
  const particles = Array.from({ length: compactScene ? 430 : 4600 }, () => ({
    ...starPoint(), phase: random() * TAU, size: random(), color: randomColor(),
  }));
  const stars = Array.from({ length: compactScene ? 540 : space ? 1120 : 850 }, () => {
    const x = random();
    const y = random();
    const depth = random();
    const flare = random();
    const color = randomColor();
    const dust = space && random() < 0.48;
    return { x, y: dust ? 0.72 - x * 0.52 + noise() * 0.29 : y, depth, flare, color, dust };
  });
  return { particles, stars };
}

function makeSprite(color: string, bright: boolean) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 24;
  const context = sprite.getContext('2d');
  if (!context) return sprite;

  const gradient = context.createRadialGradient(12, 12, 0, 12, 12, 12);
  gradient.addColorStop(0, `rgba(${color},1)`);
  gradient.addColorStop(0.25, `rgba(${color},.9)`);
  gradient.addColorStop(0.52, `rgba(${color},${bright ? 0.26 : 0.1})`);
  gradient.addColorStop(1, `rgba(${color},0)`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 24, 24);
  return sprite;
}

interface ParticleOptions {
  layout: HTMLElement;
  canvas: HTMLCanvasElement;
  artwork: HTMLElement;
  toggle?: HTMLButtonElement;
  space?: boolean;
  compactScene?: boolean;
  focusFallback?: () => void;
}

interface SceneBounds {
  width: number;
  height: number;
  small: boolean;
  centerX: number;
  centerY: number;
  scale: number;
}

export function startAuthParticles({
  layout, canvas, artwork, toggle, space = false, compactScene = false, focusFallback,
}: ParticleOptions): (() => void) | undefined {
  const context = canvas.getContext('2d');
  const mask = document.createElement('canvas').getContext('2d');
  if (!context || !mask || typeof Path2D === 'undefined') return;

  const { particles, stars } = sampleScene(mask, { space, compactScene });
  const palette = space ? SPACE_PALETTE : PALETTE;
  const dots = palette.map((color) => makeSprite(color, false));
  const sparks = palette.map((color) => makeSprite(color, true));
  const markDots = space ? SPACE_MARK_PALETTE.map((color) => makeSprite(color, false)) : dots;
  const markSparks = space ? SPACE_MARK_PALETTE.map((color) => makeSprite(color, true)) : sparks;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const compact = window.matchMedia('(max-width: 720px)');
  const starSpeed = compactScene ? 0.34 : space ? 0.18 : 1;
  const backdropOpacity = compactScene ? 0.66 : space ? 0.76 : 1;
  const compactMarkSize = compactScene ? 0.73 : 0.58;
  const listeners = new AbortController();
  const listenerOptions = { signal: listeners.signal };
  let highPerformance = readPerformancePreference() === 'high';
  let paused = false;
  let contextLost = false;
  let frame = 0;
  let lastPaint: number | null = null;
  let time = 0;
  let scene: SceneBounds | undefined;

  function draw() {
    if (!context || !scene || contextLost) return;
    const { width, height, centerX, centerY, scale, small } = scene;
    const yaw = 0.23 + Math.sin(time * 0.7) * 0.15;
    const cosine = Math.cos(yaw);
    const sine = Math.sin(yaw);
    const roll = 0.2 + Math.sin(time * 0.83) * 0.06;
    const rollCos = Math.cos(roll);
    const rollSin = Math.sin(roll);

    context.clearRect(0, 0, width, height);
    const starCount = compactScene ? (compact.matches ? 220 : stars.length) : small ? 380 : stars.length;
    for (let index = 0; index < starCount; index++) {
      const star = stars[index];
      if (!star) break;
      const x = ((star.x * width - time * starSpeed * (2 + star.depth * 13)) % width + width) % width;
      const y = ((star.y * height - time * starSpeed * (1 + star.depth * 8)) % height + height) % height;
      const flare = space && !star.dust && star.flare > 0.988;
      const size = flare ? 8 : 1.5 + star.flare ** 2 * (star.dust ? 1.5 : 3.1);
      const edge = clampUnit(Math.min(x, width - x, y, height - y) / 18);
      const twinkle = 0.86 + Math.sin(time * (1 + star.flare) + star.x * TAU) * 0.14;
      const opacity = star.dust ? 0.16 + star.depth * 0.29 : 0.23 + star.depth * 0.59;
      const sprite = (flare ? sparks : dots)[star.color];
      if (!sprite) continue;
      context.globalAlpha = opacity * twinkle * edge * backdropOpacity;
      context.drawImage(sprite, x - size / 2, y - size / 2, size, size);
    }

    const particleCount = small && !compactScene ? (space ? 850 : 1700) : particles.length;
    for (let index = 0; index < particleCount; index++) {
      const point = particles[index];
      if (!point) break;
      const rotatedX = point.x * cosine + point.z * sine;
      const rotatedZ = point.z * cosine - point.x * sine;
      const perspective = 1 / (1 - rotatedZ * 0.27);
      const drift = Math.sin(time * (1.15 + point.size) + point.phase) * (small ? 0.65 : 1.35);
      const px = centerX + (rotatedX * rollCos - point.y * rollSin) * scale * perspective + drift;
      const py = centerY + (rotatedX * rollSin + point.y * rollCos) * scale * perspective + drift * 0.3;
      const band = Math.sin(point.x * 4.3 - point.y * 2.7 + rotatedZ * 5 - time * 0.72);
      const light = clampUnit(0.56 + band * 0.24 + rotatedZ * 0.4);
      const hue = band > 0.69 ? 4 : band < -0.35 ? (point.color % 2 === 0 ? 0 : 5) : point.color;
      const bright = point.size > 0.96 && light > 0.47;
      const size = ((small ? 1.45 : 1.8) + point.size ** 2 * 2.7 + (bright ? 2.1 : 0))
        * perspective * (space && small ? compactMarkSize : 1);
      const sprite = (bright ? markSparks : markDots)[hue];
      if (!sprite) continue;
      context.globalAlpha = 0.36 + light * 0.63;
      context.drawImage(sprite, px - size / 2, py - size / 2, size, size);
    }

    context.globalAlpha = 1;
    layout.dataset.particles = 'active';
  }

  function resize() {
    if (!context || contextLost) return;
    const bounds = canvas.getBoundingClientRect();
    const mark = artwork.getBoundingClientRect();
    const { width, height } = bounds;
    if (!width || !height) {
      scene = undefined;
      syncMotion();
      return;
    }

    const small = compact.matches || (space && mark.width <= 80);
    const maxDensity = highPerformance ? (small ? 1.75 : 2) : (small ? 1.5 : 1.75);
    const density = Math.min(window.devicePixelRatio || 1, maxDensity);
    const pixelWidth = Math.max(1, Math.round(width * density));
    const pixelHeight = Math.max(1, Math.round(height * density));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(density, 0, 0, density, 0, 0);
    const firstPaint = !scene;
    scene = {
      width,
      height,
      small,
      centerX: mark.left - bounds.left + mark.width / 2,
      centerY: mark.top - bounds.top + mark.height / 2,
      scale: Math.min(mark.width * (space ? 0.46 : 0.38), mark.height * 0.43, 220),
    };
    draw();
    if (firstPaint) syncMotion();
  }

  function animate(now: number) {
    const interval = 1000 / (highPerformance ? 60 : 30);
    if (lastPaint === null || now - lastPaint >= interval - 1) {
      if (lastPaint !== null) time += Math.min(now - lastPaint, 80) / 1000;
      lastPaint = now;
      draw();
    }
    frame = requestAnimationFrame(animate);
  }

  function syncMotion() {
    cancelAnimationFrame(frame);
    lastPaint = null;
    const motionDisabled = reducedMotion.matches || contextLost;
    if (toggle) {
      if (motionDisabled && document.activeElement === toggle) focusFallback?.();
      toggle.hidden = motionDisabled;
    }
    if (scene && !paused && !motionDisabled && !document.hidden) frame = requestAnimationFrame(animate);
  }

  toggle?.addEventListener('click', () => {
    paused = !paused;
    toggle.toggleAttribute('data-paused', paused);
    toggle.setAttribute('aria-label', paused ? 'Resume particle animation' : 'Pause particle animation');
    syncMotion();
  }, listenerOptions);
  canvas.addEventListener('contextlost', () => {
    contextLost = true;
    delete layout.dataset.particles;
    syncMotion();
  }, listenerOptions);
  canvas.addEventListener('contextrestored', () => {
    contextLost = false;
    resize();
    syncMotion();
  }, listenerOptions);
  reducedMotion.addEventListener('change', syncMotion, listenerOptions);
  document.addEventListener('visibilitychange', syncMotion, listenerOptions);
  window.addEventListener('resize', resize, listenerOptions);

  const observer = new ResizeObserver(resize);
  observer.observe(layout);
  observer.observe(artwork);
  const unsubscribe = subscribeToPerformancePreference(() => {
    const enabled = readPerformancePreference() === 'high';
    if (enabled === highPerformance) return;
    highPerformance = enabled;
    resize();
  });
  resize();

  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    listeners.abort();
    unsubscribe();
    delete layout.dataset.particles;
    if (toggle) {
      toggle.hidden = true;
      toggle.removeAttribute('data-paused');
      toggle.setAttribute('aria-label', 'Pause particle animation');
    }
  };
}
