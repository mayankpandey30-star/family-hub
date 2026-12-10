// Keeps the app opening quickly, and lets it open with no signal (showing the last page it loaded).
// Family data and Google always come fresh from the network; only the app's own files are cached.
const CACHE = 'family-hub-v1';
const SHARE = 'fh-share'; // what was last shared in, until the app picks it up
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Shared in from another app (Android "Share to Family Hub"): keep it, then open "Add anything" to read it.
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share') { e.respondWith(takeShare(req)); return; }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // App pages: try the network first so updates show up, fall back to the saved copy.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); return r; }).catch(() => caches.match('/')));
    return;
  }
  // Built files have unique names, so a saved copy is always right.
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return r;
  })));
});

async function takeShare(req) {
  try {
    const form = await req.formData();
    await caches.delete(SHARE);
    const c = await caches.open(SHARE);
    const files = [];
    let i = 0;
    for (const f of form.getAll('files')) {
      if (!f || typeof f === 'string' || i >= 4) continue;
      const key = '/__share/f' + i++;
      await c.put(key, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } }));
      files.push({ key, name: f.name || 'Shared', type: f.type || '' });
    }
    const str = (k) => String(form.get(k) || '').slice(0, 20000);
    await c.put('/__share/meta', new Response(JSON.stringify({ title: str('title'), text: str('text'), url: str('url'), files }), { headers: { 'Content-Type': 'application/json' } }));
  } catch (e) {}
  return Response.redirect('/#add-shared', 303);
}
