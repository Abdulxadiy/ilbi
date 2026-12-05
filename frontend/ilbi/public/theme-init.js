// Applies the saved colour theme before the first paint. It is a file of its own
// so that the site can forbid inline scripts (Content-Security-Policy: script-src 'self').
(function() {
  try {
    var saved = localStorage.getItem('ilbi_theme');
    if (saved === null) {
      saved = localStorage.getItem('inventra_theme');
      if (saved !== null) localStorage.setItem('ilbi_theme', saved);
    }
    var theme = saved === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
  } catch {
    // Storage can be blocked; the default theme stays.
  }
})();
