// Loaded blocking in <head> so a saved light/dark choice applies before first paint.
// No saved choice (or no storage) means "system": no data-theme, CSS follows prefers-color-scheme.
try {
  const theme = localStorage.getItem('biubiubiu-site-theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {}
