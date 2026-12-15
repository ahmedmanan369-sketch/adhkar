/* Bump CACHE on every deploy: assets are cache-first, so a new name is what
   makes an installed copy pick up the new files. */
var CACHE = 'adhkar-v19';
var ASSETS = [
    './',
    './index.html',
    './app.css',
    './app.js',
    './fonts/amiri-regular.css',
    './fonts/amiri-bold.css',
    './fonts/amiri-quran.css',
    './data.js',
    './prayers.js',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

self.addEventListener('install', function (event) {
    // No skipWaiting on purpose: a new version installs, then waits until the
    // page offers it. An update must never reload the app mid-read.
    event.waitUntil(
        caches.open(CACHE)
            .then(function (cache) {
                return Promise.all(ASSETS.map(function (url) {
                    // cache: 'reload' skips the browser's HTTP cache, so a deploy
                    // never gets precached with yesterday's files
                    return fetch(new Request(url, { cache: 'reload' }))
                        .then(function (response) {
                            if (response && response.ok) return cache.put(url, response);
                        })
                        .catch(function () { /* one missing file must not kill offline */ });
                }));
            })
    );
});

self.addEventListener('message', function (event) {
    if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (keys) {
                return Promise.all(keys.map(function (key) {
                    return key === CACHE ? Promise.resolve(false) : caches.delete(key);
                }));
            })
            .then(function () { return self.clients.claim(); })
    );
});

function fromCache(request) {
    return caches.match(request, { ignoreSearch: true });
}

self.addEventListener('fetch', function (event) {
    var request = event.request;
    if (request.method !== 'GET') return;

    if (request.mode === 'navigate') {
        event.respondWith(
            fetch(request, { cache: 'no-cache' }).then(function (response) {
                if (response && response.ok) {
                    var copy = response.clone();
                    caches.open(CACHE).then(function (cache) { cache.put('./index.html', copy); });
                }
                return response;
            }).catch(function () {
                return fromCache('./index.html').then(function (hit) {
                    return hit || fromCache('./');
                });
            })
        );
        return;
    }

    event.respondWith(
        fromCache(request).then(function (hit) {
            if (hit) return hit;
            return fetch(request).then(function (response) {
                if (response && response.ok && response.type === 'basic') {
                    var copy = response.clone();
                    caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
                }
                return response;
            });
        })
    );
});
