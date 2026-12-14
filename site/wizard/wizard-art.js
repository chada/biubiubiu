const paths = {
  cube: 'M12 2 2 7v10l10 5 10-5V7L12 2ZM2 7l10 5 10-5M12 12v10M7 4.5l10 5',
  update: 'M21 10a9 9 0 0 0-15-5L3 8H9M3 8V2M3 14a9 9 0 0 0 15 5l3-3h-6M21 16v6',
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  back: 'M21 12H3m7-7-7 7 7 7',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c6 6 6 14 0 20-6-6-6-14 0-20',
  moon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  tick: 'M4 12l5 5L20 6',
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  db: 'M3 6c0-5 18-5 18 0S3 11 3 6Zm0 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  brand: 'M12 4h3a7 7 0 0 1 0 14h-1l-4 3v-3a7.2 7.2 0 0 1 2-14ZM0 9h3M1 13h2',
  key: 'M3 21v-5l7-7a6 6 0 1 1 5 5l-3 3H9v2H7v2ZM16 8h.2',
  retry: 'M4 11a8 8 0 1 1 2 7M4 5v6h6',
  account: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 6 0 0 1 16 0Z',
  upload: 'M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5',
  lock: 'M7 10h10q2 0 2 2v7q0 2-2 2H7q-2 0-2-2v-7q0-2 2-2ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  link: 'M5 19 19 5M6 5h13v13',
};
export const ico = (n, size = 18) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[n] +
  '"/></svg>';
function plates() {
  const tile = 'M-139 -9L-17 -76Q0 -85 17 -76L139 -9Q155 0 139 9L17 76Q0 85 -17 76L-139 9Q-155 0 -139 -9Z';
  const plane = (
    y,
    blue,
    content = '',
  ) => `<g transform="translate(260 ${y})" stroke="${blue ? '#000798' : '#777871'}" stroke-width="1.1">
<path transform="translate(0 16)" fill="${blue ? 'url(#side)' : 'url(#edge)'}" d="${tile}"/>
<path fill="${blue ? 'url(#side)' : 'url(#edge)'}" d="M-147 0v16q0 5 8 9L-17 92Q0 101 17 92L139 25q8-4 8-9V0L0 77Z"/>
<path d="${tile}" fill="${blue ? 'url(#blue)' : 'url(#ivory)'}"/>
<path transform="scale(.925)" d="${tile}" stroke="${blue ? '#ffffff50' : '#bbbbb4'}" fill="none" stroke-width=".8"/>
<g stroke="none">${content}</g>
<path d="M-121 25l17 9" stroke-linecap="round" stroke-width="4" stroke="${blue ? '#55efff' : '#666962'}"/>
<g transform="translate(85 44) skewY(-29)" fill="${blue ? '#8deaff' : '#676963'}" stroke="none">${[0, 7, 14, 21, 28].map((x) => '<rect x="' + x + '" width="3" height="7" rx="1.5"/>').join('')}</g></g>`;
  // Normalize each pen stroke so short details and long outlines can be drawn in sequence.
  const symbols = ['brand', 'account', 'lock', 'key', 'update', 'upload', 'tick', 'retry']
    .map((name) => {
      const strokes = paths[name].split(/(?=M)/).map((d) => `<path pathLength="100" d="${d}"/>`);
      return `<g data-symbol="${name}">${strokes.join('')}</g>`;
    })
    .join('');
  return `<svg viewBox="0 0 520 510" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient id="blue" x2="1" y2=".4"><stop stop-color="#516bff"/><stop offset=".68" stop-color="#0618de"/><stop offset="1" stop-color="#0007b8"/></linearGradient>
<linearGradient id="side"><stop stop-color="#3644f0"/><stop offset=".5" stop-color="#0512bc"/><stop offset=".52" stop-color="#000790"/><stop offset="1" stop-color="#060b77"/></linearGradient>
<linearGradient id="ivory" x2="1" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#e9e9e3"/></linearGradient>
<linearGradient id="edge"><stop stop-color="#ecece7"/><stop offset=".49" stop-color="#d8d8cf"/><stop offset=".52" stop-color="#bcbcb6"/><stop offset="1" stop-color="#c9c9bf"/></linearGradient>
<filter id="blur" x="-50%" y="-80%" width="200%" height="260%"><feGaussianBlur stdDeviation="15"/></filter>
</defs>
<g stroke="currentColor" opacity=".4" fill="none" stroke-dasharray="4 5"><path d="M50 253l210-115 210 115-210 115Z M260 44v421M65 351l390-216M65 135l390 216"/><path d="M113 147v214M407 147v214"/></g>
<g stroke="currentColor" opacity=".6">${[
    [66, 135],
    [455, 135],
    [66, 350],
    [455, 350],
    [260, 53],
    [260, 458],
  ]
    .map(([x, y]) => `<path d="M${x - 5} ${y}h10m-5-5v10"/>`)
    .join('')}</g>
<path transform="translate(260 379)" d="${tile}" fill="#111125" opacity=".21" filter="url(#blur)"/>
${plane(360, false)}
<g class="worker-layer">
  ${plane(250, false)}
  <path stroke="var(--ink-tertiary)" d="M84 258h29"/>
  <circle cx="113" cy="258" r="5" fill="#22d3ee" stroke="#0896ae"/>
  <text x="35" y="262">Worker</text>
</g>
<path stroke="var(--ink-tertiary)" d="M407 368h19"/>
<circle cx="407" cy="368" r="5" fill="#22d3ee" stroke="#0896ae"/>
<text x="430" y="372">D1</text>
<g class="service-layer">
  ${plane(140, true, `<g transform="scale(3.4) translate(-12 -12)" stroke="white" fill="none" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${symbols}</g>`)}
</g>
<path class="signals" d="M113 368V148M407 368V148" fill="none" stroke="#22d3ee" stroke-width="4" stroke-linecap="round"/>
</svg>`;
}

