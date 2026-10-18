// Copy buttons on code blocks, the theme menu, and closing open menus on outside clicks.
const THEME_KEY = 'biubiubiu-site-theme';
const systemDark = matchMedia('(prefers-color-scheme: dark)');

// The app screens take their colours from the page; .dark is only for their dark: variants.
function markAppShots() {
  const theme = document.documentElement.dataset.theme;
  const dark = theme ? theme === 'dark' : systemDark.matches;
  for (const shot of document.querySelectorAll('.app-shot'))
    shot.shadowRoot?.querySelector('.shot-root')?.classList.toggle('dark', dark);
}

// The hero video comes in a light and a dark cut; switching keeps the place in the loop.
const heroVideo = document.querySelector('.hero-video');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function markHeroVideo() {
  if (!heroVideo) return;
  const theme = document.documentElement.dataset.theme;
  const cut = (theme ? theme === 'dark' : systemDark.matches) ? 'dark' : 'light';
  if (heroVideo.dataset.themeCut === cut) return;
  const base = heroVideo.dataset.video;
  const time = heroVideo.currentTime;
  const playing = !heroVideo.paused;
  heroVideo.dataset.themeCut = cut;
  heroVideo.poster = `${base}-${cut}.jpg`;
  if (!heroVideo.currentSrc) return;
  heroVideo.src = `${base}-${cut}.mp4`;
  heroVideo.addEventListener('loadedmetadata', () => (heroVideo.currentTime = time), { once: true });
  if (playing) heroVideo.play().catch(() => {});
}

function markTheme() {
  const current = document.documentElement.dataset.theme || 'system';
  for (const button of document.querySelectorAll('[data-theme-choice]'))
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === current));
}

function setTheme(choice) {
  if (choice === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
  try {
    if (choice === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {}
  markTheme();
  markAppShots();
  markHeroVideo();
}

markTheme();
markAppShots();
markHeroVideo();
systemDark.addEventListener('change', () => {
  markAppShots();
  markHeroVideo();
});

// The video loads once the hero is on screen, plays while it is in view and pauses otherwise.
// With reduced motion it stays on its poster, with controls to play it on request.
if (heroVideo) {
  if (reducedMotion.matches) heroVideo.controls = true;
  new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return heroVideo.pause();
      if (!heroVideo.currentSrc) {
        heroVideo.src = `${heroVideo.dataset.video}-${heroVideo.dataset.themeCut}.mp4`;
        heroVideo.preload = reducedMotion.matches ? 'metadata' : 'auto';
      }
      if (!reducedMotion.matches) heroVideo.play().catch(() => {});
    },
    { threshold: 0.25 }
  ).observe(heroVideo);
}

// Each app screen is laid out at phone width and zoomed to its frame, like a screenshot.
const PHONE_WIDTH = 390;
const fitShots = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const root = entry.target.shadowRoot?.querySelector('.shot-root');
    if (!root) continue;
    const zoom = entry.contentRect.width / PHONE_WIDTH;
    root.classList.add('scaled');
    root.style.zoom = zoom;
    root.style.height = `${entry.contentRect.height / zoom}px`;
  }
});
for (const shot of document.querySelectorAll('.app-shot')) fitShots.observe(shot);

document.addEventListener('click', (event) => {
  const copy = event.target.closest('.copy');
  if (copy) {
    const text = copy.closest('.code').querySelector('code').innerText;
    navigator.clipboard.writeText(text).then(() => {
      const label = copy.textContent;
      copy.textContent = copy.dataset.copied;
      setTimeout(() => (copy.textContent = label), 1500);
    });
    return;
  }
  const choice = event.target.closest('[data-theme-choice]');
  if (choice) {
    setTheme(choice.dataset.themeChoice);
    choice.closest('details')?.removeAttribute('open');
    return;
  }
  for (const menu of document.querySelectorAll('details.dropdown[open]'))
    if (!menu.contains(event.target)) menu.removeAttribute('open');
});

// Each feature mock plays what its feature does, once, when it is mostly in view.
const playOnView = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      playOnView.unobserve(entry.target);
    }
  },
  { threshold: 0.6 }
);
for (const art of document.querySelectorAll('.bento-art')) playOnView.observe(art);
