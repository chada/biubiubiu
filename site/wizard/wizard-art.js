const paths = {
  cube: 'M12 2 2 7v10l10 5 10-5V7L12 2ZM2 7l10 5 10-5M12 12v10M7 4.5l10 5',
  update: 'M21 10a9 9 0 0 0-15-5L3 8m0-6v6h6m-6 6a9 9 0 0 0 15 5l3-3m0 6v-6h-6',
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  back: 'M21 12H3m7-7-7 7 7 7',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c6 6 6 14 0 20-6-6-6-14 0-20',
  moon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  tick: 'M4 12l5 5L20 6',
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  db: 'M3 6c0-5 18-5 18 0S3 11 3 6Zm0 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  key: 'M10 10a6 6 0 1 1 4 4l-3 3H8v3H3v-5zM17 7h.1',
  account: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 6 0 0 1 16 0Z',
  upload: 'M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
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
  const glyph = '<image href="/glyph.svg" width="119" height="69" x="-60" y="-34" filter="url(#white)"/>';
  const mark = (n, sz, color) =>
    `<g transform="translate(${-sz / 2} ${-sz / 2}) scale(${sz / 24})" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${paths[n]}"/></g>`;
  const symbols = ['account', 'lock', 'key', 'update', 'upload', 'tick']
    .map((name) => `<g data-symbol="${name}">${mark(name, 76, 'white')}</g>`)
    .join('');
  return `<svg viewBox="0 0 520 510" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient id="blue" x2="1" y2=".4"><stop stop-color="#516bff"/><stop offset=".68" stop-color="#0618de"/><stop offset="1" stop-color="#0007b8"/></linearGradient>
<linearGradient id="side"><stop stop-color="#3644f0"/><stop offset=".5" stop-color="#0512bc"/><stop offset=".52" stop-color="#000790"/><stop offset="1" stop-color="#060b77"/></linearGradient>
<linearGradient id="ivory" x2="1" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#e9e9e3"/></linearGradient>
<linearGradient id="edge"><stop stop-color="#ecece7"/><stop offset=".49" stop-color="#d8d8cf"/><stop offset=".52" stop-color="#bcbcb6"/><stop offset="1" stop-color="#c9c9bf"/></linearGradient>
<filter id="blur" x="-50%" y="-80%" width="200%" height="260%"><feGaussianBlur stdDeviation="15"/></filter>
<filter id="white"><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0"/></filter></defs>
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
  ${plane(140, true, `<g data-symbol="brand">${glyph}</g>${symbols}`)}
</g></svg>`;
}

// Keep the same stack mounted as the layers settle into place.
export function showStack(figure, step, upgrade, failed, busy) {
  if (!figure.firstElementChild) figure.innerHTML = plates();
  const symbol = busy
    ? 'upload'
    : ['brand', 'account', 'lock', upgrade ? 'update' : 'key', failed ? 'update' : 'tick'][step];
  const offset = failed ? 0 : busy ? 76 : [0, 20, 40, 60, 100][step];
  figure.style.setProperty('--drop', offset + 'px');
  for (const icon of figure.querySelectorAll('[data-symbol]')) {
    icon.classList.toggle('visible', icon.dataset.symbol === symbol);
  }
}

export function celebrate() {
  if (
    !document.body.animate ||
    !document.defaultView.matchMedia('(prefers-reduced-motion: no-preference)').matches
  )
    return;
  const burst = document.createElement('div');
  burst.className = 'confetti';
  burst.setAttribute('aria-hidden', 'true');
  document.body.append(burst);
  const colors = ['#5365ff', '#22d3ee', '#ffb82e', '#19bd83', '#ff668c'];
  for (let i = 0; i < 80; i++) {
    const piece = document.createElement('i');
    piece.style.background = colors[i % colors.length];
    burst.append(piece);
    const side = i % 2 ? 1 : -1;
    const x = side * (46 - Math.random() * 55);
    const y = -15 - Math.random() * 42;
    piece.animate(
      [
        { transform: `translate(${side * 50}vw, 15vh)`, easing: 'ease-out' },
        {
          transform: `translate(${x}vw, ${y}vh) rotate(360deg) rotateX(240deg)`,
          offset: 0.36,
          easing: 'ease-in',
        },
        { transform: `translate(${x - side * 15}vw, 55vh) rotate(810deg) rotateX(700deg)` },
      ],
      { duration: 1500 + Math.random() * 850, delay: Math.random() * 280, fill: 'both' },
    );
  }
  setTimeout(() => burst.remove(), 2700);
}