// Keep the same stack mounted as the layers settle into place.
export function showStack(figure, step, upgrade, failed, busy) {
  if (!figure.firstElementChild) figure.innerHTML = plates();
  const symbol = busy
    ? 'upload'
    : ['brand', 'account', 'lock', upgrade ? 'update' : 'key', failed ? 'retry' : 'tick'][step];
  const offset = failed ? 0 : busy ? 76 : [0, 20, 40, 60, 100][step];
  figure.style.setProperty('--drop', offset + 'px');
  figure.style.setProperty('--gap', 1 - offset / 220);
  for (const icon of figure.querySelectorAll('[data-symbol]')) {
    icon.classList.toggle('visible', icon.dataset.symbol === symbol);
  }
}

export function celebrate() {
  const motion = document.defaultView.matchMedia?.('(prefers-reduced-motion: no-preference)');
  if (!motion?.matches) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  document.body.append(canvas);
  const { clientWidth: width, clientHeight: height } = canvas;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);

  const colors = ['#435bff', '#27c5ec', '#ffb52e', '#19bd83', '#ff668c', '#9772ff'];
  const random = (min, max) => min + Math.random() * (max - min);
  // Share centered outlines across frames, with more paper strips than accents.
  const strip = new Path2D('M-3 -7H3V7H-3Z');
  const square = new Path2D('M-5 -5H5V5H-5Z');
  const disc = new Path2D();
  disc.arc(0, 0, 5, 0, 2 * Math.PI);
  const triangle = new Path2D('M0 -7L6 4H-6Z');
  const sparkle = new Path2D('M0 -9Q1 -1 8 0Q1 1 0 9Q-1 1 -8 0Q-1 -1 0 -9Z');
  const ribbon = new Path2D('M-4 -11C8 -4 -8 4 4 11L0 12C-12 5 4 -3 -8 -10Z');
  const shapes = [strip, strip, strip, square, square, disc, disc, triangle, sparkle, ribbon];
  const count = Math.min(154, Math.round(60 + width / 14));
  const pieces = Array.from({ length: count }, (_, i) => ({
    side: i % 2,
    delay: random(0, 0.12) + (i % 2) * 0.08 + (i % 3 === 0 ? 0.21 : 0),
    reach: random(0.1, 0.81),
    lift: random(0.73, 1.27),
    fall: random(0.24, 0.43),
    drag: random(3.2, 5),
    phase: random(0, Math.PI * 2),
    spin: random(-5, 5),
    flutter: random(5, 11),
    shape: shapes[Math.floor(Math.random() * shapes.length)],
    size: random(0.45, 1.55) * Math.min(1, width / 560 + 0.25),
    color: colors[Math.floor(Math.random() * colors.length)],
  }));

  const start = performance.now();
  function draw(now) {
    const elapsed = (now - start) / 1000;
    if (!motion.matches || elapsed >= 4.5 || !canvas.isConnected) return canvas.remove();
    ctx.clearRect(0, 0, width, height);
    for (const p of pieces) {
      const t = elapsed - p.delay;
      if (t < 0) continue;
      // Drag dissipates the launch impulse, leaving a slow, steady fall.
      const travel = 1 - Math.exp(-p.drag * t);
      const wave = p.phase + t * p.flutter;
      const drift = Math.sin(wave * 0.55) * travel * Math.min(width * 0.055, 38);
      const x = width * (p.side + (p.side ? -1 : 1) * (p.reach * travel - 0.02)) + drift;
      const y = height * (0.82 - p.lift * travel + p.fall * t) + 8 * Math.sin(wave);
      if (y > height + 25) continue;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(p.phase + p.spin * (travel + t * 0.45) + 0.45 * Math.sin(wave));
      ctx.scale(p.size * Math.cos(wave + travel * 5), p.size);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.min(1, (4.5 - elapsed) / 0.8, (1.04 - y / height) * 6);
      ctx.fill(p.shape);
      ctx.restore();
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
