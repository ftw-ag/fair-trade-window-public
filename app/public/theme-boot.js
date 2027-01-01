(function () {
  try {
    var stored = localStorage.getItem('ftw-ag:theme');
    var dark = stored === 'dark' ||
      (stored !== 'light' && window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var sleepy = localStorage.getItem('ftw-ag:sleepy') === 'true';
    document.documentElement.dataset.sleepy = sleepy ? 'true' : 'false';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark
      ? (sleepy ? '#0d0a07' : '#101214')
      : (sleepy ? '#f2eadc' : '#ffffff'));
  } catch (error) {
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.sleepy = 'false';
  }
})();
