/* Alkarma Gates — حضور الأمن: offline shell.
   Keeps the app itself on the phone so the link opens with no internet.
   Server calls are never cached: they either reach Supabase or they fail. */
'use strict';

var V = 'att-v67';
var SHELL = [
  './',
  './index.html',
  './app-v62.min.js',
  './styles-v47.min.css',
  './cairo-arabic.woff2',
  './cairo-latin.woff2',
  './logo-full-620.webp',
  './logo-full-620.jpg',
  './logo-mark-96.webp',
  './logo-mark-96.jpg',
  './favicon.svg',
  './manifest.webmanifest'
];

self.addEventListener('install', function (e) {
  /* all-or-nothing: a half-downloaded update must never take over the phone.
     If any shell file fails to download, drop the partial cache and fail the
     install, so the browser keeps running the version already on the phone. */
  e.waitUntil(
    caches.delete(V).then(function () {
      return caches.open(V);
    }).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' }));
      }));
    }).then(function () {
      return self.skipWaiting();
    }).catch(function (err) {
      return caches.delete(V).then(function () { throw err; }, function () { throw err; });
    })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return k === V ? null : caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;      /* Supabase etc: go to the network */
  if (url.pathname.indexOf('/attendance/') !== 0) return;

  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) {
        /* keep the copy fresh in the background when there is a network */
        fetch(req).then(function (r) {
          if (r && r.ok) caches.open(V).then(function (c) { c.put(req, r.clone()); });
        }).catch(function () {});
        return hit;
      }
      return fetch(req).then(function (r) {
        if (r && r.ok) {
          var copy = r.clone();
          caches.open(V).then(function (c) { c.put(req, copy); });
        }
        return r;
      }).catch(function () {
        if (req.mode === 'navigate') return caches.match('./index.html');
        throw new Error('offline');
      });
    })
  );
});
