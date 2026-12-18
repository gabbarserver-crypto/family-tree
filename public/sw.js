/* Service worker: keeps the app installable (no caching, so you always get the latest app + live Supabase data)
   and shows push notifications (Chrome / PWA). The push payload comes from the send-push Edge Function. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', e => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (_) { try { p = { notification: { body: e.data.text() } }; } catch (__) {} }
  const d = p.data || {}, n = p.notification || {};
  const title = d.title || n.title || 'FamilyTree', body = d.body || n.body || '', page = d.page || '';
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (list.some(c => c.visibilityState === 'visible')) {            // app is open: let the page show an in-app toast
      list.forEach(c => c.postMessage({ type: 'ft-push', title, body, page }));
      return;
    }
    await self.registration.showNotification(title, { body, icon: '/assets/icon-192.png', badge: '/assets/favicon-64.png', data: { page } });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const page = (e.notification.data || {}).page || '';
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if ('focus' in c) { await c.focus(); c.postMessage({ type: 'ft-open', page }); return; }
    }
    await self.clients.openWindow('/' + (page ? '#' + page : ''));
  })());
});
