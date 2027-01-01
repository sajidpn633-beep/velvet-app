// Velvet V29: Background Push Notification Service Worker (FCM)
self.addEventListener('push', (event) => {
  let data = { title: 'Velvet', body: 'New message', url: './' };
  try {
    const payload = event.data ? event.data.json() : {};
    const n = payload.notification || payload.data || {};
    data = {
      title: n.title || payload.title || 'Velvet',
      body: n.body || payload.body || 'New message',
      url: n.url || './',
      tag: n.tag || 'velvet-msg'
    };
  } catch {
    if (event.data) data.body = event.data.text() || 'New message';
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: true,
      vibrate: [180, 90, 180],
      data: { url: data.url }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow(target);
    })
  );
});
