(function () {
  try {
    var stored = localStorage.getItem('ftw-ag:theme');
    var dark = stored === 'dark' ||
      (stored !== 'light' && window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#101214' : '#ffffff');
  } catch (error) {
    document.documentElement.dataset.theme = 'light';
  }
})();
