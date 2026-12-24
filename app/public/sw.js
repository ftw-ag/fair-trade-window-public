self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json?.() ?? {}; } catch {}
  event.waitUntil(self.registration.showNotification(data.title || 'FTW offer update', {
    body: data.body || 'Open FTW to review your offer.',
    tag: data.tag || 'ftw-offer',
    data: { url: data.url || 'https://ftw.ag/' },
    icon: '/icon-192.png',
    badge: '/favicon.ico',
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || 'https://ftw.ag/';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const existing = list.find((client) => client.url.startsWith('https://ftw.ag/'));
    if (existing) return existing.focus();
    return clients.openWindow(url);
  }));
});
