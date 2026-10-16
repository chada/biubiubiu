// Copy buttons on code blocks, the theme menu, and closing open menus on outside clicks.
const THEME_KEY = 'biubiubiu-site-theme';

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
}

markTheme();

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
    choice.closest('details').removeAttribute('open');
    return;
  }
  for (const menu of document.querySelectorAll('details.dropdown[open]'))
    if (!menu.contains(event.target)) menu.removeAttribute('open');
});
