// Service worker aplikace Úkoly (scope /nastenky): síť má přednost, mezipaměť
// slouží jen jako záloha pro start bez připojení. Data se nikdy neukládají.
const CACHE_NAME = 'housesmart-nastenky-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(['/nastenky']).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('housesmart-nastenky-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  // navigace: vždy aktuální aplikace, offline poslední známá verze
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/nastenky', clone));
          return response;
        })
        .catch(() => caches.match('/nastenky'))
    );
    return;
  }

  // statické soubory aplikace (hashované názvy) — síť, při výpadku mezipaměť
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/nastenky-icon')) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return response;
        })
        .catch(() => caches.match(event.request))
    );
  }
});

// oznámení do telefonu (web push) — doručuje serverová funkce
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'Úkoly', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Úkoly', {
      body: data.body || '',
      icon: '/nastenky-icon-192.png',
      badge: '/nastenky-icon-192.png',
      tag: data.tag || undefined,
      data: { link: data.link || '/nastenky' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/nastenky';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // odkaz do aplikace Úkoly: přepnout na běžící okno; jiný odkaz otevřít zvlášť
      if (link.startsWith('/nastenky')) {
        for (const client of clients) {
          if (new URL(client.url).pathname.startsWith('/nastenky') && 'focus' in client) {
            if ('navigate' in client) client.navigate(link).catch(() => {});
            return client.focus();
          }
        }
      }
      return self.clients.openWindow(link);
    })
  );
});
