(function () {
    'use strict';

    var KEY = 'adhkar.v2';
    var LEGACY_KEY = 'adhkar.v1';
    var SETS = window.ADHKAR_SETS || ['صباح', 'مساء'];
    var ADHKAR = window.ADHKAR || {};
    var TZ = 'Africa/Cairo';
    var WIRD = 'الورد';
    var WIRD_BASE = '2026-12-10';   // rub 1 on this day, one rub per day
    var WIRD_COUNT = 240;

    /* Prayer times come from the checked table in prayers.js
       (6th of October City, Egyptian General Authority of Survey).
       Nothing here is computed: the app only converts a table entry into a
       real instant so the countdown survives Cairo's DST changes. */
    var RAW = (window.PRAYER_RAW || '').trim();
    var BY_DATE = {};

    function minutesOf(hhmm) {
        var bits = hhmm.split(':');
        return Number(bits[0]) * 60 + Number(bits[1]);
    }

    if (RAW) {
        RAW.split('\n').forEach(function (line) {
            var p = line.trim().split(/\s+/);
            if (p.length < 7) return;
            BY_DATE[p[0]] = {
                fajr: minutesOf(p[1]),
                dhuhr: minutesOf(p[3]),
                asr: minutesOf(p[4]),
                maghrib: minutesOf(p[5]),
                isha: minutesOf(p[6])
            };
        });
    }

    var partsFmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
    var dayFmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
    });
    var hmFmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });

    function dayOf(ms) { return dayFmt.format(new Date(ms)); }

    function pad(n) { return (n < 10 ? '0' : '') + n; }

    function addDays(day, count) {
        var p = day.split('-').map(Number);
        var moved = new Date(Date.UTC(p[0], p[1] - 1, p[2] + count));
        return moved.getUTCFullYear() + '-' + pad(moved.getUTCMonth() + 1) + '-' + pad(moved.getUTCDate());
    }

    function isFriday(day) {
        var p = day.split('-').map(Number);
        return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() === 5;
    }

    function cairoOffset(instant) {
        var parts = partsFmt.formatToParts(new Date(instant));
        var pick = function (type) {
            for (var i = 0; i < parts.length; i++) if (parts[i].type === type) return Number(parts[i].value);
            return 0;
        };
        return Date.UTC(pick('year'), pick('month') - 1, pick('day'),
            pick('hour'), pick('minute'), pick('second')) - instant;
    }

    function instantOf(day, minutes) {
        var p = day.split('-').map(Number);
        var wall = Date.UTC(p[0], p[1] - 1, p[2], Math.floor(minutes / 60), minutes % 60, 0);
        var guess = wall - cairoOffset(wall);
        return wall - cairoOffset(guess);
    }

    function clockOf(ms) {
        var bits = hmFmt.format(new Date(ms)).split(':');
        var h = Number(bits[0]);
        var m = Number(bits[1]);
        var suffix = h < 12 ? 'ص' : 'م';
        var shown = h % 12;
        if (shown === 0) shown = 12;
        return shown + ':' + pad(m) + ' ' + suffix;
    }

    var prayerCache = { day: null, list: null };

    function prayersFor(day) {
        if (prayerCache.day === day) return prayerCache.list;
        var row = BY_DATE[day];
        var list = null;
        if (row) {
            list = [
                { key: 'fajr', name: 'الفجر', at: instantOf(day, row.fajr) },
                { key: 'dhuhr', name: isFriday(day) ? 'الجمعة' : 'الظهر', at: instantOf(day, row.dhuhr) },
                { key: 'asr', name: 'العصر', at: instantOf(day, row.asr) },
                { key: 'maghrib', name: 'المغرب', at: instantOf(day, row.maghrib) },
                { key: 'isha', name: 'العشاء', at: instantOf(day, row.isha) }
            ];
        }
        prayerCache = { day: day, list: list };
        return list;
    }

    /* The adhkar day turns over at Fajr, not at midnight. */
    function sessionDay(now) {
        var day = dayOf(now);
        var list = prayersFor(day);
        if (!list) {
            // no table row (past 2028): fall back to a plain 4am rollover
            return now < instantOf(day, 240) ? addDays(day, -1) : day;
        }
        return now < list[0].at ? addDays(day, -1) : day;
    }

    function pickSet(now) {
        var list = prayersFor(dayOf(now));
        if (!list) {
            var hour = Number(hmFmt.format(new Date(now)).split(':')[0]);
            return hour >= 4 && hour < 13 ? 'صباح' : 'مساء';
        }
        return now >= list[0].at && now < list[2].at ? 'صباح' : 'مساء';
    }

    /* ---------------- saved state ---------------- */

    var storageOk = true;

    function blankCounts() {
        var counts = {};
        SETS.forEach(function (name) {
            counts[name] = ADHKAR[name].map(function () { return 0; });
        });
        return counts;
    }

    function emptyState(day) {
        var idx = {};
        SETS.forEach(function (name) { idx[name] = 0; });
        return { v: 2, day: day, set: null, idx: idx, c: blankCounts(), wirdView: null, wirdDone: '', wirdDay: '' };
    }

    function normalize(raw, day, legacy) {
        if (!raw || typeof raw !== 'object') return emptyState(day);
        if (!legacy && raw.day !== day) return emptyState(day);
        var next = emptyState(day);
        if (SETS.indexOf(raw.set) >= 0 || raw.set === WIRD) next.set = raw.set;
        var view = Number(raw.wirdView);
        if (isFinite(view) && view >= 1 && view <= WIRD_COUNT) next.wirdView = Math.floor(view);
        if (typeof raw.wirdDone === 'string') next.wirdDone = raw.wirdDone;
        if (typeof raw.wirdDay === 'string') next.wirdDay = raw.wirdDay;
        SETS.forEach(function (name) {
            var stored = raw.c && Array.isArray(raw.c[name]) ? raw.c[name] : [];
            next.c[name] = ADHKAR[name].map(function (item, i) {
                var value = Number(stored[i]);
                if (!isFinite(value) || value <= 0) return 0;
                return Math.min(Math.floor(value), item.n);
            });
            var at = legacy ? (raw.set === name ? raw.idx : 0) : (raw.idx && raw.idx[name]);
            at = Number(at);
            if (isFinite(at)) next.idx[name] = Math.min(Math.max(0, Math.floor(at)), ADHKAR[name].length);
        });
        return next;
    }

    function read() {
        try {
            var raw = window.localStorage.getItem(KEY);
            if (raw) return normalize(JSON.parse(raw), sessionDay(Date.now()), false);
            var old = window.localStorage.getItem(LEGACY_KEY);
            if (old) return normalize(JSON.parse(old), sessionDay(Date.now()), true);
        } catch (e) {
            storageOk = false;
        }
        return emptyState(sessionDay(Date.now()));
    }

    var state = read();
    if (!state.set) state.set = pickSet(Date.now());

    /* home-screen shortcuts land here: ./?set=الصباح */
    (function fromQuery() {
        try {
            var m = /[?&]set=([^&]+)/.exec(window.location.search);
            if (!m) return;
            var name = decodeURIComponent(m[1]);
            if (SETS.indexOf(name) >= 0 || name === WIRD) state.set = name;
        } catch (e) {}
    })();

    function save() {
        try {
            window.localStorage.setItem(KEY, JSON.stringify(state));
        } catch (e) {
            storageOk = false;
        }
    }

    /* ---------------- elements ---------------- */

    function id(name) { return document.getElementById(name); }

    var TAB_LABEL = {
        'الاستيقاظ': 'الاستيقاظ',
        'صباح': 'الصباح',
        'مساء': 'المساء',
        'بعد الصلاة': 'بعد الصلاة',
        'النوم': 'النوم',
        'الورد': 'الورد'
    };

    (function buildTabs() {
        var box = id('tabs');
        SETS.concat([WIRD]).forEach(function (name) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'tab';
            button.dataset.set = name;
            button.setAttribute('aria-pressed', 'false');
            button.textContent = TAB_LABEL[name] || name;
            box.appendChild(button);
        });
    })();

    var el = {
        prayers: id('prayers'),
        nextName: id('nextName'),
        nextTime: id('nextTime'),
        nextTomorrow: id('nextTomorrow'),
        countdown: id('countdown'),
        strip: id('strip'),
        top: id('top'),
        tabs: Array.prototype.slice.call(document.querySelectorAll('.tab')),
        progress: id('progress'),
        bar: id('bar'),
        barfill: id('barfill'),
        storage: id('storage'),
        read: id('read'),
        name: id('name'),
        text: id('text'),
        note: id('note'),
        src: id('src'),
        tapbar: id('tapbar'),
        tap: id('tap'),
        fill: id('fill'),
        count: id('count'),
        hint: id('hint'),
        plus: id('plus'),
        undo: id('undo'),
        nav: id('nav'),
        prev: id('prev'),
        next: id('next'),
        done: id('done'),
        doneSub: id('doneSub'),
        again: id('again'),
        theme: id('theme'),
        readprog: id('readprog'),
        goWird: id('goWird'),
        themeIcon: id('themeIcon'),
        wird: id('wird'),
        wirdTitle: id('wirdTitle'),
        wirdSub: id('wirdSub'),
        wirdBody: id('wirdBody'),
        wirdMsg: id('wirdMsg'),
        wirdRetry: id('wirdRetry'),
        updatePill: id('updatePill'),
        wirdbar: id('wirdbar'),
        wirdPrev: id('wirdPrev'),
        wirdNext: id('wirdNext'),
        wirdDone: id('wirdDone'),
        wirdToday: id('wirdToday'),
        surahs: id('surahs'),
        surahTitle: id('surahTitle'),
        surahSub: id('surahSub'),
        surahBody: id('surahBody'),
        surahbar: id('surahbar'),
        surahBack: id('surahBack'),
        openSurahs: id('openSurahs')
    };

    /* ---------------- adhkar ---------------- */

    function buzz(pattern) {
        try {
            if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
        } catch (e) { /* vibration is optional */ }
    }


    function renderBody(text) {
        el.text.textContent = '';
        var lines = String(text).split('\n');
        lines.forEach(function (line, index) {
            if (index) el.text.appendChild(document.createElement('br'));
            if (/^\s*سورة\s/.test(line)) {
                var head = document.createElement('span');
                head.className = 'text-head';
                head.textContent = line.trim();
                el.text.appendChild(head);
            } else {
                el.text.appendChild(document.createTextNode(line));
            }
        });
    }

    function render() {
        el.tabs.forEach(function (tab) {
            var on = tab.dataset.set === state.set;
            tab.classList.toggle('is-on', on);
            tab.setAttribute('aria-pressed', on ? 'true' : 'false');
            if (on && tab.scrollIntoView) {
                try { tab.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {}
            }
        });

        if (state.set === WIRD) {
            renderWird();
            updateReadProgress();
            return;
        }

        el.wird.hidden = true;
        el.wirdbar.hidden = true;
        el.surahs.hidden = true;
        el.surahbar.hidden = true;
        el.progress.hidden = false;
        el.bar.hidden = false;

        var list = ADHKAR[state.set];
        var at = state.idx[state.set];
        var finished = at >= list.length;

        var doneCount = finished ? list.length : at;
        el.progress.textContent = finished
            ? 'خلصت أذكار ' + state.set
            : 'الذكر ' + (at + 1) + ' من ' + list.length;
        var pct = Math.round((doneCount / list.length) * 100);
        el.barfill.style.width = pct + '%';
        el.bar.setAttribute('aria-valuenow', String(pct));

        if (!storageOk) {
            el.storage.hidden = false;
            el.storage.textContent = 'مش قادر أحفظ مكانك في المتصفح ده.';
        }

        if (finished) {
            el.read.hidden = true;
            el.tapbar.hidden = true;
            el.nav.hidden = true;
            el.done.hidden = false;
            el.doneSub.textContent = 'كل أذكار ' + state.set + ' خلصت، ' + arabicNumber(list.length) + ' ذكر.';
            if (el.goWird) el.goWird.hidden = state.wirdDone === sessionDay(Date.now());
            updateReadProgress();
            return;
        }

        var item = list[at];
        var count = state.c[state.set][at];
        var reached = count >= item.n;

        el.done.hidden = true;
        el.read.hidden = false;
        el.tapbar.hidden = false;
        el.nav.hidden = false;

        el.name.textContent = item.t;
        renderBody(item.x);
        if (item.note) {
            el.note.hidden = false;
            el.note.textContent = item.note;
        } else {
            el.note.hidden = true;
        }

        el.openSurahs.hidden = !(item.surahs && item.surahs.length);

        if (item.src) {
            el.src.hidden = false;
            el.src.textContent = 'المصدر: ' + item.src;
        } else {
            el.src.hidden = true;
        }

        el.tap.classList.toggle('is-done', reached);
        el.count.textContent = reached ? '✓' : count + ' / ' + item.n;
        el.hint.textContent = reached ? 'دوس للذكر اللي بعده' : 'دوس بعد كل مرة';
        el.fill.style.width = Math.min(100, Math.round((count / item.n) * 100)) + '%';
        el.tap.setAttribute('aria-label', reached
            ? 'خلصت الذكر ده، دوس للذكر اللي بعده'
            : 'عدّاد التكرار: ' + count + ' من ' + item.n + '. دوس بعد كل مرة');

        el.plus.hidden = !(item.n >= 20 && !reached);
        el.undo.hidden = count === 0;
        el.prev.disabled = at === 0;
        el.next.disabled = false;
        updateReadProgress();
    }

    function scrollToTop() {
        try {
            el.top.scrollIntoView({ block: 'start', behavior: 'smooth' });
        } catch (e) {
            window.scrollTo(0, 0);
        }
    }

    function goTo(index, keepScroll) {
        var list = ADHKAR[state.set];
        var before = state.idx[state.set];
        state.idx[state.set] = Math.min(Math.max(0, index), list.length);
        save();
        render();
        if (!keepScroll && state.idx[state.set] !== before) scrollToTop();
    }

    function chooseSet(name) {
        if (name === state.set) return;
        state.set = name;
        save();
        render();
        scrollToTop();
    }

    function tap() {
        reading = true;
        keepAwake();
        var list = ADHKAR[state.set];
        var at = state.idx[state.set];
        if (at >= list.length) return;
        var item = list[at];
        var count = state.c[state.set][at];

        if (count >= item.n) {
            buzz(10);
            goTo(at + 1);
            return;
        }

        var next = Math.min(count + 1, item.n);
        state.c[state.set][at] = next;
        buzz(next === item.n ? [30, 50, 30, 50, 90] : 12);
        save();
        render();
    }

    function addTen() {
        var list = ADHKAR[state.set];
        var at = state.idx[state.set];
        if (at >= list.length) return;
        var item = list[at];
        var next = Math.min(state.c[state.set][at] + 10, item.n);
        state.c[state.set][at] = next;
        buzz(next === item.n ? [30, 50, 30, 50, 90] : 12);
        save();
        render();
    }

    function resetOne() {
        state.c[state.set][state.idx[state.set]] = 0;
        save();
        render();
    }

    function restart() {
        state.c[state.set] = ADHKAR[state.set].map(function () { return 0; });
        state.idx[state.set] = 0;
        save();
        render();
        scrollToTop();
    }

    el.tap.addEventListener('click', tap);
    el.plus.addEventListener('click', addTen);
    el.undo.addEventListener('click', resetOne);
    el.prev.addEventListener('click', function () { goTo(state.idx[state.set] - 1); });
    el.next.addEventListener('click', function () { goTo(state.idx[state.set] + 1); });
    el.again.addEventListener('click', restart);
    if (el.goWird) el.goWird.addEventListener('click', function () { chooseSet(WIRD); });
    window.addEventListener('resize', function () { updateReadProgress(); });
    el.tabs.forEach(function (tab) {
        tab.addEventListener('click', function () { chooseSet(tab.dataset.set); });
    });


    /* ---------------- reading progress ---------------- */

    function updateReadProgress() {
        if (!el.readprog) return;
        var target = state.set === WIRD ? el.wirdBody : el.read;
        if (!target || target.hidden) {
            el.readprog.classList.remove('is-on');
            return;
        }
        var box = target.getBoundingClientRect();
        var span = box.height - window.innerHeight + 120;
        if (span < 80) {
            el.readprog.classList.remove('is-on');
            return;
        }
        var seen = Math.min(Math.max(-box.top + 100, 0), span);
        var ratio = seen / span;
        el.readprog.classList.add('is-on');
        el.readprog.style.transform = 'scaleX(' + Math.min(1, Math.max(0.001, ratio)).toFixed(4) + ')';
    }

    var progressTick = false;
    window.addEventListener('scroll', function () {
        if (progressTick) return;
        progressTick = true;
        window.requestAnimationFrame(function () {
            progressTick = false;
            updateReadProgress();
        });
    }, { passive: true });

    /* ---------------- theme ---------------- */

    var THEME_KEY = 'adhkar.theme';
    var THEME_ORDER = ['auto', 'dark', 'light'];
    var THEME_LABEL = {
        auto: 'الوضع الليلي: تلقائي مع النظام. دوس للتغيير',
        dark: 'الوضع الليلي مفعّل. دوس للتغيير',
        light: 'الوضع النهاري مفعّل. دوس للتغيير'
    };
    var THEME_ICON = {
        auto: 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM12 3.6v16.8',
        dark: 'M20.6 13.4A8.6 8.6 0 1 1 10.6 3.4a6.8 6.8 0 0 0 10 10z',
        light: 'M12 7.6a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 0 0 0-8.8zM12 2.4v2.2M12 19.4v2.2M4.2 12H2M22 12h-2.2M6.1 6.1 4.5 4.5M19.5 19.5l-1.6-1.6M6.1 17.9l-1.6 1.6M19.5 4.5l-1.6 1.6'
    };

    function readTheme() {
        try {
            var v = window.localStorage.getItem(THEME_KEY);
            return THEME_ORDER.indexOf(v) >= 0 ? v : 'auto';
        } catch (e) {
            return 'auto';
        }
    }

    function paintTheme(mode) {
        var root = document.documentElement;
        if (mode === 'dark' || mode === 'light') root.setAttribute('data-theme', mode);
        else root.removeAttribute('data-theme');
        var meta = document.querySelector('meta[name="theme-color"]');
        var dark = mode === 'dark' || (mode === 'auto' && window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches);
        if (meta) meta.setAttribute('content', dark ? '#191513' : '#fdfcfb');
        if (el.themeIcon) el.themeIcon.setAttribute('d', THEME_ICON[mode]);
        if (el.theme) {
            el.theme.setAttribute('aria-label', THEME_LABEL[mode]);
            el.theme.title = THEME_LABEL[mode];
        }
    }

    var themeMode = readTheme();
    paintTheme(themeMode);

    if (el.theme) {
        el.theme.addEventListener('click', function () {
            themeMode = THEME_ORDER[(THEME_ORDER.indexOf(themeMode) + 1) % THEME_ORDER.length];
            try { window.localStorage.setItem(THEME_KEY, themeMode); } catch (e) {}
            paintTheme(themeMode);
            buzz(8);
        });
    }

    /* ---------------- keep the screen awake while reading ---------------- */

    var wakeLock = null;
    var reading = false;

    function keepAwake() {
        if (!reading || document.hidden || !navigator.wakeLock || wakeLock) return;
        try {
            navigator.wakeLock.request('screen').then(function (lock) {
                wakeLock = lock;
                lock.addEventListener('release', function () { wakeLock = null; });
            }).catch(function () {});
        } catch (e) {}
    }

    function dropAwake() {
        if (!wakeLock) return;
        try { wakeLock.release(); } catch (e) {}
        wakeLock = null;
    }

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) dropAwake();
        else keepAwake();
    });

    /* ---------------- swipe between adhkar ---------------- */

    (function swipe() {
        var area = el.read;
        var sx = 0, sy = 0, started = 0, tracking = false;
        area.addEventListener('touchstart', function (e) {
            if (e.touches.length !== 1) return;
            sx = e.touches[0].clientX;
            sy = e.touches[0].clientY;
            started = Date.now();
            tracking = true;
        }, { passive: true });
        area.addEventListener('touchend', function (e) {
            if (!tracking) return;
            tracking = false;
            if (state.set === WIRD || Date.now() - started > 900) return;
            var touch = e.changedTouches[0];
            var dx = touch.clientX - sx;
            var dy = touch.clientY - sy;
            if (Math.abs(dx) < 55 || Math.abs(dy) > 70) return;
            if (dx < 0) goTo(state.idx[state.set] + 1);
            else goTo(state.idx[state.set] - 1);
        }, { passive: true });
    })();

    /* ---------------- Quran wird ---------------- */

    var WIRD_CHUNKS = 8;      // wird-1.json .. wird-8.json
    var WIRD_PER = 30;        // rubs per chunk
    var wirdChunks = {};
    var wirdPending = {};

    function arabicNumber(n) {
        return String(n).replace(/\d/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; });
    }

    function dayNumber(day) {
        var p = day.split('-').map(Number);
        return Date.UTC(p[0], p[1] - 1, p[2]) / 86400000;
    }

    function rubForDay(day) {
        var offset = Math.round(dayNumber(day) - dayNumber(WIRD_BASE));
        return ((offset % WIRD_COUNT) + WIRD_COUNT) % WIRD_COUNT + 1;
    }

    function chunkFor(rub) {
        return Math.ceil(rub / WIRD_PER);
    }

    function loadChunk(index) {
        if (wirdChunks[index]) return Promise.resolve(wirdChunks[index]);
        if (wirdPending[index]) return wirdPending[index];
        wirdPending[index] = fetch('./wird-' + index + '.json').then(function (response) {
            if (!response.ok) throw new Error('http ' + response.status);
            return response.json();
        }).then(function (json) {
            wirdChunks[index] = json;
            delete wirdPending[index];
            return json;
        }).catch(function (error) {
            delete wirdPending[index];
            throw error;
        });
        return wirdPending[index];
    }

    // pull every chunk once the app has been used, so the wird opens offline
    var wirdWarmed = false;
    function warmWird() {
        if (wirdWarmed) return;
        var conn = navigator.connection;
        // 1.4 MB of Quran text is not worth pulling on a metered or slow link
        if (conn && (conn.saveData ||
            /(^|-)(slow-)?2g$/.test(conn.effectiveType || '') ||
            (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 0.5))) return;
        wirdWarmed = true;
        var index = 1;
        function next() {
            if (index > WIRD_CHUNKS) return;
            var at = index++;
            loadChunk(at).then(function () {
                window.setTimeout(next, 400);
            }).catch(function () {
                wirdWarmed = false;
            });
        }
        next();
    }

    function surahName(chunk, number) {
        return (chunk.surahs && chunk.surahs[String(number)]) || ('سورة ' + number);
    }

    function renderWird() {
        el.read.hidden = true;
        el.tapbar.hidden = true;
        el.nav.hidden = true;
        el.done.hidden = true;
        el.wird.hidden = false;
        el.wirdbar.hidden = false;
        el.progress.hidden = true;
        el.bar.hidden = true;

        var todayDay = dayOf(Date.now());
        if (state.wirdDay !== todayDay) {
            state.wirdDay = todayDay;
            state.wirdView = null;
            save();
        }
        var today = rubForDay(todayDay);
        var rub = state.wirdView || today;

        el.wirdTitle.textContent = 'الورد ' + arabicNumber(rub) + ' من ' + arabicNumber(WIRD_COUNT);
        el.wirdDone.classList.toggle('is-done', state.wirdDone === todayDay);
        el.wirdDone.setAttribute('aria-pressed', state.wirdDone === todayDay ? 'true' : 'false');
        el.wirdDone.textContent = state.wirdDone === todayDay ? 'خلصت ورد النهاردة ✓' : 'خلصت ورد النهاردة';
        el.wirdToday.hidden = rub === today;
        el.wirdPrev.disabled = rub <= 1;
        el.wirdNext.disabled = rub >= WIRD_COUNT;

        var chunk = wirdChunks[chunkFor(rub)];
        if (!chunk) {
            el.wirdBody.textContent = '';
            el.wirdMsg.hidden = false;
            el.wirdMsg.textContent = 'بجيب نص الورد...';
            if (el.wirdRetry) el.wirdRetry.hidden = true;
            loadChunk(chunkFor(rub)).then(function () {
                if (state.set === WIRD) renderWird();
            }).catch(function () {
                if (state.set !== WIRD) return;
                el.wirdMsg.textContent = 'مش قادر أجيب نص الورد. افتح النت مرة واحدة وهو هيتحفظ ويشتغل بعد كده أوفلاين.';
                if (el.wirdRetry) el.wirdRetry.hidden = false;
            });
            return;
        }

        el.wirdMsg.hidden = true;
        if (el.wirdRetry) el.wirdRetry.hidden = true;
        var quarter = chunk.q[rub - chunk.from];
        if (!quarter) {
            el.wirdBody.textContent = '';
            return;
        }

        var first = quarter.v[0];
        var last = quarter.v[quarter.v.length - 1];
        var range = surahName(chunk, first[0]) + ' ' + arabicNumber(first[1]) +
            (first[0] === last[0]
                ? ' إلى ' + arabicNumber(last[1])
                : ' إلى ' + surahName(chunk, last[0]) + ' ' + arabicNumber(last[1]));
        el.wirdSub.textContent = range + '، ' + arabicNumber(quarter.v.length) + ' آية' +
            (rub === today ? '، ورد النهاردة' : '');

        var body = document.createDocumentFragment();
        var currentSurah = null;
        quarter.v.forEach(function (item) {
            if (item[0] !== currentSurah) {
                currentSurah = item[0];
                var head = document.createElement('p');
                head.className = 'wird-surah';
                head.textContent = surahName(chunk, item[0]);
                body.appendChild(head);
            }
            var p = document.createElement('p');
            p.className = 'wird-ayah';
            p.appendChild(document.createTextNode(item[2] + ' '));
            var num = document.createElement('span');
            num.className = 'wird-num';
            num.textContent = '﴿' + arabicNumber(item[1]) + '﴾';
            p.appendChild(num);
            body.appendChild(p);
        });
        el.wirdBody.textContent = '';
        el.wirdBody.appendChild(body);
    }

    function openSurahs() {
        var list = ADHKAR[state.set];
        var item = list[state.idx[state.set]];
        if (!item || !item.surahs || !item.surahs.length) return;
        var data = window.ADHKAR_SURAHS || {};

        el.read.hidden = true;
        el.tapbar.hidden = true;
        el.nav.hidden = true;
        el.done.hidden = true;
        el.surahs.hidden = false;
        el.surahbar.hidden = false;

        var total = 0;
        item.surahs.forEach(function (n) { if (data[n]) total += data[n].ayahs.length; });
        el.surahTitle.textContent = 'السورتان';
        el.surahSub.textContent = arabicNumber(total) + ' آية، الرسم العثماني';

        var body = document.createDocumentFragment();
        item.surahs.forEach(function (n) {
            var surah = data[n];
            if (!surah) return;
            var head = document.createElement('p');
            head.className = 'wird-surah';
            head.textContent = surah.name;
            body.appendChild(head);
            surah.ayahs.forEach(function (ayah) {
                var p = document.createElement('p');
                p.className = 'wird-ayah';
                p.appendChild(document.createTextNode(ayah[1] + ' '));
                var num = document.createElement('span');
                num.className = 'wird-num';
                num.textContent = '\uFD3F' + arabicNumber(ayah[0]) + '\uFD3E';
                p.appendChild(num);
                body.appendChild(p);
            });
        });
        el.surahBody.textContent = '';
        el.surahBody.appendChild(body);
        try { el.top.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    }

    el.openSurahs.addEventListener('click', openSurahs);
    el.surahBack.addEventListener('click', function () {
        el.surahs.hidden = true;
        el.surahbar.hidden = true;
        render();
        try { el.top.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    });

    function wirdStep(delta) {
        var today = rubForDay(dayOf(Date.now()));
        var rub = (state.wirdView || today) + delta;
        state.wirdView = Math.min(WIRD_COUNT, Math.max(1, rub));
        save();
        renderWird();
        try { el.top.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    }

    function markWirdDone() {
        var todayDay = dayOf(Date.now());
        state.wirdDone = state.wirdDone === todayDay ? '' : todayDay;
        save();
        renderWird();
    }

    el.wirdPrev.addEventListener('click', function () { wirdStep(-1); });
    el.wirdNext.addEventListener('click', function () { wirdStep(1); });
    el.wirdDone.addEventListener('click', markWirdDone);
    el.wirdToday.addEventListener('click', function () {
        state.wirdView = null;
        save();
        renderWird();
        try { el.top.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    });

    /* ---------------- prayer panel ---------------- */

    function countdownText(ms) {
        var total = Math.max(0, Math.floor(ms / 1000));
        var hours = Math.floor(total / 3600);
        var mins = Math.floor((total % 3600) / 60);
        var secs = total % 60;
        var tail = pad(mins) + ':' + pad(secs);
        return hours > 0 ? hours + ':' + tail : tail;
    }

    var painted = { day: null, next: null };

    function paintStrip(list, next, now) {
        el.strip.textContent = '';
        list.forEach(function (slot) {
            var li = document.createElement('li');
            if (next && next.key === slot.key) li.className = 'is-next';
            else if (slot.at <= now) li.className = 'is-past';
            var name = document.createElement('span');
            name.className = 'strip-name';
            name.textContent = slot.name;
            var time = document.createElement('span');
            time.className = 'strip-time';
            time.textContent = clockOf(slot.at);
            li.appendChild(name);
            li.appendChild(time);
            el.strip.appendChild(li);
        });
    }

    function tick() {
        var now = Date.now();

        var day = sessionDay(now);
        if (day !== state.day) {
            state = emptyState(day);
            state.set = pickSet(now);
            save();
            render();
        }

        var today = dayOf(now);
        var list = prayersFor(today);
        if (!list) {
            el.prayers.hidden = true;
            return;
        }
        el.prayers.hidden = false;
        var next = null;
        for (var i = 0; i < list.length; i++) {
            if (list[i].at > now) { next = list[i]; break; }
        }
        var tomorrow = false;
        if (!next) {
            var ahead = prayersFor(addDays(today, 1));
            if (!ahead) {
                el.prayers.hidden = true;
                return;
            }
            next = ahead[0];
            tomorrow = true;
        }

        var key = next.key + dayOf(next.at);
        if (painted.day !== today || painted.next !== key) {
            paintStrip(list, next, now);
            painted.day = today;
            painted.next = key;
        }

        el.nextName.textContent = next.name;
        el.nextTime.textContent = clockOf(next.at);
        el.nextTomorrow.hidden = !tomorrow;
        el.countdown.textContent = countdownText(next.at - now);
    }

    /* ---------------- start ---------------- */

    render();
    tick();
    var tickTimer = window.setInterval(tick, 1000);

    // a phone in the background does not need a countdown ticking every second
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            if (tickTimer) { window.clearInterval(tickTimer); tickTimer = null; }
            return;
        }
        if (!tickTimer) {
            tick();
            tickTimer = window.setInterval(tick, 1000);
        }
    });

    // pull the wird text in the background once the app is up, so it is there offline
    window.setTimeout(warmWird, 2000);

    if ('serviceWorker' in navigator) {
        var updating = false;
        navigator.serviceWorker.addEventListener('controllerchange', function () {
            if (!updating) return;
            updating = false;
            window.location.reload();
        });

        function placePill() {
            if (!el.updatePill) return;
            var bars = [el.tapbar, el.nav, el.wirdbar];
            var lift = 0;
            bars.forEach(function (bar) {
                if (!bar || bar.hidden) return;
                var box = bar.getBoundingClientRect();
                if (box.height > 0) lift = Math.max(lift, window.innerHeight - box.top);
            });
            el.updatePill.style.bottom = 'calc(' + Math.round(lift + 10) + 'px + env(safe-area-inset-bottom))';
        }

        function offerUpdate(worker) {
            if (!worker || !navigator.serviceWorker.controller || !el.updatePill) return;
            el.updatePill.hidden = false;
            placePill();
            window.addEventListener('resize', placePill);
            el.updatePill.addEventListener('click', function () {
                updating = true;
                el.updatePill.hidden = true;
                worker.postMessage('skip-waiting');
            });
        }

        window.addEventListener('load', function () {
            navigator.serviceWorker.register('./sw.js').then(function (reg) {
                offerUpdate(reg.waiting);
                reg.addEventListener('updatefound', function () {
                    var fresh = reg.installing;
                    if (!fresh) return;
                    fresh.addEventListener('statechange', function () {
                        if (fresh.state === 'installed') offerUpdate(fresh);
                    });
                });
            }).catch(function () { /* offline support is a bonus */ });
        });
    }

    if (el.wirdRetry) {
        el.wirdRetry.addEventListener('click', function () {
            el.wirdRetry.hidden = true;
            el.wirdMsg.textContent = 'بجيب نص الورد...';
            renderWird();
        });
    }
})();
