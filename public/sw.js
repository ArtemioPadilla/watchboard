// Watchboard Service Worker
// Strategy: cache-first for static assets, network-first for HTML, stale-while-revalidate for data JSON
const CACHE_VERSION = 'wb-v3';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const HTML_CACHE = `${CACHE_VERSION}-html`;
const DATA_CACHE = `${CACHE_VERSION}-data`;

const STATIC_EXTENSIONS = [
  '.css', '.js', '.woff', '.woff2', '.png', '.jpg', '.jpeg',
  '.svg', '.webp', '.ico', '.gif', '.avif',
];

function isStaticAsset(url) {
  const pathname = new URL(url).pathname;
  // Fonts, images, textures, Cesium workers, compiled JS/CSS bundles
  return STATIC_EXTENSIONS.some(ext => pathname.endsWith(ext))
    || pathname.includes('/fonts/')
    || pathname.includes('/textures/')
    || pathname.includes('/cesium/');
}

function isDataFile(url) {
  const pathname = new URL(url).pathname;
  return pathname.endsWith('.json') && !pathname.endsWith('manifest.json');
}

function isHTMLNavigation(request) {
  return request.mode === 'navigate'
    || (request.headers.get('accept') || '').includes('text/html');
}

// --- Install: precache nothing, let runtime caching handle it ---
self.addEventListener('install', event => {
  self.skipWaiting();
});

// --- Activate: clean old caches ---
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key.startsWith('wb-') && !key.startsWith(CACHE_VERSION))
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// --- Fetch handler ---
self.addEventListener('fetch', event => {
  const { request } = event;

  // Only handle GET requests
  if (request.method !== 'GET') return;

  // Skip cross-origin requests (APIs, CDNs we don't control)
  if (!request.url.startsWith(self.location.origin)) return;

  if (isHTMLNavigation(request)) {
    // Network-first for HTML pages — fall back to cache for offline
    event.respondWith(networkFirst(request, HTML_CACHE));
  } else if (isDataFile(request.url)) {
    // Stale-while-revalidate for JSON data files
    event.respondWith(staleWhileRevalidate(request, DATA_CACHE));
  } else if (isStaticAsset(request.url)) {
    // Cache-first for static assets (CSS, JS, fonts, images, textures)
    event.respondWith(cacheFirst(request, STATIC_CACHE));
  }
  // All other requests: let the browser handle normally (no interception)
});

// --- Strategies ---

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Offline and not in cache — return a basic offline response
    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
  }
}

/**
 * A page is the same file whatever follows its "?": the map writes the view in
 * the address as it is used, and the topic just read did not open without a
 * network because that exact address had never been fetched.
 */
function pageKey(request) {
  const url = new URL(request.url);
  return url.origin + url.pathname;
}

async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    // A redirect cannot be answered from a cache to a navigation.
    if (response.ok && !response.redirected) {
      const cache = await caches.open(cacheName);
      cache.put(pageKey(request), response.clone());
    }
    return response;
  } catch {
    const key = pageKey(request);
    for (const at of key.endsWith('/') ? [key] : [key, key + '/']) {
      const cached = await caches.match(at, { ignoreSearch: true });
      if (cached) return cached;
    }
    return offlinePage(new URL(request.url).pathname);
  }
}

const OFFLINE_WORDS = {
  en: ['You are offline', 'This page has not been opened on this device before, so there is no copy of it. The ones you have read do open.', 'Back to what I was reading', 'Try again'],
  es: ['Sin conexión', 'Esta página no se había abierto en este dispositivo, así que no hay copia. Las que ya leíste sí abren.', 'Volver a lo que leía', 'Reintentar'],
  fr: ['Hors connexion', 'Cette page n’avait jamais été ouverte sur cet appareil : il n’y en a pas de copie. Celles que vous avez lues s’ouvrent.', 'Revenir à ma lecture', 'Réessayer'],
  pt: ['Sem conexão', 'Esta página ainda não tinha sido aberta neste aparelho, então não há cópia. As que você já leu abrem.', 'Voltar ao que eu lia', 'Tentar de novo'],
};

/** Nothing saved for the address: say so in the language of the page, with a way back. */
function offlinePage(pathname) {
  const lang = (/^\/(es|fr|pt)\//.exec(pathname) || [])[1] || 'en';
  const [title, text, back, retry] = OFFLINE_WORDS[lang];
  const home = lang === 'en' ? '/' : `/${lang}/`;
  return new Response(
    `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Watchboard</title>`
    + '<style>body{background:#0a0b0e;color:#e8e9ed;font:1rem/1.5 "DM Sans",system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh}'
    + 'main{max-width:30rem;padding:24px}h1{font-size:1.75rem;line-height:1.2;margin:0 0 12px}p{margin:0 0 24px}'
    + 'button,a{display:inline-block;font:inherit;color:inherit;background:none;border:1px solid #9498a8;border-radius:999px;padding:10px 18px;margin:0 8px 8px 0;cursor:pointer;text-decoration:none}'
    + '.main{background:#e8e9ed;color:#0a0b0e;border-color:#e8e9ed}</style></head>'
    + `<body><main><h1>${title}</h1><p>${text}</p>`
    + `<button class="main" type="button" onclick="history.length>1?history.back():location.assign('${home}')">${back}</button>`
    + `<button type="button" onclick="location.reload()">${retry}</button></main></body></html>`,
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  // Fire off revalidation in the background
  const fetchPromise = fetch(request).then(response => {
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => cached);

  // Return cached immediately if available, otherwise wait for network
  return cached || fetchPromise;
}

// --- Push Notification handlers ---

self.addEventListener('push', event => {
  if (!event.data) return;

  let payload;
  try {
    payload = event.data.json();
  } catch {
    payload = {
      title: 'Watchboard Update',
      body: event.data.text(),
    };
  }

  const { title, body, icon, image, url, tag, tracker } = payload;

  const notificationOptions = {
    body: body || '',
    icon: icon || '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: tag || `wb-${tracker || 'update'}-${Date.now()}`,
    data: { url: url || '/' },
    vibrate: [200, 100, 200],
  };

  // Add image if available (shows large image in notification on supported platforms)
  if (image) {
    notificationOptions.image = image;
  }

  event.waitUntil(
    self.registration.showNotification(title || 'Watchboard', notificationOptions)
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();

  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      // Focus an existing tab if one is open on the site. One this worker does
      // not control refuses to navigate: the story then opens in a new tab.
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.navigate(targetUrl)
            .then((c) => (c || client).focus())
            .catch(() => clients.openWindow(targetUrl));
        }
      }
      // Otherwise open a new tab
      return clients.openWindow(targetUrl);
    })
  );
});
