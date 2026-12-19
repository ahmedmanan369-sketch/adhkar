/* Bump CACHE on every deploy: assets are cache-first, so a new name is what
   makes an installed copy pick up the new files. */
var CACHE = 'adhkar-v21';
var REMIND_CACHE = 'adhkar-remind';
var REMIND_KEY = './__wird-reminder';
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

/* The daily wird reminder. The page owns the settings; it hands them over on
   every change and they are kept here so a background check can read them. */
function saveReminder(cfg) {
    return caches.open(REMIND_CACHE).then(function (cache) {
        return cache.put(REMIND_KEY, new Response(JSON.stringify(cfg), {
            headers: { 'Content-Type': 'application/json' }
        }));
    });
}

function loadReminder() {
    return caches.open(REMIND_CACHE).then(function (cache) {
        return cache.match(REMIND_KEY);
    }).then(function (hit) {
        return hit ? hit.json() : null;
    }).catch(function () { return null; });
}

var CAIRO = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function cairoNow() {
    var parts = CAIRO.formatToParts(new Date());
    var pick = function (type) {
        for (var i = 0; i < parts.length; i++) if (parts[i].type === type) return Number(parts[i].value);
        return 0;
    };
    return {
        day: pick('year') + '-' + (pick('month') < 10 ? '0' : '') + pick('month') +
            '-' + (pick('day') < 10 ? '0' : '') + pick('day'),
        minutes: pick('hour') * 60 + pick('minute')
    };
}

function checkReminder() {
    return loadReminder().then(function (cfg) {
        if (!cfg || !cfg.on) return;
        var now = cairoNow();
        if (cfg.doneToday) return;
        if (cfg.skipped === now.day || cfg.told === now.day) return;
        if (now.minutes < cfg.h * 60 + cfg.m) return;
        var pct = cfg.total ? Math.round((cfg.done / cfg.total) * 100) : 0;
        return self.registration.showNotification('فاضل ورد النهاردة', {
            body: 'الربع ' + cfg.pos + ' من ' + cfg.total + ' — ختمتك ' + pct + '٪',
            tag: 'adhkar-wird',
            dir: 'rtl',
            lang: 'ar',
            icon: './icon-192.png',
            badge: './icon-192.png',
            data: { url: './?set=' + encodeURIComponent('الورد') }
        }).then(function () {
            cfg.told = now.day;
            return saveReminder(cfg);
        });
    }).catch(function () {});
}

self.addEventListener('periodicsync', function (event) {
    if (event.tag === 'adhkar-wird') event.waitUntil(checkReminder());
});

self.addEventListener('message', function (event) {
    var data = event.data;
    if (data && typeof data === 'object' && data.type === 'wird-reminder') {
        event.waitUntil(saveReminder(data.cfg));
        return;
    }
    if (data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var target = (event.notification.data && event.notification.data.url) || './';
    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
            for (var i = 0; i < list.length; i++) {
                var client = list[i];
                if (client.url.indexOf(self.registration.scope) === 0 && 'focus' in client) {
                    return client.focus();
                }
            }
            if (self.clients.openWindow) return self.clients.openWindow(target);
        })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (keys) {
                return Promise.all(keys.map(function (key) {
                    if (key === CACHE || key === REMIND_CACHE) return Promise.resolve(false);
                    return caches.delete(key);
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
