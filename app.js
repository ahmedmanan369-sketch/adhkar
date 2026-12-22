(function () {
    'use strict';

    var KEY = 'adhkar.v2';
    var LEGACY_KEY = 'adhkar.v1';
    var SETS = window.ADHKAR_SETS || ['صباح', 'مساء'];
    var ADHKAR = window.ADHKAR || {};
    var TZ = 'Africa/Cairo';
    var WIRD = 'الورد';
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
        return num(shown + ':' + pad(m) + ' ' + suffix);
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
    var badData = false;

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
        return { v: 2, day: day, set: null, idx: idx, c: blankCounts(), wirdView: null, wirdDone: '' };
    }

    function normalize(raw, day, legacy) {
        if (!raw || typeof raw !== 'object') return emptyState(day);
        if (!legacy && raw.day !== day) return emptyState(day);
        var next = emptyState(day);
        if (SETS.indexOf(raw.set) >= 0 || raw.set === WIRD) next.set = raw.set;
        var view = Number(raw.wirdView);
        if (isFinite(view) && view >= 1 && view <= WIRD_COUNT) next.wirdView = Math.floor(view);
        if (typeof raw.wirdDone === 'string') next.wirdDone = raw.wirdDone;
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
        var raw = null;
        var old = null;
        try {
            raw = window.localStorage.getItem(KEY);
            old = window.localStorage.getItem(LEGACY_KEY);
        } catch (e) {
            storageOk = false;
            return emptyState(sessionDay(Date.now()));
        }
        if (raw) {
            try {
                return normalize(JSON.parse(raw), sessionDay(Date.now()), false);
            } catch (e) {
                badData = true;
                try { window.localStorage.removeItem(KEY); } catch (e2) { storageOk = false; }
            }
        }
        if (old) {
            try {
                return normalize(JSON.parse(old), sessionDay(Date.now()), true);
            } catch (e) {
                badData = true;
                try { window.localStorage.removeItem(LEGACY_KEY); } catch (e2) { storageOk = false; }
            }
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
            var label = document.createElement('span');
            label.className = 'tab-label';
            label.textContent = TAB_LABEL[name] || name;
            var tick = document.createElement('span');
            tick.className = 'tab-tick';
            tick.setAttribute('aria-hidden', 'true');
            tick.textContent = '✓';
            button.appendChild(label);
            button.appendChild(tick);
            box.appendChild(button);
        });
    })();

    /* a set counts as done today when every dhikr in it reached its number */
    function setComplete(name) {
        if (name === WIRD) return false;
        var list = ADHKAR[name] || [];
        var counts = state.c[name] || [];
        if (!list.length) return false;
        for (var i = 0; i < list.length; i++) if ((counts[i] || 0) < list[i].n) return false;
        return true;
    }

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
        progressBox: id('openList'),
        openSettingsTop: id('openSettingsTop'),
        bar: id('bar'),
        today: id('today'),
        readBar: id('readBar'),
        readExit: id('readExit'),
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
        minus: id('minus'),
        undoRow: id('undoRow'),
        countLive: id('countLive'),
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
        wirdUndo: id('wirdUndo'),
        wirdCopy: id('wirdCopy'),
        wirdShare: id('wirdShare'),
        wirdRestart: id('wirdRestart'),
        openIndex: id('openIndex'),
        openSettings: id('openSettings'),
        khatmaPct: id('khatmaPct'),
        khatmaCount: id('khatmaCount'),
        khatmaBar: id('khatmaBar'),
        khatmaFill: id('khatmaFill'),
        khatmaPos: id('khatmaPos'),
        khatmaStats: id('khatmaStats'),
        khatmaEta: id('khatmaEta'),
        sheet: id('sheet'),
        sheetBody: id('sheetBody'),
        sheetTitle: id('sheetTitle'),
        sheetClose: id('sheetClose'),
        toast: id('toast'),
        remindBanner: id('remindBanner'),
        remindText: id('remindText'),
        remindOpen: id('remindOpen'),
        remindSkip: id('remindSkip'),
        surahs: id('surahs'),
        surahTitle: id('surahTitle'),
        surahSub: id('surahSub'),
        surahBody: id('surahBody'),
        surahbar: id('surahbar'),
        surahBack: id('surahBack'),
        openSurahs: id('openSurahs'),
        sources: document.querySelector('.sources'),
        closing: document.querySelector('.closing')
    };

    /* ---------------- adhkar ---------------- */

    function buzz(pattern) {
        if (wird && wird.prefs && wird.prefs.haptics === false) return;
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
            var done = setComplete(tab.dataset.set);
            tab.classList.toggle('is-on', on);
            tab.classList.toggle('is-done', done);
            tab.setAttribute('aria-pressed', on ? 'true' : 'false');
            tab.setAttribute('aria-label', (TAB_LABEL[tab.dataset.set] || tab.dataset.set) +
                (done ? ' — خلصتها النهاردة' : ''));
        });

        if (state.set === WIRD) {
            renderWird();
            paintBanner();
            updateReadProgress();
            return;
        }

        el.wird.hidden = true;
        el.wirdbar.hidden = true;
        el.surahs.hidden = true;
        el.surahbar.hidden = true;
        el.progressBox.hidden = false;
        el.bar.hidden = false;
        el.today.textContent = todayLine();
        el.today.hidden = false;

        var list = ADHKAR[state.set];
        var at = state.idx[state.set];
        var finished = at >= list.length;

        var doneCount = finished ? list.length : at;
        var setName = TAB_LABEL[state.set] || state.set;
        paintBanner();
        el.progress.textContent = finished
            ? 'خلصت أذكار ' + setName
            : 'الذكر ' + num(at + 1) + ' من ' + num(list.length);
        var pct = Math.round((doneCount / list.length) * 100);
        el.barfill.style.width = pct + '%';
        el.bar.setAttribute('aria-valuenow', String(pct));

        if (!storageOk) {
            el.storage.hidden = false;
            el.storage.textContent = 'مش قادر أحفظ مكانك في المتصفح ده.';
        } else if (badData) {
            el.storage.hidden = false;
            el.storage.textContent = 'البيانات المحفوظة كانت تالفة ومقدرناش نقراها، فبدأنا من جديد.';
        } else {
            el.storage.hidden = true;
        }

        if (finished) {
            el.read.hidden = true;
            el.tapbar.hidden = true;
            el.nav.hidden = true;
            el.done.hidden = false;
            if (el.sources) el.sources.hidden = true;
            if (el.closing) el.closing.hidden = true;
            el.doneSub.textContent = 'كل أذكار ' + setName + ' خلصت، ' + num(list.length) + ' ذكر.';
            if (el.goWird) el.goWird.hidden = readToday();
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
        if (el.sources) el.sources.hidden = false;
        if (el.closing) el.closing.hidden = false;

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
        el.count.textContent = reached ? '✓' : num(count) + ' / ' + num(item.n);
        el.hint.textContent = reached ? 'دوس للذكر اللي بعده' : 'دوس بعد كل مرة';
        el.fill.style.width = Math.min(100, Math.round((count / item.n) * 100)) + '%';
        el.tap.setAttribute('aria-label', reached
            ? 'خلصت الذكر ده، دوس للذكر اللي بعده'
            : 'عدّاد التكرار: ' + num(count) + ' من ' + num(item.n) + '. دوس بعد كل مرة');

        el.plus.textContent = '+' + num(10);
        el.plus.hidden = !(item.n >= 20 && !reached);
        el.undoRow.hidden = count === 0;
        el.minus.textContent = '\u2212 ' + num(1);
        el.minus.setAttribute('aria-label', '\u0646\u0627\u0642\u0635 \u0648\u0627\u062d\u062f');
        if (el.countLive) el.countLive.textContent = el.count.textContent;
        el.prev.disabled = at === 0;
        el.next.disabled = false;
        updateReadProgress();
    }

    /* one line on the adhkar side: what is done today, next to the wird's card */
    function todayLine() {
        var finished = 0;
        SETS.forEach(function (name) { if (setComplete(name)) finished++; });
        var today = dayOf(Date.now());
        var rubs = 0;
        Object.keys(wird.done).forEach(function (rub) {
            if (wird.done[rub] === today) rubs++;
        });
        var bits = [num(finished) + ' من ' + num(SETS.length) + ' أقسام'];
        if (rubs) bits.push(num(rubs) + (rubs === 1 ? ' ربع' : ' أرباع') + ' من الورد');
        return 'النهاردة: ' + bits.join(' · ');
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
        if (state.set === WIRD) rememberScroll();
        state.set = name;
        save();
        pendingRestore = true;
        render();
        if (name !== WIRD) scrollToTop();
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

    function minusOne() {
        var list = ADHKAR[state.set];
        var at = state.idx[state.set];
        if (at >= list.length) return;
        var count = state.c[state.set][at];
        if (!count) return;
        state.c[state.set][at] = count - 1;
        buzz(6);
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
    el.minus.addEventListener('click', minusOne);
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
        var dark = mode === 'dark' || (mode === 'auto' && window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches);
        /* every theme-color tag, not only the first: the light one and the dark
           one are media-scoped, and a manual pick has to win over both */
        var metas = document.querySelectorAll('meta[name="theme-color"]');
        for (var i = 0; i < metas.length; i++) {
            metas[i].setAttribute('content', dark ? '#191513' : '#fdfcfb');
        }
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
    /* Rub index, built once from the verified wird files: for each of the 240
       rub' the surah and ayah it starts and ends on. Juz = ceil(rub / 8).
       Only positions are stored here; no Quranic text is copied or altered. */
    var RUB_META = [
        [1,1,2,25],[2,26,2,43],[2,44,2,59],[2,60,2,74],[2,75,2,91],[2,92,2,105],[2,106,2,123],[2,124,2,141],[2,142,2,157],[2,158,2,176],
        [2,177,2,188],[2,189,2,202],[2,203,2,218],[2,219,2,232],[2,233,2,242],[2,243,2,252],[2,253,2,262],[2,263,2,271],[2,272,2,282],[2,283,3,14],
        [3,15,3,32],[3,33,3,51],[3,52,3,74],[3,75,3,92],[3,93,3,112],[3,113,3,132],[3,133,3,152],[3,153,3,170],[3,171,3,185],[3,186,3,200],
        [4,1,4,11],[4,12,4,23],[4,24,4,35],[4,36,4,57],[4,58,4,73],[4,74,4,87],[4,88,4,99],[4,100,4,113],[4,114,4,134],[4,135,4,147],
        [4,148,4,162],[4,163,4,176],[5,1,5,11],[5,12,5,26],[5,27,5,40],[5,41,5,50],[5,51,5,66],[5,67,5,81],[5,82,5,96],[5,97,5,108],
        [5,109,6,12],[6,13,6,35],[6,36,6,58],[6,59,6,73],[6,74,6,94],[6,95,6,110],[6,111,6,126],[6,127,6,140],[6,141,6,150],[6,151,6,165],
        [7,1,7,30],[7,31,7,46],[7,47,7,64],[7,65,7,87],[7,88,7,116],[7,117,7,141],[7,142,7,155],[7,156,7,170],[7,171,7,188],[7,189,7,206],
        [8,1,8,21],[8,22,8,40],[8,41,8,60],[8,61,8,75],[9,1,9,18],[9,19,9,33],[9,34,9,45],[9,46,9,59],[9,60,9,74],[9,75,9,92],
        [9,93,9,110],[9,111,9,121],[9,122,10,10],[10,11,10,25],[10,26,10,52],[10,53,10,70],[10,71,10,89],[10,90,11,5],[11,6,11,23],[11,24,11,40],
        [11,41,11,60],[11,61,11,83],[11,84,11,107],[11,108,12,6],[12,7,12,29],[12,30,12,52],[12,53,12,76],[12,77,12,100],[12,101,13,4],[13,5,13,18],
        [13,19,13,34],[13,35,14,9],[14,10,14,27],[14,28,14,52],[15,1,15,49],[15,50,15,99],[16,1,16,29],[16,30,16,50],[16,51,16,74],[16,75,16,89],
        [16,90,16,110],[16,111,16,128],[17,1,17,22],[17,23,17,49],[17,50,17,69],[17,70,17,98],[17,99,18,16],[18,17,18,31],[18,32,18,50],[18,51,18,74],
        [18,75,18,98],[18,99,19,21],[19,22,19,58],[19,59,19,98],[20,1,20,54],[20,55,20,82],[20,83,20,110],[20,111,20,135],[21,1,21,28],[21,29,21,50],
        [21,51,21,82],[21,83,21,112],[22,1,22,18],[22,19,22,37],[22,38,22,59],[22,60,22,78],[23,1,23,35],[23,36,23,74],[23,75,23,118],[24,1,24,20],
        [24,21,24,34],[24,35,24,52],[24,53,24,64],[25,1,25,20],[25,21,25,52],[25,53,25,77],[26,1,26,51],[26,52,26,110],[26,111,26,180],[26,181,26,227],
        [27,1,27,26],[27,27,27,55],[27,56,27,81],[27,82,28,11],[28,12,28,28],[28,29,28,50],[28,51,28,75],[28,76,28,88],[29,1,29,25],[29,26,29,45],
        [29,46,29,69],[30,1,30,30],[30,31,30,53],[30,54,31,21],[31,22,32,10],[32,11,32,30],[33,1,33,17],[33,18,33,30],[33,31,33,50],[33,51,33,59],
        [33,60,34,9],[34,10,34,23],[34,24,34,45],[34,46,35,14],[35,15,35,40],[35,41,36,27],[36,28,36,59],[36,60,37,21],[37,22,37,82],[37,83,37,144],
        [37,145,38,20],[38,21,38,51],[38,52,39,7],[39,8,39,31],[39,32,39,52],[39,53,39,75],[40,1,40,20],[40,21,40,40],[40,41,40,65],[40,66,41,8],
        [41,9,41,24],[41,25,41,46],[41,47,42,12],[42,13,42,26],[42,27,42,50],[42,51,43,23],[43,24,43,56],[43,57,44,16],[44,17,45,11],[45,12,45,37],
        [46,1,46,20],[46,21,47,9],[47,10,47,32],[47,33,48,17],[48,18,48,29],[49,1,49,13],[49,14,50,26],[50,27,51,30],[51,31,52,23],[52,24,53,25],
        [53,26,54,8],[54,9,54,55],[55,1,55,78],[56,1,56,74],[56,75,57,15],[57,16,57,29],[58,1,58,13],[58,14,59,10],[59,11,60,6],[60,7,61,14],
        [62,1,63,3],[63,4,64,18],[65,1,65,12],[66,1,66,12],[67,1,67,30],[68,1,68,52],[69,1,70,18],[70,19,71,28],[72,1,73,19],[73,20,74,56],
        [75,1,76,18],[76,19,77,50],[78,1,79,46],[80,1,81,29],[82,1,83,36],[84,1,86,17],[87,1,89,30],[90,1,93,11],[94,1,100,8],[100,9,114,6],
    ];

    var SURAH = [
        "سُورَةُ ٱلْفَاتِحَةِ", "سُورَةُ البَقَرَةِ", "سُورَةُ آلِ عِمۡرَانَ", "سُورَةُ النِّسَاءِ", "سُورَةُ المَائـِدَةِ", "سُورَةُ الأَنۡعَامِ",
        "سُورَةُ الأَعۡرَافِ", "سُورَةُ الأَنفَالِ", "سُورَةُ التَّوۡبَةِ", "سُورَةُ يُونُسَ", "سُورَةُ هُودٍ", "سُورَةُ يُوسُفَ",
        "سُورَةُ الرَّعۡدِ", "سُورَةُ إِبۡرَاهِيمَ", "سُورَةُ الحِجۡرِ", "سُورَةُ النَّحۡلِ", "سُورَةُ الإِسۡرَاءِ", "سُورَةُ الكَهۡفِ",
        "سُورَةُ مَرۡيَمَ", "سُورَةُ طه", "سُورَةُ الأَنبِيَاءِ", "سُورَةُ الحَجِّ", "سُورَةُ المُؤۡمِنُونَ", "سُورَةُ النُّورِ",
        "سُورَةُ الفُرۡقَانِ", "سُورَةُ الشُّعَرَاءِ", "سُورَةُ النَّمۡلِ", "سُورَةُ القَصَصِ", "سُورَةُ العَنكَبُوتِ", "سُورَةُ الرُّومِ",
        "سُورَةُ لُقۡمَانَ", "سُورَةُ السَّجۡدَةِ", "سُورَةُ الأَحۡزَابِ", "سُورَةُ سَبَإٍ", "سُورَةُ فَاطِرٍ", "سُورَةُ يسٓ",
        "سُورَةُ الصَّافَّاتِ", "سُورَةُ صٓ", "سُورَةُ الزُّمَرِ", "سُورَةُ غَافِرٍ", "سُورَةُ فُصِّلَتۡ", "سُورَةُ الشُّورَىٰ",
        "سُورَةُ الزُّخۡرُفِ", "سُورَةُ الدُّخَانِ", "سُورَةُ الجَاثِيَةِ", "سُورَةُ الأَحۡقَافِ", "سُورَةُ مُحَمَّدٍ", "سُورَةُ الفَتۡحِ",
        "سُورَةُ الحُجُرَاتِ", "سُورَةُ قٓ", "سُورَةُ الذَّارِيَاتِ", "سُورَةُ الطُّورِ", "سُورَةُ النَّجۡمِ", "سُورَةُ القَمَرِ",
        "سُورَةُ الرَّحۡمَٰن", "سُورَةُ الوَاقِعَةِ", "سُورَةُ الحَدِيدِ", "سُورَةُ المُجَادلَةِ", "سُورَةُ الحَشۡرِ", "سُورَةُ المُمۡتَحنَةِ",
        "سُورَةُ الصَّفِّ", "سُورَةُ الجُمُعَةِ", "سُورَةُ المُنَافِقُونَ", "سُورَةُ التَّغَابُنِ", "سُورَةُ الطَّلَاقِ", "سُورَةُ التَّحۡرِيمِ",
        "سُورَةُ المُلۡكِ", "سُورَةُ القَلَمِ", "سُورَةُ الحَاقَّةِ", "سُورَةُ المَعَارِجِ", "سُورَةُ نُوحٍ", "سُورَةُ الجِنِّ",
        "سُورَةُ المُزَّمِّلِ", "سُورَةُ المُدَّثِّرِ", "سُورَةُ القِيَامَةِ", "سُورَةُ الإِنسَانِ", "سُورَةُ المُرۡسَلَاتِ", "سُورَةُ النَّبَإِ",
        "سُورَةُ النَّازِعَاتِ", "سُورَةُ عَبَسَ", "سُورَةُ التَّكۡوِيرِ", "سُورَةُ الانفِطَارِ", "سُورَةُ المُطَفِّفِينَ", "سُورَةُ الانشِقَاقِ",
        "سُورَةُ البُرُوجِ", "سُورَةُ الطَّارِقِ", "سُورَةُ الأَعۡلَىٰ", "سُورَةُ الغَاشِيَةِ", "سُورَةُ الفَجۡرِ", "سُورَةُ البَلَدِ",
        "سُورَةُ الشَّمۡسِ", "سُورَةُ اللَّيۡلِ", "سُورَةُ الضُّحَىٰ", "سُورَةُ الشَّرۡحِ", "سُورَةُ التِّينِ", "سُورَةُ العَلَقِ",
        "سُورَةُ القَدۡرِ", "سُورَةُ البَيِّنَةِ", "سُورَةُ الزَّلۡزَلَةِ", "سُورَةُ العَادِيَاتِ", "سُورَةُ القَارِعَةِ", "سُورَةُ التَّكَاثُرِ",
        "سُورَةُ العَصۡرِ", "سُورَةُ الهُمَزَةِ", "سُورَةُ الفِيلِ", "سُورَةُ قُرَيۡشٍ", "سُورَةُ المَاعُونِ", "سُورَةُ الكَوۡثَرِ",
        "سُورَةُ الكَافِرُونَ", "سُورَةُ النَّصۡرِ", "سُورَةُ المَسَدِ", "سُورَةُ الإِخۡلَاصِ", "سُورَةُ الفَلَقِ", "سُورَةُ النَّاسِ",
    ];


    var WIRD_CHUNKS = 8;      // wird-1.json .. wird-8.json
    var WIRD_PER = 30;        // rubs per chunk
    var WIRD_KEY = 'adhkar.wird';
    var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
        'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var wirdChunks = {};
    var wirdPending = {};
    var FS_STEPS = ['sm', 'md', 'lg', 'xl'];

    function arabicNumber(n) {
        return String(n).replace(/\d/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[Number(d)]; });
    }

    /* One place decides how every number in the app is drawn. */
    function num(n) {
        return wird.prefs.digits === 'lat' ? String(n) : arabicNumber(n);
    }

    function isDay(value) { return /^\d{4}-\d{2}-\d{2}$/.test(String(value)); }

    function dayNumber(day) {
        var p = day.split('-').map(Number);
        return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
    }

    function dayWord(n) {
        if (n === 1) return 'يوم واحد';
        if (n === 2) return 'يومين';
        if (n <= 10) return num(n) + ' أيام';
        return num(n) + ' يوم';
    }

    function shortDay(day) {
        var p = String(day).split('-');
        return num(Number(p[2])) + ' ' + MONTHS[Number(p[1]) - 1];
    }

    function longDay(day) {
        var p = String(day).split('-');
        return num(Number(p[2])) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + num(Number(p[0]));
    }

    /* The names in SURAH carry the case ending that belongs to «سورة»
       ("سُورَةُ ٱلْفَاتِحَةِ"), so on its own the name would read "الفاتحةِ".
       This only shapes the label; the Quran text itself is never touched. */
    var NAME_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

    function bareName(text) {
        return String(text).replace(NAME_MARKS, '').replace(/ٱ/g, 'ا').replace(/\s+/g, ' ').trim();
    }

    function surahBare(number) {
        return bareName(SURAH[number - 1] || ('سورة ' + number)).replace(/^سورة\s*/, '');
    }

    function juzOf(rub) { return Math.ceil(rub / 8); }

    /* ---------------- saved wird state ---------------- */

    function blankWird() {
        return {
            v: 1,
            done: {},        // rub number -> the day it was marked done
            pos: 1,          // the rub he is on: resume exactly here
            undo: 0,         // last rub marked, for a one-tap undo
            khatmas: 0,      // how many khatmas he has finished
            startedOn: '',   // first day he marked anything
            scroll: {},      // rub -> where he stopped inside it
            prefs: { digits: 'ar', haptics: true, fs: 'md', lastBackup: '' },
            remind: { on: false, h: 20, m: 0, skipped: '', told: '' }
        };
    }

    function cleanWird(raw) {
        var next = blankWird();
        if (!raw || typeof raw !== 'object') return next;
        var done = raw.done && typeof raw.done === 'object' ? raw.done : {};
        Object.keys(done).forEach(function (key) {
            var rub = Number(key);
            if (isFinite(rub) && rub >= 1 && rub <= WIRD_COUNT && isDay(done[key])) {
                next.done[rub] = done[key];
            }
        });
        var pos = Number(raw.pos);
        if (isFinite(pos) && pos >= 1 && pos <= WIRD_COUNT) next.pos = Math.floor(pos);
        var undo = Number(raw.undo);
        if (isFinite(undo) && next.done[undo]) next.undo = Math.floor(undo);
        var khatmas = Number(raw.khatmas);
        if (isFinite(khatmas) && khatmas > 0) next.khatmas = Math.floor(khatmas);
        if (isDay(raw.startedOn)) next.startedOn = raw.startedOn;
        if (raw.scroll && typeof raw.scroll === 'object') {
            Object.keys(raw.scroll).forEach(function (key) {
                var rub = Number(key);
                var ratio = Number(raw.scroll[key]);
                if (rub >= 1 && rub <= WIRD_COUNT && isFinite(ratio)) {
                    next.scroll[rub] = Math.min(1, Math.max(0, ratio));
                }
            });
        }
        if (raw.prefs) {
            if (raw.prefs.digits === 'lat' || raw.prefs.digits === 'ar') next.prefs.digits = raw.prefs.digits;
            next.prefs.haptics = raw.prefs.haptics !== false;
            if (FS_STEPS.indexOf(raw.prefs.fs) >= 0) next.prefs.fs = raw.prefs.fs;
            if (isDay(raw.prefs.lastBackup)) next.prefs.lastBackup = raw.prefs.lastBackup;
        }
        if (raw.remind) {
            next.remind.on = raw.remind.on === true;
            var h = Number(raw.remind.h);
            var m = Number(raw.remind.m);
            if (isFinite(h) && h >= 0 && h <= 23) next.remind.h = Math.floor(h);
            if (isFinite(m) && m >= 0 && m <= 59) next.remind.m = Math.floor(m);
            if (isDay(raw.remind.skipped)) next.remind.skipped = raw.remind.skipped;
            if (isDay(raw.remind.told)) next.remind.told = raw.remind.told;
        }
        return next;
    }

    function readWird() {
        var raw = null;
        try {
            raw = window.localStorage.getItem(WIRD_KEY);
        } catch (e) { storageOk = false; }
        if (raw) {
            try {
                return cleanWird(JSON.parse(raw));
            } catch (e) {
                badData = true;
                try { window.localStorage.removeItem(WIRD_KEY); } catch (e2) { storageOk = false; }
            }
        }
        var next = blankWird();
        // carry over what the old single-day wird knew, once
        try {
            var old = JSON.parse(window.localStorage.getItem(KEY) ||
                window.localStorage.getItem(LEGACY_KEY) || 'null');
            var view = Number(old && old.wirdView);
            if (old && view >= 1 && view <= WIRD_COUNT) {
                next.pos = Math.floor(view);
                if (isDay(old.wirdDone)) next.done[next.pos] = old.wirdDone;
            }
        } catch (e) {}
        return next;
    }

    var wird = readWird();

    /* the reading size lives in CSS; this only picks the step */
    function applyFontSize() {
        document.documentElement.setAttribute('data-fs', wird.prefs.fs || 'md');
    }

    applyFontSize();

    function saveWird() {
        try {
            window.localStorage.setItem(WIRD_KEY, JSON.stringify(wird));
        } catch (e) { storageOk = false; }
        tellWirdWorker();
    }

    /* ---------------- what the progress adds up to ---------------- */

    function doneCount() { return Object.keys(wird.done).length; }

    function doneDays() {
        var seen = {};
        Object.keys(wird.done).forEach(function (rub) { seen[wird.done[rub]] = true; });
        return seen;
    }

    function streak() {
        var days = doneDays();
        var today = dayOf(Date.now());
        var at = today;
        if (!days[at]) {
            at = addDays(today, -1);
            if (!days[at]) return 0;
        }
        var count = 0;
        while (days[at] && count < 400) {
            count++;
            at = addDays(at, -1);
        }
        return count;
    }

    function monthDays() {
        var days = doneDays();
        var today = dayOf(Date.now());
        var month = today.slice(0, 7);
        var count = 0;
        Object.keys(days).forEach(function (day) { if (day.slice(0, 7) === month) count++; });
        return count;
    }

    function nextUnread(from) {
        var rub;
        for (rub = from + 1; rub <= WIRD_COUNT; rub++) if (!wird.done[rub]) return rub;
        for (rub = 1; rub <= WIRD_COUNT; rub++) if (!wird.done[rub]) return rub;
        return 0;
    }

    function paceLine() {
        var done = doneCount();
        if (!done) return 'أول ما تخلص ربع، هحسبلك معدلك وتاريخ ختمتك.';
        var days = doneDays();
        if (done < 5 && Object.keys(days).length < 3) {
            return 'معدلك لسه مش باين. كمل شوية كمان وأنا أحسبلك تاريخ ختمتك.';
        }
        var first = '';
        Object.keys(days).forEach(function (day) {
            if (!first || day < first) first = day;
        });
        var today = dayOf(Date.now());
        var span = Math.max(1, dayNumber(today) - dayNumber(first) + 1);
        var perDay = done / span;
        var left = WIRD_COUNT - done;
        if (!left) return 'ختمت الختمة دي ✓ (' + dayWord(span) + ')';
        var days_left = Math.ceil(left / perDay);
        return 'على معدلك ده: تخلص حوالي ' + longDay(addDays(today, days_left)) + ' (بعد ' + dayWord(days_left) + ').';
    }


    /* ---------------- the wird text ---------------- */

    function chunkFor(rub) { return Math.ceil(rub / WIRD_PER); }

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

    function rubMeta(rub) { return RUB_META[rub - 1] || [1, 1, 1, 1]; }

    function rangeText(rub) {
        var m = rubMeta(rub);
        if (m[0] === m[2]) return surahBare(m[0]) + ' ' + num(m[1]) + ' – ' + num(m[3]);
        return surahBare(m[0]) + ' ' + num(m[1]) + ' – ' + surahBare(m[2]) + ' ' + num(m[3]);
    }

    /* ---------------- painting ---------------- */

    function placeToast() {
        if (!el.toast) return;
        var bars = [el.tapbar, el.nav, el.wirdbar];
        var lift = 0;
        bars.forEach(function (bar) {
            if (!bar || bar.hidden) return;
            var box = bar.getBoundingClientRect();
            if (box.height > 0) lift = Math.max(lift, window.innerHeight - box.top);
        });
        el.toast.style.bottom = 'calc(' + Math.round(lift + 12) + 'px + env(safe-area-inset-bottom))';
    }

    function toast(message) {
        if (!el.toast) return;
        placeToast();
        el.toast.textContent = message;
        el.toast.hidden = false;
        window.clearTimeout(toast.timer);
        toast.timer = window.setTimeout(function () { el.toast.hidden = true; }, 2600);
    }

    /* 240 rubs means one rub is 0.4%: a flat round would show 0% for the
       first two rubs, so under ten percent the card keeps one decimal. */
    function pctText(done, total) {
        var value = total ? (done / total) * 100 : 0;
        var shown;
        if (value > 0 && value < 10) {
            var one = Math.round(value * 10) / 10;
            shown = wird.prefs.digits === 'lat'
                ? one.toFixed(1)
                : arabicNumber(one).replace('.', '\u066B');
        } else {
            shown = num(Math.round(value));
        }
        return shown + (wird.prefs.digits === 'lat' ? '%' : '٪');
    }

    function paintCard() {
        var done = doneCount();
        var pct = Math.round((done / WIRD_COUNT) * 100);
        el.khatmaPct.textContent = pctText(done, WIRD_COUNT);
        if (el.khatmaCount) el.khatmaCount.textContent = num(done) + ' من ' + num(WIRD_COUNT);
        el.khatmaFill.style.width = pct + '%';
        el.khatmaBar.setAttribute('aria-valuenow', String(pct));
        el.khatmaBar.setAttribute('aria-valuetext', num(done) + ' ربع من ' + num(WIRD_COUNT));

        if (done >= WIRD_COUNT) {
            el.khatmaPos.textContent = 'ختمت الختمة ✓ الله يتقبل';
        } else {
            el.khatmaPos.textContent = 'أنت في الربع ' + num(wird.pos) + ' من ' + num(WIRD_COUNT);
        }

        var bits = [];
        var run = streak();
        bits.push(run ? num(run) + ' يوم ورا بعض' : 'لسه ما بدأتش سلسلة');
        var month = monthDays();
        if (month) bits.push(num(month) + ' يوم الشهر ده');
        el.khatmaStats.textContent = bits.join(' · ');
        el.khatmaEta.textContent = paceLine();

        if (el.wirdRestart) el.wirdRestart.hidden = done < WIRD_COUNT;
    }

    function paintRub() {
        var rub = wird.pos;
        el.wirdTitle.textContent = rangeText(rub);
        var sub = 'الربع ' + num(rub) + ' · الجزء ' + num(juzOf(rub));
        var chunk = wirdChunks[chunkFor(rub)];
        var quarter = chunk && chunk.q[rub - chunk.from];
        if (quarter) sub += ' · ' + num(quarter.v.length) + ' آية';
        if (wird.done[rub]) sub += ' · خلصته ' + shortDay(wird.done[rub]);
        el.wirdSub.textContent = sub;

        var done = !!wird.done[rub];
        el.wirdDone.classList.toggle('is-done', done);
        el.wirdDone.textContent = done ? 'خلصت الربع ده ✓ (دوس للتراجع)' : 'خلصت الربع ده';
        el.wirdDone.setAttribute('aria-pressed', done ? 'true' : 'false');

        el.wirdPrev.disabled = rub <= 1;
        el.wirdNext.disabled = rub >= WIRD_COUNT;
        if (el.wirdUndo) {
            el.wirdUndo.hidden = !wird.undo;
            if (wird.undo) el.wirdUndo.textContent = 'تراجع عن الربع ' + num(wird.undo);
        }
        el.wirdCopy.disabled = false;
        el.wirdShare.disabled = false;
    }

    var pendingRestore = true;

    function applyScroll() {
        if (!pendingRestore) return;
        pendingRestore = false;
        var ratio = wird.scroll[wird.pos];
        if (!ratio) return;
        window.requestAnimationFrame(function () {
            var body = el.wirdBody;
            if (!body || el.wird.hidden) return;
            var top = body.getBoundingClientRect().top + window.scrollY;
            window.scrollTo(0, Math.max(0, top + ratio * body.offsetHeight - 60));
        });
    }

    function renderWird() {
        el.read.hidden = true;
        el.tapbar.hidden = true;
        el.nav.hidden = true;
        el.done.hidden = true;
        el.surahs.hidden = true;
        el.surahbar.hidden = true;
        el.wird.hidden = false;
        el.wirdbar.hidden = false;
        el.progressBox.hidden = true;
        el.bar.hidden = true;
        el.today.hidden = true;
        if (el.sources) el.sources.hidden = true;
        if (el.closing) el.closing.hidden = true;

        paintCard();
        paintRub();

        var rub = wird.pos;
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
            var label = document.createElement('span');
            label.className = 'wird-num';
            label.textContent = '\uFD3F' + num(item[1]) + '\uFD3E';
            p.appendChild(label);
            body.appendChild(p);
        });
        el.wirdBody.textContent = '';
        el.wirdBody.appendChild(body);
        applyScroll();
    }


    /* ---------------- acting on the wird ---------------- */

    function rememberScroll() {
        if (state.set !== WIRD || el.wird.hidden) return;
        var body = el.wirdBody;
        if (!body || !body.offsetHeight) return;
        var top = body.getBoundingClientRect().top + window.scrollY;
        var ratio = (window.scrollY - top) / body.offsetHeight;
        wird.scroll[wird.pos] = Math.min(1, Math.max(0, ratio));
    }

    function scrollToWird() {
        try { el.top.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    }

    function openRub(rub, keepPlace) {
        rub = Math.min(WIRD_COUNT, Math.max(1, Math.floor(rub)));
        rememberScroll();
        wird.pos = rub;
        pendingRestore = !!keepPlace;
        saveWird();
        renderWird();
        if (!keepPlace) scrollToWird();
    }

    function markDone(rub) {
        buzz(18);
        if (wird.done[rub]) {
            delete wird.done[rub];
            if (wird.undo === rub) wird.undo = 0;
            saveWird();
            renderWird();
            toast('شيلنا علامة الربع ' + num(rub));
            return;
        }
        var today = dayOf(Date.now());
        wird.done[rub] = today;
        wird.undo = rub;
        if (!wird.startedOn) wird.startedOn = today;
        var left = WIRD_COUNT - doneCount();
        if (!left) {
            saveWird();
            renderWird();
            toast('ختمت الختمة ✓ الله يتقبل');
            return;
        }
        var ahead = nextUnread(rub);
        if (ahead) wird.pos = ahead;
        saveWird();
        renderWird();
        scrollToWird();
        if (ahead && ahead !== rub) {
            toast('تم ✓ الربع ' + num(rub) + ' — كملنا للربع ' + num(ahead));
        } else {
            toast('تم ✓ الربع ' + num(rub));
        }
        buzz([20, 40, 20]);
    }

    function undoLast() {
        var rub = wird.undo;
        if (!rub || !wird.done[rub]) return;
        delete wird.done[rub];
        wird.undo = 0;
        wird.pos = rub;
        pendingRestore = true;
        saveWird();
        renderWird();
        toast('رجّعنا الربع ' + num(rub));
        buzz(10);
    }

    function stepRub(delta) {
        openRub(wird.pos + delta, false);
    }

    function restartKhatma() {
        if (doneCount() < WIRD_COUNT) return;
        wird.khatmas++;
        wird.done = {};
        wird.undo = 0;
        wird.scroll = {};
        wird.pos = 1;
        wird.startedOn = dayOf(Date.now());
        pendingRestore = false;
        saveWird();
        renderWird();
        scrollToWird();
        toast('ختمة جديدة، ربنا يعينك');
    }

    /* ---------------- the jump index ---------------- */

    function stripMarks(text) {
        return String(text)
            .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
            .replace(/[أإآٱ]/g, 'ا')
            .replace(/ى/g, 'ي')
            .replace(/ة/g, 'ه')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function queryNumber(text) {
        var western = String(text).replace(/[٠-٩]/g, function (d) {
            return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d));
        }).replace(/[۰-۹]/g, function (d) {
            return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
        });
        if (!/^\d{1,3}$/.test(western)) return 0;
        return Number(western);
    }

    function rubsForSurah(number) {
        var list = [];
        for (var rub = 1; rub <= WIRD_COUNT; rub++) {
            var m = rubMeta(rub);
            if (m[0] <= number && number <= m[2]) list.push(rub);
        }
        return list;
    }

    function indexGroups(query) {
        var text = stripMarks(query);
        var wanted = queryNumber(text);
        var groups = [];

        if (!text) {
            for (var juz = 1; juz <= 30; juz++) {
                var rubs = [];
                for (var rub = (juz - 1) * 8 + 1; rub <= juz * 8; rub++) rubs.push(rub);
                groups.push({ title: 'الجزء ' + num(juz), rubs: rubs });
            }
            return groups;
        }

        if (wanted) {
            if (wanted <= 30) {
                var jz = [];
                for (var r = (wanted - 1) * 8 + 1; r <= wanted * 8; r++) jz.push(r);
                groups.push({ title: 'الجزء ' + num(wanted), rubs: jz });
            }
            if (wanted >= 1 && wanted <= WIRD_COUNT) {
                groups.push({ title: 'الربع ' + num(wanted), rubs: [wanted] });
            }
            if (!groups.length) groups.push({ title: 'مفيش ربع بالرقم ده', rubs: [] });
            return groups;
        }

        for (var s = 1; s <= 114; s++) {
            var bare = stripMarks(surahBare(s));
            if (bare.indexOf(text) === 0 || text.indexOf(bare) === 0 ||
                (text.length > 2 && bare.indexOf(text) >= 0)) {
                groups.push({ title: 'سورة ' + surahBare(s), rubs: rubsForSurah(s) });
            }
        }
        if (!groups.length) groups.push({ title: 'مفيش سورة بالاسم ده', rubs: [] });
        return groups;
    }


    /* ---------------- the sheet (index + settings) ---------------- */

    var sheetKind = '';
    var lastFocus = null;

    function openSheet(kind) {
        sheetKind = kind;
        lastFocus = document.activeElement;
        el.sheet.hidden = false;
        document.body.classList.add('sheet-on');
        paintSheet();
        window.requestAnimationFrame(function () {
            if (el.sheetClose && el.sheetClose.focus) el.sheetClose.focus();
        });
    }

    function closeSheet() {
        if (el.sheet.hidden) return;
        el.sheet.hidden = true;
        sheetKind = '';
        document.body.classList.remove('sheet-on');
        el.sheetBody.textContent = '';
        if (lastFocus && lastFocus.focus) {
            try { lastFocus.focus(); } catch (e) {}
        }
    }

    function paintSheet() {
        el.sheetBody.textContent = '';
        if (sheetKind === 'index') paintIndexSheet();
        else if (sheetKind === 'settings') paintSettingsSheet();
        else if (sheetKind === 'list') paintListSheet();
        else if (sheetKind === 'export') paintExportSheet();
        else if (sheetKind === 'import') paintImportSheet();
    }

    function paintIndexSheet() {
        el.sheetTitle.textContent = 'فهرس الورد';

        var search = document.createElement('input');
        search.type = 'search';
        search.className = 'sheet-search';
        search.placeholder = 'رقم الربع، أو اسم السورة، أو رقم الجزء';
        search.setAttribute('aria-label', 'دوّر على ربع أو سورة أو جزء');
        search.value = sheetQuery;
        search.addEventListener('input', function () {
            sheetQuery = search.value;
            paintIndexList();
        });
        el.sheetBody.appendChild(search);

        var hint = document.createElement('p');
        hint.className = 'sheet-hint';
        hint.textContent = 'مثال: ١٢ · البقرة · ٣ (جزء)';
        el.sheetBody.appendChild(hint);

        var list = document.createElement('div');
        list.className = 'idx-list';
        list.id = 'idxList';
        el.sheetBody.appendChild(list);
        paintIndexList();
    }

    var sheetQuery = '';

    function paintIndexList() {
        var list = document.getElementById('idxList');
        if (!list) return;
        var groups = indexGroups(sheetQuery);
        var frag = document.createDocumentFragment();
        groups.forEach(function (group) {
            var head = document.createElement('p');
            head.className = 'idx-head';
            head.textContent = group.title;
            frag.appendChild(head);
            group.rubs.forEach(function (rub) {
                var row = document.createElement('button');
                row.type = 'button';
                row.className = 'idx-row' + (rub === wird.pos ? ' is-cur' : '') +
                    (wird.done[rub] ? ' is-done' : '');
                var n = document.createElement('span');
                n.className = 'idx-num';
                n.textContent = num(rub);
                var t = document.createElement('span');
                t.className = 'idx-txt';
                t.textContent = rangeText(rub);
                var d = document.createElement('span');
                d.className = 'idx-done';
                d.textContent = wird.done[rub] ? '✓ ' + shortDay(wird.done[rub]) : '';
                row.appendChild(n);
                row.appendChild(t);
                row.appendChild(d);
                row.addEventListener('click', function () {
                    closeSheet();
                    openRub(rub, true);
                });
                frag.appendChild(row);
            });
        });
        list.textContent = '';
        list.appendChild(frag);
    }

    /* ---------------- the adhkar index ---------------- */

    var listQuery = '';

    function adhkarRow(setName, index, item, showSet) {
        var row = document.createElement('button');
        row.type = 'button';
        var done = (state.c[setName] && (state.c[setName][index] || 0) >= item.n);
        var current = setName === state.set && index === state.idx[setName];
        row.className = 'idx-row' + (current ? ' is-cur' : '') + (done ? ' is-done' : '');
        var number = document.createElement('span');
        number.className = 'idx-num';
        number.textContent = num(index + 1);
        var text = document.createElement('span');
        text.className = 'idx-txt';
        text.textContent = item.t;
        var mark = document.createElement('span');
        mark.className = 'idx-done';
        mark.textContent = done ? '✓' : (item.n > 1 ? '×' + num(item.n) : '');
        row.appendChild(number);
        row.appendChild(text);
        row.appendChild(mark);
        row.setAttribute('aria-label', item.t + (done ? ' — خلصته' : '') +
            (showSet ? ' — ' + (TAB_LABEL[setName] || setName) : ''));
        row.addEventListener('click', function () {
            closeSheet();
            if (state.set !== setName) chooseSet(setName);
            goTo(index);
        });
        return row;
    }

    function restartRow() {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'navbtn set-restart';
        var label = TAB_LABEL[state.set] || state.set;
        row.textContent = 'ابدأ أذكار ' + label + ' من الأول';
        var armed = false;
        var timer = 0;
        function disarm() {
            armed = false;
            row.classList.remove('is-armed');
            row.textContent = 'ابدأ أذكار ' + label + ' من الأول';
        }
        row.addEventListener('click', function () {
            if (!armed) {
                armed = true;
                row.classList.add('is-armed');
                row.textContent = 'متأكد؟ اضغط تاني';
                timer = window.setTimeout(disarm, 4000);
                return;
            }
            window.clearTimeout(timer);
            closeSheet();
            restart();
            toast('بدأنا ' + label + ' من الأول');
        });
        return row;
    }

    function paintListSheet() {
        el.sheetTitle.textContent = 'فهرس الأذكار';
        if (!ADHKAR[state.set]) return;   // the wird is open: there is no dhikr list to index

        var search = document.createElement('input');
        search.type = 'search';
        search.className = 'sheet-search';
        search.placeholder = 'دوّر على ذكر بالاسم';
        search.setAttribute('aria-label', 'دوّر على ذكر بالاسم في كل الأقسام');
        search.value = listQuery;
        search.addEventListener('input', function () {
            listQuery = search.value;
            paintListRows();
        });
        el.sheetBody.appendChild(search);

        var hint = document.createElement('p');
        hint.className = 'sheet-hint';
        hint.textContent = 'دوس على أي ذكر تروح له على طول';
        el.sheetBody.appendChild(hint);

        var list = document.createElement('div');
        list.className = 'idx-list';
        list.id = 'adhkarList';
        el.sheetBody.appendChild(list);
        paintListRows();
    }

    function paintListRows() {
        var list = document.getElementById('adhkarList');
        if (!list || !ADHKAR[state.set]) return;
        var text = stripMarks(listQuery);
        var frag = document.createDocumentFragment();

        if (!text) {
            var head = document.createElement('p');
            head.className = 'idx-head';
            head.textContent = 'أذكار ' + (TAB_LABEL[state.set] || state.set);
            frag.appendChild(head);
            ADHKAR[state.set].forEach(function (item, index) {
                frag.appendChild(adhkarRow(state.set, index, item, false));
            });
            var started = state.idx[state.set] > 0 ||
                (state.c[state.set] || []).some(function (value) { return value > 0; });
            if (started) frag.appendChild(restartRow());
        } else {
            var found = 0;
            SETS.forEach(function (setName) {
                var matches = [];
                ADHKAR[setName].forEach(function (item, index) {
                    if (stripMarks(item.t).indexOf(text) >= 0) matches.push(index);
                });
                if (!matches.length) return;
                found += matches.length;
                var group = document.createElement('p');
                group.className = 'idx-head';
                group.textContent = TAB_LABEL[setName] || setName;
                frag.appendChild(group);
                matches.forEach(function (index) {
                    frag.appendChild(adhkarRow(setName, index, ADHKAR[setName][index], true));
                });
            });
            if (!found) {
                var none = document.createElement('p');
                none.className = 'set-note';
                none.textContent = 'مفيش ذكر بالاسم ده في الأقسام كلها.';
                frag.appendChild(none);
            }
        }

        list.textContent = '';
        list.appendChild(frag);
    }

    /* ---------------- sharing and copying ---------------- */

    function rubAsText(rub) {
        return loadChunk(chunkFor(rub)).then(function (chunk) {
            var quarter = chunk.q[rub - chunk.from];
            var lines = ['الورد ' + num(rub) + ' من ' + num(WIRD_COUNT) + ' — ' + rangeText(rub), ''];
            var currentSurah = null;
            if (quarter) {
                quarter.v.forEach(function (item) {
                    if (item[0] !== currentSurah) {
                        currentSurah = item[0];
                        if (lines.length > 2) lines.push('');
                        lines.push(surahName(chunk, item[0]));
                    }
                    lines.push(item[2] + ' ﴿' + num(item[1]) + '﴾');
                });
            }
            lines.push('');
            lines.push('من تطبيق أذكار — ' + num(doneCount()) + ' من ' + num(WIRD_COUNT) + ' ربع');
            return lines.join('\n');
        });
    }

    function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
            var box = document.createElement('textarea');
            box.value = text;
            box.setAttribute('readonly', '');
            box.style.position = 'fixed';
            box.style.top = '-1000px';
            document.body.appendChild(box);
            box.select();
            var ok = false;
            try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            document.body.removeChild(box);
            if (ok) resolve(); else reject(new Error('copy failed'));
        });
    }

    function copyRub() {
        var rub = wird.pos;
        rubAsText(rub).then(function (text) {
            return copyText(text).then(function () {
                toast('اتنسخ نص الربع ' + num(rub));
                buzz(12);
            });
        }).catch(function () {
            toast('مش قادر أنسخ، جرّب تحدد النص بإيدك');
        });
    }

    function shareRub() {
        var rub = wird.pos;
        rubAsText(rub).then(function (text) {
            if (navigator.share) {
                return navigator.share({ text: text }).catch(function (error) {
                    if (error && error.name === 'AbortError') return;
                    return copyText(text).then(function () {
                        toast('اتنسخ نص الربع ' + num(rub));
                    });
                });
            }
            return copyText(text).then(function () {
                toast('مفيش مشاركة على الجهاز ده، اتنسخ النص');
            });
        }).catch(function () {
            toast('مش قادر أجهز النص، جرّب تاني');
        });
    }


    /* ---------------- the reminder ---------------- */

    function reminderTime() {
        var p = dayOf(Date.now()).split('-').map(Number);
        var wall = Date.UTC(p[0], p[1] - 1, p[2], wird.remind.h, wird.remind.m, 0);
        return wall - cairoOffset(wall);
    }

    function readToday() {
        var today = dayOf(Date.now());
        var days = doneDays();
        return !!days[today];
    }

    function reminderDue() {
        if (!wird.remind.on) return false;
        if (readToday()) return false;
        if (wird.remind.skipped === dayOf(Date.now())) return false;
        return Date.now() >= reminderTime();
    }

    function tellWirdWorker() {
        if (!('serviceWorker' in navigator)) return;
        navigator.serviceWorker.ready.then(function (reg) {
            if (!reg.active) return;
            reg.active.postMessage({
                type: 'wird-reminder',
                cfg: {
                    on: wird.remind.on,
                    h: wird.remind.h,
                    m: wird.remind.m,
                    pos: wird.pos,
                    done: doneCount(),
                    total: WIRD_COUNT,
                    doneToday: readToday(),
                    told: wird.remind.told,
                    skipped: wird.remind.skipped
                }
            });
        }).catch(function () {});
    }

    function askNotify() {
        if (!('Notification' in window)) return;
        if (Notification.permission !== 'default') return;
        try {
            Notification.requestPermission().then(function (answer) {
                if (answer === 'granted') tellWirdWorker();
            }).catch(function () {});
        } catch (e) {}
    }

    function askPeriodic() {
        if (!('serviceWorker' in navigator) || !navigator.serviceWorker.ready) return;
        navigator.serviceWorker.ready.then(function (reg) {
            if (!reg.periodicSync || !reg.periodicSync.register) return;
            reg.periodicSync.register('adhkar-wird', { minInterval: 6 * 60 * 60 * 1000 })
                .catch(function () {});
        }).catch(function () {});
    }

    function paintBanner() {
        if (!el.remindBanner) return;
        var due = reminderDue() && state.set !== WIRD;
        el.remindBanner.hidden = !due;
        if (!due) return;
        el.remindText.textContent = 'فاضل ورد النهاردة — الربع ' + num(wird.pos) + ' من ' + num(WIRD_COUNT);
        if (wird.remind.told !== dayOf(Date.now()) && 'Notification' in window &&
            Notification.permission === 'granted' && 'serviceWorker' in navigator) {
            wird.remind.told = dayOf(Date.now());
            saveWird();
            navigator.serviceWorker.ready.then(function (reg) {
                reg.showNotification('فاضل ورد النهاردة', {
                    body: 'الربع ' + num(wird.pos) + ' من ' + num(WIRD_COUNT),
                    tag: 'adhkar-wird',
                    dir: 'rtl',
                    lang: 'ar',
                    icon: './icon-192.png',
                    badge: './icon-192.png'
                });
            }).catch(function () {});
        }
    }

    /* ---------------- settings ---------------- */

    function switchRow(label, on, onChange) {
        var row = document.createElement('div');
        row.className = 'set-row';
        var text = document.createElement('span');
        text.className = 'set-text';
        text.textContent = label;
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'switch' + (on ? ' is-on' : '');
        button.setAttribute('role', 'switch');
        button.setAttribute('aria-checked', on ? 'true' : 'false');
        button.setAttribute('aria-label', label);
        var knob = document.createElement('span');
        knob.className = 'knob';
        button.appendChild(knob);
        button.addEventListener('click', function () { onChange(!on); });
        row.appendChild(text);
        row.appendChild(button);
        return row;
    }

    function selectOf(label, options, current, onPick) {
        var select = document.createElement('select');
        select.className = 'set-select';
        select.setAttribute('aria-label', label);
        options.forEach(function (pair) {
            var option = document.createElement('option');
            option.value = String(pair[0]);
            option.textContent = pair[1];
            if (pair[0] === current) option.selected = true;
            select.appendChild(option);
        });
        select.addEventListener('change', function () { onPick(Number(select.value)); });
        return select;
    }

    function buildTimePicker() {
        var wrap = document.createElement('div');
        wrap.className = 'set-time';
        var h24 = wird.remind.h;
        var shown = h24 % 12;
        if (shown === 0) shown = 12;
        var hours = [];
        for (var i = 1; i <= 12; i++) hours.push([i, num(i)]);
        var minutes = [];
        for (var m = 0; m < 60; m += 5) minutes.push([m, num(pad(m))]);
        function commit(part, value) {
            if (part === 'h') {
                wird.remind.h = (wird.remind.h >= 12)
                    ? (value % 12) + 12
                    : (value % 12);
            } else if (part === 'm') {
                wird.remind.m = value;
            } else {
                wird.remind.h = value ? (shown % 12) + 12 : shown % 12;
            }
            wird.remind.told = '';
            saveWird();
            paintBanner();
            paintSheet();
            toast('هنبهك الساعة ' + clockOf(reminderTime()));
        }
        wrap.appendChild(selectOf('الساعة', hours, shown, function (v) { commit('h', v); }));
        wrap.appendChild(selectOf('الدقيقة', minutes, wird.remind.m, function (v) { commit('m', v); }));
        wrap.appendChild(selectOf('صباحًا أو مساءً', [[0, 'ص'], [1, 'م']], h24 >= 12 ? 1 : 0, function (v) { commit('ap', v); }));
        return wrap;
    }

    function paintSettingsSheet() {
        el.sheetTitle.textContent = 'الإعدادات';

        var reminderLabel = document.createElement('p');
        reminderLabel.className = 'set-label';
        reminderLabel.textContent = 'تذكير الورد';
        el.sheetBody.appendChild(reminderLabel);

        var reminderRow = document.createElement('div');
        reminderRow.className = 'set-row';
        var label = document.createElement('span');
        label.className = 'set-text';
        label.textContent = 'تذكير يومي بالورد';
        reminderRow.appendChild(label);
        reminderRow.appendChild(buildTimePicker());
        el.sheetBody.appendChild(reminderRow);
        el.sheetBody.appendChild(switchRow('التذكير شغّال', wird.remind.on, function (on) {
            wird.remind.on = on;
            wird.remind.told = '';
            if (on) { askNotify(); askPeriodic(); }
            saveWird();
            paintSheet();
            paintBanner();
            toast(on ? 'التذكير اتفعّل الساعة ' + clockOf(reminderTime()) : 'التذكير اتقفل');
        }));

        var note = document.createElement('p');
        note.className = 'set-note';
        note.textContent = 'التنبيه بيظهر جوه التطبيق دايمًا. ولو ثبّت التطبيق على الشاشة الرئيسية وسمحت بالإشعارات، بيوصلك كإشعار كمان — وده بيعتمد على نظام الموبايل.';
        el.sheetBody.appendChild(note);

        var digitsLabel = document.createElement('p');
        digitsLabel.className = 'set-label';
        digitsLabel.textContent = 'شكل الأرقام';
        el.sheetBody.appendChild(digitsLabel);

        var seg = document.createElement('div');
        seg.className = 'seg';
        [['ar', '٠١٢٣'], ['lat', '0123']].forEach(function (pair) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'seg-btn' + (wird.prefs.digits === pair[0] ? ' is-on' : '');
            button.textContent = pair[1];
            button.setAttribute('aria-pressed', wird.prefs.digits === pair[0] ? 'true' : 'false');
            button.addEventListener('click', function () {
                wird.prefs.digits = pair[0];
                saveWird();
                painted.day = null;   // the prayer strip is drawn with the old digits
                tick();
                paintSheet();
                render();
                toast('الأرقام بقت ' + pair[1]);
            });
            seg.appendChild(button);
        });
        el.sheetBody.appendChild(seg);

        var fsLabel = document.createElement('p');
        fsLabel.className = 'set-label';
        fsLabel.textContent = 'حجم الخط في الأذكار والورد';
        el.sheetBody.appendChild(fsLabel);

        var sizes = document.createElement('div');
        sizes.className = 'seg seg-size';
        [['sm', 'أب', 'صغير'], ['md', 'أب', 'عادي'], ['lg', 'أب', 'كبير'], ['xl', 'أب', 'أكبر']].forEach(function (pair) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'seg-btn fs-' + pair[0] + (wird.prefs.fs === pair[0] ? ' is-on' : '');
            button.textContent = pair[1];
            button.setAttribute('aria-label', 'حجم ' + pair[2]);
            button.setAttribute('aria-pressed', wird.prefs.fs === pair[0] ? 'true' : 'false');
            button.addEventListener('click', function () {
                wird.prefs.fs = pair[0];
                applyFontSize();
                saveWird();
                paintSheet();
                toast('حجم الخط بقى ' + pair[2]);
            });
            sizes.appendChild(button);
        });
        el.sheetBody.appendChild(sizes);

        el.sheetBody.appendChild(switchRow('اهتزاز خفيف مع العد', wird.prefs.haptics, function (on) {
            wird.prefs.haptics = on;
            saveWird();
            paintSheet();
            if (on) buzz(14);
            toast(on ? 'الاهتزاز اتفعّل' : 'الاهتزاز اتقفل');
        }));

        var done = doneCount();
        if (done >= WIRD_COUNT) {
            var again = document.createElement('button');
            again.type = 'button';
            again.className = 'navbtn set-restart';
            again.textContent = 'ابدأ ختمة جديدة';
            again.addEventListener('click', function () {
                closeSheet();
                restartKhatma();
            });
            el.sheetBody.appendChild(again);
        }

        if (wird.khatmas) {
            var count = document.createElement('p');
            count.className = 'set-note';
            count.textContent = 'ختمت ' + num(wird.khatmas) + ' ختمة قبل كده.';
            el.sheetBody.appendChild(count);
        }

        var backupLabel = document.createElement('p');
        backupLabel.className = 'set-label';
        backupLabel.textContent = 'نسخة احتياطية من بياناتك';
        el.sheetBody.appendChild(backupLabel);

        var backupNote = document.createElement('p');
        backupNote.className = 'set-note';
        backupNote.textContent = 'عدّاداتك، ومكانك في كل قسم، وسلسلة الورد، ومكان الختمة، والإعدادات — كلها متخزنة على الجهاز ده لوحده. احفظ نسخة قبل ما تحدّث التطبيق أو تغيّر الموبايل.';
        el.sheetBody.appendChild(backupNote);

        if (hasProgress()) {
            var last = wird.prefs.lastBackup;
            var stale = !last || (dayNumber(dayOf(Date.now())) - dayNumber(last)) > 40;
            if (stale) {
                var nudge = document.createElement('p');
                nudge.className = 'set-note set-nudge';
                nudge.textContent = last
                    ? 'آخر نسخة احتياطية كانت من ' + longDay(last) + '. خد نسخة جديدة.'
                    : 'لسه ما حفظتش نسخة من بياناتك.';
                el.sheetBody.appendChild(nudge);
            }
        }

        var backupRow = document.createElement('div');
        backupRow.className = 'wird-tools';
        [['احفظ نسخة', 'export'], ['استرجع نسخة', 'import']].forEach(function (pair) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'tool';
            button.textContent = pair[0];
            button.addEventListener('click', function () { openSheet(pair[1]); });
            backupRow.appendChild(button);
        });
        el.sheetBody.appendChild(backupRow);
    }

    /* ---------------- backup: save and restore ---------------- */

    function hasProgress() {
        if (doneCount() > 0) return true;
        for (var i = 0; i < SETS.length; i++) {
            var counts = state.c[SETS[i]] || [];
            for (var j = 0; j < counts.length; j++) if (counts[j] > 0) return true;
        }
        return false;
    }

    function backupPayload() {
        /* Built from what the app is holding right now, not only from what has
           reached localStorage yet: on a fresh install nothing is written until
           the first tap, and the file still has to be a usable backup. */
        var data = {};
        data[KEY] = state;
        data[WIRD_KEY] = wird;
        data[THEME_KEY] = themeMode;
        return { app: 'adhkar', v: 1, savedAt: new Date().toISOString(), data: data };
    }

    function backupText() {
        return JSON.stringify(backupPayload(), null, 2);
    }

    function backupName() {
        return 'adhkar-backup-' + dayOf(Date.now()) + '.json';
    }

    function markBackedUp() {
        wird.prefs.lastBackup = dayOf(Date.now());
        saveWird();
    }

    function saveBackupFile() {
        var text = backupText();
        try {
            var blob = new Blob([text], { type: 'application/json' });
            var url = URL.createObjectURL(blob);
            var link = document.createElement('a');
            link.href = url;
            link.download = backupName();
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
            markBackedUp();
            toast('جهزت الملف: ' + backupName());
        } catch (e) {
            toast('مش قادر أحفظ ملف هنا، استخدم «نسخ النص»');
        }
    }

    function readBackup(raw) {
        var json = JSON.parse(raw);
        var data = json && json.data && typeof json.data === 'object' ? json.data : json;
        if (!data || typeof data !== 'object') throw new Error('bad');
        var out = {};
        var dayState = data[KEY];
        if (dayState && typeof dayState === 'object' && (dayState.c || dayState.idx)) out[KEY] = dayState;
        var wirdState = data[WIRD_KEY];
        if (wirdState && typeof wirdState === 'object' && (wirdState.done || wirdState.pos)) out[WIRD_KEY] = wirdState;
        var theme = data[THEME_KEY];
        if (theme === 'auto' || theme === 'dark' || theme === 'light') out[THEME_KEY] = theme;
        if (!Object.keys(out).length) throw new Error('empty');
        return out;
    }

    function applyBackup(raw) {
        var out = readBackup(raw);
        /* «اللي محفوظ دلوقتي هيتبدل باللي في النسخة»: anything the backup does
           not carry is cleared too, so yesterday's state cannot survive it. */
        [KEY, WIRD_KEY, THEME_KEY].forEach(function (key) {
            try { window.localStorage.removeItem(key); } catch (e) { storageOk = false; }
        });
        Object.keys(out).forEach(function (key) {
            var value = out[key];
            try {
                window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
            } catch (e) { storageOk = false; }
        });
    }

    function paintExportSheet() {
        el.sheetTitle.textContent = 'حفظ نسخة';

        var note = document.createElement('p');
        note.className = 'set-note';
        note.textContent = 'الملف فيه كل اللي محفوظ في التطبيق. خليه في مكان آمن على جهازك، أو في أي حاجة بتزامن ملفاتك.';
        el.sheetBody.appendChild(note);

        var actions = document.createElement('div');
        actions.className = 'wird-tools';
        var save = document.createElement('button');
        save.type = 'button';
        save.className = 'tool';
        save.textContent = 'حفظ ملف';
        save.addEventListener('click', saveBackupFile);
        var copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'tool';
        copy.textContent = 'نسخ النص';
        copy.addEventListener('click', function () {
            copyText(backupText()).then(function () {
                toast('اتنسخ نص النسخة');
            }).catch(function () {
                toast('مش قادر أنسخ، حدد النص بإيدك');
            });
        });
        actions.appendChild(save);
        actions.appendChild(copy);
        el.sheetBody.appendChild(actions);

        var box = document.createElement('textarea');
        box.className = 'backup-box';
        box.readOnly = true;
        box.setAttribute('aria-label', 'نص النسخة');
        box.value = backupText();
        el.sheetBody.appendChild(box);

        var hint = document.createElement('p');
        hint.className = 'set-note';
        hint.textContent = 'لو الزرار مش بيحفظ ملف على جهازك، اضغط «نسخ النص» والصقه في ملاحظة أو في رسالة لنفسك.';
        el.sheetBody.appendChild(hint);
    }

    function paintImportSheet() {
        el.sheetTitle.textContent = 'استرجاع نسخة';

        var note = document.createElement('p');
        note.className = 'set-note';
        note.textContent = 'اختار ملف النسخة، أو الصق نصها تحت. اللي محفوظ دلوقتي هيتبدل باللي في النسخة.';
        el.sheetBody.appendChild(note);

        var pick = document.createElement('input');
        pick.type = 'file';
        pick.className = 'backup-file';
        pick.accept = '.json,application/json';
        pick.setAttribute('aria-label', 'اختار ملف النسخة');
        pick.tabIndex = -1;

        var pickRow = document.createElement('div');
        pickRow.className = 'wird-tools';
        var pickButton = document.createElement('button');
        pickButton.type = 'button';
        pickButton.className = 'tool';
        pickButton.textContent = 'اختار ملف النسخة';
        pickButton.addEventListener('click', function () { pick.click(); });
        pickRow.appendChild(pickButton);
        pickRow.appendChild(pick);

        var box = document.createElement('textarea');
        box.className = 'backup-box';
        box.placeholder = 'أو الصق نص النسخة هنا';
        box.setAttribute('aria-label', 'نص النسخة');

        var message = document.createElement('p');
        message.className = 'set-note';
        message.setAttribute('role', 'status');

        pick.addEventListener('change', function () {
            var file = pick.files && pick.files[0];
            if (!file) return;
            var reader = new FileReader();
            reader.onload = function () {
                box.value = String(reader.result || '');
                message.textContent = 'اتقري الملف: ' + file.name;
            };
            reader.onerror = function () { message.textContent = 'مش قادر أقرا الملف ده.'; };
            reader.readAsText(file);
        });

        var go = document.createElement('button');
        go.type = 'button';
        go.className = 'navbtn set-restart';
        go.textContent = 'استرجع البيانات';
        var armed = false;
        var timer = 0;
        go.addEventListener('click', function () {
            if (!box.value.trim()) {
                message.textContent = 'مفيش نص في الخانة. اختار ملف أو الصق النص.';
                return;
            }
            if (!armed) {
                armed = true;
                go.classList.add('is-armed');
                go.textContent = 'متأكد؟ ده هيبدل بياناتك الحالية';
                timer = window.setTimeout(function () {
                    armed = false;
                    go.classList.remove('is-armed');
                    go.textContent = 'استرجع البيانات';
                }, 5000);
                return;
            }
            window.clearTimeout(timer);
            try {
                applyBackup(box.value);
            } catch (e) {
                armed = false;
                go.classList.remove('is-armed');
                go.textContent = 'استرجع البيانات';
                message.textContent = (e && e.message === 'empty')
                    ? 'النسخة دي مفيهاش أي بيانات محفوظة.'
                    : 'النص ده مش نسخة صالحة من التطبيق.';
                return;
            }
            message.textContent = 'تم الاسترجاع. بنعيد تحميل التطبيق...';
            window.setTimeout(function () { window.location.reload(); }, 700);
        });

        el.sheetBody.appendChild(pickRow);
        el.sheetBody.appendChild(box);
        el.sheetBody.appendChild(message);
        el.sheetBody.appendChild(go);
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
        el.surahSub.textContent = num(total) + ' آية، الرسم العثماني';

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
                var badge = document.createElement('span');
                badge.className = 'wird-num';
                badge.textContent = '\uFD3F' + num(ayah[0]) + '\uFD3E';
                p.appendChild(badge);
                body.appendChild(p);
            });
        });
        el.surahBody.textContent = '';
        el.surahBody.appendChild(body);
        try { el.top.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    }

    el.openSurahs.addEventListener('click', openSurahs);
    /* ---------------- reading mode ---------------- */
    function setReading(on) {
        document.body.classList.toggle('reading', on);
        if (el.readBar) el.readBar.hidden = !on;
    }

    function readingTap(event) {
        var target = event.target;
        if (target && target.closest && target.closest('button, a, input, select, textarea')) return;
        var selection = window.getSelection ? window.getSelection() : null;
        if (selection && String(selection).length) return;
        setReading(!document.body.classList.contains('reading'));
    }

    el.read.addEventListener('click', readingTap);
    el.wirdBody.addEventListener('click', readingTap);
    if (el.readExit) el.readExit.addEventListener('click', function () { setReading(false); });

    el.surahBack.addEventListener('click', function () {
        el.surahs.hidden = true;
        el.surahbar.hidden = true;
        render();
        try { el.top.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    });


    /* ---------------- wird wiring ---------------- */

    el.wirdDone.addEventListener('click', function () { markDone(wird.pos); });
    el.wirdPrev.addEventListener('click', function () { stepRub(-1); });
    el.wirdNext.addEventListener('click', function () { stepRub(1); });
    el.wirdUndo.addEventListener('click', undoLast);
    el.wirdCopy.addEventListener('click', copyRub);
    el.wirdShare.addEventListener('click', shareRub);
    el.openIndex.addEventListener('click', function () { openSheet('index'); });
    el.openSettings.addEventListener('click', function () { openSheet('settings'); });
    el.progressBox.addEventListener('click', function () { openSheet('list'); });
    el.openSettingsTop.addEventListener('click', function () { openSheet('settings'); });
    el.sheetClose.addEventListener('click', closeSheet);
    el.wirdRestart.addEventListener('click', restartKhatma);

    el.sheet.addEventListener('click', function (event) {
        if (event.target === el.sheet) closeSheet();
    });
    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !el.sheet.hidden) closeSheet();
    });
    /* the sheet says aria-modal, so Tab has to stay inside it */
    el.sheet.addEventListener('keydown', function (event) {
        if (event.key !== 'Tab') return;
        var nodes = el.sheet.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        var list = Array.prototype.filter.call(nodes, function (node) {
            return !node.disabled && node.offsetParent !== null;
        });
        if (!list.length) return;
        var first = list[0];
        var last = list[list.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    });

    if (el.remindOpen) {
        el.remindOpen.addEventListener('click', function () {
            chooseSet(WIRD);
        });
    }
    if (el.remindSkip) {
        el.remindSkip.addEventListener('click', function () {
            wird.remind.skipped = dayOf(Date.now());
            saveWird();
            paintBanner();
        });
    }

    var scrollTick = false;
    window.addEventListener('scroll', function () {
        if (scrollTick) return;
        scrollTick = true;
        window.requestAnimationFrame(function () {
            scrollTick = false;
            rememberScroll();
        });
    }, { passive: true });

    window.addEventListener('pagehide', function () {
        rememberScroll();
        try { window.localStorage.setItem(WIRD_KEY, JSON.stringify(wird)); } catch (e) {}
    });
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            rememberScroll();
            try { window.localStorage.setItem(WIRD_KEY, JSON.stringify(wird)); } catch (e) {}
        } else {
            paintBanner();
        }
    });

    paintBanner();
    window.setInterval(paintBanner, 30000);
    window.setTimeout(tellWirdWorker, 3000);

    if (el.wirdRetry) {
        el.wirdRetry.addEventListener('click', function () {
            el.wirdRetry.hidden = true;
            el.wirdMsg.textContent = 'بجيب نص الورد...';
            renderWird();
        });
    }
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
                // last row of the table: today still has its five times, there is
                // just nothing after them to count down to
                paintStrip(list, null, now);
                painted.day = today;
                painted.next = 'end';
                el.nextName.textContent = 'مواقيت النهاردة خلصت';
                el.nextTime.textContent = '';
                el.nextTomorrow.hidden = true;
                if (el.countdown.parentNode) el.countdown.parentNode.hidden = true;
                return;
            }
            next = ahead[0];
            tomorrow = true;
        }
        if (el.countdown.parentNode) el.countdown.parentNode.hidden = false;

        var key = next.key + dayOf(next.at);
        if (painted.day !== today || painted.next !== key) {
            // after Isha the next prayer is tomorrow's Fajr, so nothing on
            // today's strip is "next" any more
            paintStrip(list, tomorrow ? null : next, now);
            painted.day = today;
            painted.next = key;
        }

        el.nextName.textContent = next.name;
        el.nextTime.textContent = clockOf(next.at);
        el.nextTomorrow.hidden = !tomorrow;
        el.countdown.textContent = num(countdownText(next.at - now));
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

})();
