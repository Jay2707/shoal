// Runs before first paint so a saved theme never flashes.
try { const t = localStorage.getItem('shoal-theme'); if (t) document.documentElement.dataset.theme = t; } catch {}
