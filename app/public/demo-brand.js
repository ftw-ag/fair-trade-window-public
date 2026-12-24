(function () {
  if (!/(^|\.)ftwiz\.com$/i.test(location.hostname) && !/ftwiz/i.test(location.hostname)) return;
  document.title = 'Private Demo';
  var description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute('content', 'Private testnet demo.');
  var neutral = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23c9a227'/%3E%3Ccircle cx='32' cy='32' r='12' fill='%2317120a'/%3E%3C/svg%3E";
  // The app ships several icon links; replace all of them so the demo host
  // never falls back to the FTW.AG mark.
  var icons = document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]');
  for (var i = 0; i < icons.length; i++) icons[i].setAttribute('href', neutral);
})();
