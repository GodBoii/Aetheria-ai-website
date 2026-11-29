const TAU = 2 * Math.PI;
const PALETTE = ['99,123,255', '144,114,255', '185,133,255', '216,173,255', '247,232,255', '162,208,255'];
const ANIMATION_SECONDS = 4;

function createSprite(color) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 24;
  const context = sprite.getContext('2d');
  const glow = context.createRadialGradient(12, 12, 0, 12, 12, 12);
  glow.addColorStop(0, `rgba(${color},1)`);
  glow.addColorStop(.24, `rgba(${color},.9)`);
  glow.addColorStop(.52, `rgba(${color},.22)`);
  glow.addColorStop(1, `rgba(${color},0)`);
  context.fillStyle = glow;
  context.fillRect(0, 0, 24, 24);
  return sprite;
}

export function mountAuthConstellation(canvas, mark, layout) {
  const context = canvas.getContext('2d');
  if (!context || typeof Path2D !== 'function' || typeof ResizeObserver !== 'function') return;

  const shape = new Path2D(mark.querySelector('path').getAttribute('d'));
  const sprites = PALETTE.map(createSprite);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const forcedColors = matchMedia('(forced-colors: active)');
  let seed = 876512;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const noise = () => random() + random() + random() - 1.5;
  const color = () => Math.floor(random() * sprites.length);

  const particles = Array.from({ length: 2400 }, () => {
    let x, y, z;
    if (random() < .27) {
      const angle = random() * TAU;
      const radius = .60 + noise() * .022;
      x = Math.cos(angle) * radius;
      y = Math.sin(angle) * radius;
      z = -.16 + noise() * .09;
    } else {
      do {
        x = random() * 1.96 - .98;
        y = random() * 1.96 - .98;
      } while (!context.isPointInPath(shape, x, y));
      const depth = (1 - Math.hypot(x, y)) * .14 + .05;
      z = (random() < .72 ? depth : -depth) + noise() * .08;
    }
    return { x, y, z, size: random(), phase: random() * TAU, color: color() };
  });
  const stars = Array.from({ length: 540 }, () => ({
    x: random(), y: random(), depth: random(), flare: random(), color: color(),
  }));

  let width, height, centerX, centerY, scale, density;
  let frame = 0;
  let elapsed = 0;
  let lastTime;

  function draw() {
    context.clearRect(0, 0, width, height);
    const compact = width < 760;
    const starCount = compact ? 260 : stars.length;
    for (let index = 0; index < starCount; index++) {
      const { x, y, depth, flare, color: hue } = stars[index];
      const px = ((x * width - elapsed * (2 + depth * 9)) % width + width) % width;
      const py = ((y * height - elapsed * (1 + depth * 5)) % height + height) % height;
      const size = 1.3 + flare * flare * 2.2;
      const edge = Math.min(1, Math.min(px, width - px, py, height - py) / 12);
      context.globalAlpha = (.23 + depth * .55) * edge * (.88 + Math.sin(elapsed + x * TAU) * .12);
      context.drawImage(sprites[hue], px - size / 2, py - size / 2, size, size);
    }

    const yaw = .23 + Math.sin(elapsed * .65) * .18;
    const roll = .19 + Math.sin(elapsed * .72) * .07;
    const cosine = Math.cos(yaw);
    const sine = Math.sin(yaw);
    const rollCos = Math.cos(roll);
    const rollSin = Math.sin(roll);
    const float = Math.sin(elapsed * .85) * Math.min(6, scale * .035);
    const count = compact ? 1200 : particles.length;
    for (let index = 0; index < count; index++) {
      const { x, y, z, size, phase, color: hue } = particles[index];
      const rotatedX = x * cosine + z * sine;
      const rotatedZ = z * cosine - x * sine;
      const perspective = 1 / (1 - rotatedZ * .27);
      const drift = Math.sin(elapsed * (1.15 + size) + phase) * Math.min(1.35, scale * .012);
      const px = centerX + (rotatedX * rollCos - y * rollSin) * scale * perspective + drift;
      const py = centerY + (rotatedX * rollSin + y * rollCos) * scale * perspective + float;
      const band = Math.sin(x * 4.3 - y * 2.7 + rotatedZ * 5 - elapsed * .72);
      const light = Math.min(1, Math.max(0, .56 + band * .24 + rotatedZ * .4));
      const dotSize = ((compact ? 1.25 : 1.6) + size * size * (compact ? 1.8 : 2.9)) * perspective;
      context.globalAlpha = .36 + light * .63;
      context.drawImage(sprites[band > .69 ? 4 : hue], px - dotSize / 2, py - dotSize / 2, dotSize, dotSize);
    }
    context.globalAlpha = 1;
  }

  function resize() {
    if (document.hidden || forcedColors.matches) return;
    const bounds = canvas.getBoundingClientRect();
    const icon = mark.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    if (!width || !height || !icon.width) return;
    centerX = icon.left - bounds.left + icon.width / 2;
    centerY = icon.top - bounds.top + icon.height / 2;
    scale = icon.width * .47;
    const nextDensity = Math.min(window.devicePixelRatio || 1, width < 760 ? 1.5 : 1.75);
    const pixelWidth = Math.round(width * nextDensity);
    const pixelHeight = Math.round(height * nextDensity);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight || density !== nextDensity) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      density = nextDensity;
      context.setTransform(density, 0, 0, density, 0, 0);
    }
    draw();
    canvas.dataset.ready = '';
  }

  function tick(now) {
    if (lastTime === undefined || now - lastTime >= 30) {
      elapsed += lastTime === undefined ? 0 : Math.min(now - lastTime, 64) / 1000;
      lastTime = now;
      if (width && height) draw();
    }
    if (elapsed < ANIMATION_SECONDS) frame = requestAnimationFrame(tick);
  }

  function syncMotion() {
    cancelAnimationFrame(frame);
    lastTime = undefined;
    if (document.hidden || forcedColors.matches) return;
    resize();
    if (!reducedMotion.matches && elapsed < ANIMATION_SECONDS) frame = requestAnimationFrame(tick);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  observer.observe(mark);
  observer.observe(layout.lastElementChild);
  layout.addEventListener('scroll', resize, { passive: true });
  reducedMotion.addEventListener('change', syncMotion);
  forcedColors.addEventListener('change', syncMotion);
  document.addEventListener('visibilitychange', syncMotion);
  syncMotion();

  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    layout.removeEventListener('scroll', resize);
    reducedMotion.removeEventListener('change', syncMotion);
    forcedColors.removeEventListener('change', syncMotion);
    document.removeEventListener('visibilitychange', syncMotion);
  };
}
