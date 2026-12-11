(function () {
    'use strict';

    var KEY = 'adhkar.v1';
    var SETS = window.ADHKAR_SETS;
    var ADHKAR = window.ADHKAR;
    var TAB_LABEL = { 'صباح': 'أذكار الصباح', 'مساء': 'أذكار المساء' };

    /* ---------------- saved state ---------------- */

    var storageOk = true;

    function blankCounts() {
        var counts = {};
        SETS.forEach(function (name) {
            counts[name] = ADHKAR[name].map(function () { return 0; });
        });
        return counts;
    }

    function normalize(value) {
        var next = { set: 'مساء', idx: 0, c: blankCounts() };
        if (!value || typeof value !== 'object') return next;
        if (value.set === 'صباح' || value.set === 'مساء') next.set = value.set;
        SETS.forEach(function (name) {
            var stored = value.c && Array.isArray(value.c[name]) ? value.c[name] : [];
            next.c[name] = ADHKAR[name].map(function (item, index) {
                var count = Number(stored[index]);
                if (!isFinite(count) || count <= 0) return 0;
                return Math.min(Math.floor(count), item.n);
            });
        });
        var idx = Number(value.idx);
        if (isFinite(idx)) next.idx = Math.min(Math.max(0, Math.floor(idx)), ADHKAR[next.set].length);
        return next;
    }

    function read() {
        try {
            return JSON.parse(window.localStorage.getItem(KEY) || 'null');
        } catch (e) {
            storageOk = false;
            return null;
        }
    }

    var state = normalize(read());

    function save() {
        try {
            window.localStorage.setItem(KEY, JSON.stringify(state));
        } catch (e) {
            storageOk = false;
        }
    }

    /* ---------------- elements ---------------- */

    function id(name) { return document.getElementById(name); }

    var el = {
        prayers: id('prayers'),
        nextName: id('nextName'),
        nextTime: id('nextTime'),
        nextTomorrow: id('nextTomorrow'),
        countdown: id('countdown'),
        strip: id('strip'),
        tabs: Array.prototype.slice.call(document.querySelectorAll('.tab')),
        progress: id('progress'),
        bar: id('bar'),
        storage: id('storage'),
        read: id('read'),
        name: id('name'),
        text: id('text'),
        note: id('note'),
        tap: id('tap'),
        fill: id('fill'),
        count: id('count'),
        hint: id('hint'),
        nav: id('nav'),
        prev: id('prev'),
        next: id('next'),
        done: id('done'),
        doneSub: id('doneSub'),
        again: id('again')
    };

    /* ---------------- adhkar ---------------- */

    function buzz(pattern) {
        try {
            if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
        } catch (e) { /* vibration is optional */ }
    }

    function render() {
        var list = ADHKAR[state.set];
        var finished = state.idx >= list.length;

        el.tabs.forEach(function (tab) {
            var on = tab.dataset.set === state.set;
            tab.classList.toggle('is-on', on);
            tab.setAttribute('aria-pressed', on ? 'true' : 'false');
        });

        el.progress.textContent = finished
            ? 'خلصت'
            : 'الذكر ' + (state.idx + 1) + ' من ' + list.length;
        el.bar.style.width = Math.round(((finished ? list.length : state.idx) / list.length) * 100) + '%';

        if (!storageOk) {
            el.storage.hidden = false;
            el.storage.textContent = 'مش قادر أحفظ مكانك في المتصفح ده.';
        }

        if (finished) {
            el.read.hidden = true;
            el.tap.hidden = true;
            el.nav.hidden = true;
            el.done.hidden = false;
            el.doneSub.textContent = 'كل أذكار ' + state.set + ' خلصت.';
            return;
        }

        var item = list[state.idx];
        var count = state.c[state.set][state.idx];
        var reached = count >= item.n;

        el.done.hidden = true;
        el.read.hidden = false;
        el.tap.hidden = false;
        el.nav.hidden = false;

        el.name.textContent = item.t;
        el.text.textContent = item.x;
        if (item.note) {
            el.note.hidden = false;
            el.note.textContent = item.note;
        } else {
            el.note.hidden = true;
        }

        el.tap.classList.toggle('is-done', reached);
        el.count.textContent = reached ? '✓' : count + ' / ' + item.n;
        el.hint.textContent = reached ? 'التالي' : 'دوس لما تخلص';
        el.fill.style.width = Math.min(100, Math.round((count / item.n) * 100)) + '%';
        el.tap.setAttribute('aria-label', reached ? 'الذكر التالي' : 'عدّ التكرار: ' + count + ' من ' + item.n);
        el.prev.disabled = state.idx === 0;
    }

    function goTo(index) {
        var list = ADHKAR[state.set];
        state.idx = Math.min(Math.max(0, index), list.length);
        save();
        render();
    }

    function chooseSet(name) {
        if (name === state.set) return;
        state.set = name;
        state.idx = 0;
        save();
        render();
    }

    function tap() {
        var list = ADHKAR[state.set];
        if (state.idx >= list.length) return;
        var item = list[state.idx];
        var count = state.c[state.set][state.idx];

        if (count >= item.n) {
            buzz(10);
            goTo(state.idx + 1);
            return;
        }

        var next = count + 1;
        state.c[state.set][state.idx] = next;
        buzz(next === item.n ? [30, 50, 30, 50, 90] : 12);
        save();
        render();

        if (next === item.n) {
            var set = state.set;
            var index = state.idx;
            window.setTimeout(function () {
                if (state.set !== set || state.idx !== index) return;
                if (state.c[set][index] >= ADHKAR[set][index].n) goTo(index + 1);
            }, 650);
        }
    }

    function restart() {
        state.c[state.set] = ADHKAR[state.set].map(function () { return 0; });
        state.idx = 0;
        save();
        render();
    }

    el.tap.addEventListener('click', tap);
    el.prev.addEventListener('click', function () { goTo(state.idx - 1); });
    el.next.addEventListener('click', function () { goTo(state.idx + 1); });
    el.again.addEventListener('click', restart);
    el.tabs.forEach(function (tab) {
        tab.addEventListener('click', function () { chooseSet(tab.dataset.set); });
    });

    /* ---------------- prayer times ---------------- */

    var CAIRO = 'Africa/Cairo';
    var dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO, year: 'numeric', month: '2-digit', day: '2-digit' });
    var clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: CAIRO, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    var partsFmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: CAIRO, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });

    var DAYS = window.PRAYER_RAW.trim().split('\n').map(function (line) {
        var parts = line.trim().split(/\s+/);
        return {
            date: parts[0],
            fajr: minutes(parts[1]),
            dhuhr: minutes(parts[3]),
            asr: minutes(parts[4]),
            maghrib: minutes(parts[5]),
            isha: minutes(parts[6])
        };
    });

    var BY_DATE = {};
    DAYS.forEach(function (day) { BY_DATE[day.date] = day; });

    function minutes(hhmm) {
        var bits = hhmm.split(':');
        return Number(bits[0]) * 60 + Number(bits[1]);
    }

    function cairoDate(now) { return dateFmt.format(now); }

    function cairoSeconds(now) {
        var bits = clockFmt.format(now).split(':');
        return Number(bits[0]) * 3600 + Number(bits[1]) * 60 + Number(bits[2]);
    }

    function cairoOffset(instant) {
        var parts = partsFmt.formatToParts(new Date(instant));
        var value = function (type) {
            for (var i = 0; i < parts.length; i++) if (parts[i].type === type) return Number(parts[i].value);
            return 0;
        };
        return Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second')) - instant;
    }

    function cairoInstant(date, mins, now) {
        var bits = date.split('-').map(Number);
        var wall = Date.UTC(bits[0], bits[1] - 1, bits[2], Math.floor(mins / 60), mins % 60, 0);
        var guess = wall - cairoOffset(now.getTime());
        return wall - cairoOffset(guess);
    }

    function shiftDate(date, days) {
        var bits = date.split('-').map(Number);
        var moved = new Date(Date.UTC(bits[0], bits[1] - 1, bits[2] + days));
        var m = String(moved.getUTCMonth() + 1);
        var d = String(moved.getUTCDate());
        return moved.getUTCFullYear() + '-' + (m.length < 2 ? '0' + m : m) + '-' + (d.length < 2 ? '0' + d : d);
    }

    function isFriday(date) {
        var bits = date.split('-').map(Number);
        return new Date(Date.UTC(bits[0], bits[1] - 1, bits[2])).getUTCDay() === 5;
    }

    function slotsFor(date) {
        var day = BY_DATE[date];
        if (!day) return [];
        var noon = isFriday(date) ? 'الجمعة' : 'الظهر';
        return [
            { key: 'fajr', name: 'الفجر', minutes: day.fajr, date: date },
            { key: 'dhuhr', name: noon, minutes: day.dhuhr, date: date },
            { key: 'asr', name: 'العصر', minutes: day.asr, date: date },
            { key: 'maghrib', name: 'المغرب', minutes: day.maghrib, date: date },
            { key: 'isha', name: 'العشاء', minutes: day.isha, date: date }
        ];
    }

    function clock(mins) {
        var hour = Math.floor(mins / 60);
        var minute = mins % 60;
        var suffix = hour < 12 ? 'ص' : 'م';
        var shown = hour % 12 === 0 ? 12 : hour % 12;
        return shown + ':' + (minute < 10 ? '0' + minute : minute) + ' ' + suffix;
    }

    function countdownText(ms) {
        var total = Math.max(0, Math.floor(ms / 1000));
        var hours = Math.floor(total / 3600);
        var mins = Math.floor((total % 3600) / 60);
        var secs = total % 60;
        var tail = (mins < 10 ? '0' + mins : mins) + ':' + (secs < 10 ? '0' + secs : secs);
        return hours > 0 ? hours + ':' + tail : tail;
    }

    var painted = { date: null, next: null };

    function paintStrip(slots, next, today, seconds) {
        el.strip.textContent = '';
        slots.forEach(function (slot) {
            var li = document.createElement('li');
            if (next && next.key === slot.key && next.date === today) li.className = 'is-next';
            else if (slot.minutes * 60 <= seconds) li.className = 'is-past';
            var name = document.createElement('span');
            name.className = 'strip-name';
            name.textContent = slot.name;
            var time = document.createElement('span');
            time.className = 'strip-time';
            time.textContent = clock(slot.minutes);
            li.appendChild(name);
            li.appendChild(time);
            el.strip.appendChild(li);
        });
    }

    function tick() {
        var now = new Date();
        var today = cairoDate(now);
        if (!BY_DATE[today]) {
            el.prayers.hidden = true;
            return;
        }
        el.prayers.hidden = false;

        var slots = slotsFor(today);
        var seconds = cairoSeconds(now);
        var next = null;
        for (var i = 0; i < slots.length; i++) {
            if (slots[i].minutes * 60 > seconds) { next = slots[i]; break; }
        }
        if (!next) {
            var tomorrow = shiftDate(today, 1);
            var early = slotsFor(tomorrow);
            if (early.length) next = early[0];
        }

        var key = next ? next.key + next.date : '';
        if (painted.date !== today || painted.next !== key) {
            paintStrip(slots, next, today, seconds);
            painted.date = today;
            painted.next = key;
        }

        if (next) {
            el.nextName.textContent = next.name;
            el.nextTime.textContent = clock(next.minutes);
            el.nextTomorrow.hidden = next.date === today;
            el.countdown.textContent = countdownText(cairoInstant(next.date, next.minutes, now) - now.getTime());
        }
    }

    /* ---------------- start ---------------- */

    render();
    tick();
    window.setInterval(tick, 1000);

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', function () {
            navigator.serviceWorker.register('./sw.js').catch(function () { /* offline support is a bonus */ });
        });
    }
})();
