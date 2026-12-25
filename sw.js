// Scanner: funziona anche senza internet.
// La pagina viene presa dalla rete quando c'è (così arrivano gli aggiornamenti),
// altrimenti dalla copia salvata. Librerie e modelli scaricati una volta restano in memoria.
const CACHE = 'scanner-offline-v1';
const LIBS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'storage.googleapis.com'];
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './pc.html', './pc.webmanifest', './pc-link.js', './peerjs.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // solo le copie vecchie di Scanner: allo stesso indirizzo ci sono anche altre app
    for (const k of await caches.keys()) if (k.startsWith('scanner-') && k !== CACHE) await caches.delete(k);
    const c = await caches.open(CACHE);
    for (const q of await c.keys()) { const h = new URL(q.url).host; if (h !== self.location.host && !LIBS.includes(h)) await c.delete(q); }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin) {
    // App: prima la rete, poi la copia salvata. Se la rete è lentissima la pagina si apre subito dalla copia
    const page = req.mode === 'navigate';
    const net = (async () => {
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone(), c = await caches.open(CACHE);
        await c.put(url.pathname.endsWith('/pc.html') ? './pc.html' : page || url.pathname.endsWith('/') ? './' : req, copy);
      }
      return res;
    })();
    e.waitUntil(net.catch(() => {}));
    e.respondWith((async () => {
      const saved = async () => { const c = await caches.open(CACHE); return (await c.match(req, { ignoreSearch: true })) || (page ? await c.match('./') : undefined); };
      try {
        if (!page) return await net;
        return await Promise.race([net, new Promise((ok, no) => setTimeout(async () => { const s = await saved(); if (s) ok(s); }, 3500))]);
      } catch (_) { return (await saved()) || Response.error(); }
    })());
    return;
  }

  // Librerie da CDN (PDF, zip, lettura testo): prima la copia salvata, poi la rete
  if (!LIBS.includes(url.host)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreVary: true });
    if (hit && (hit.type !== 'opaque' || req.mode === 'no-cors')) return hit;
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') c.put(req, res.clone()).catch(() => {});
    return res;
  })());
});
