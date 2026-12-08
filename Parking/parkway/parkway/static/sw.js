'use strict';
const VERSION = 'parkway-static-v1';
const STATIC = ['/static/offline.html', '/static/logo.svg', '/static/parking-hero.svg', '/static/parkway.css',
  '/static/vendor/jakarta.woff2', '/static/ui.js', '/static/student.js', '/static/staff.js', '/static/app.js'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(STATIC)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('parkway-static-') && key !== VERSION)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Do not cache account pages, APIs, QR images or CSRF tokens.
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/static/offline.html')));
  } else if (STATIC.includes(url.pathname)) {
    event.respondWith(fetch(req).catch(() => caches.match(url.pathname)));
  }
});
