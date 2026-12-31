/* ==========================================================================
   Alkarma Gates — حضور الأمن
   Guard check-in / check-out with a photo taken at that moment and the
   device location. Plain JS, no dependencies, no build step.
   ========================================================================== */
'use strict';

(function () {
  var SB_URL = 'https://jrcjlpmwfufwovxphlvp.supabase.co';
  var SB_KEY = 'sb_publishable_RpiqGg3IxSui9UuoExQQ_g_T1DIGWcd';
  var TZ = 'Africa/Cairo';
  var SESSION_KEY = 'att-session';
  var EMAIL_KEY = 'att-email';
  var DEFAULT_EMAIL = 'alkarmagates1@gmail.com';
  var PRESENT_WINDOW_H = 20;      /* a shift may cross midnight */
  var AUTO_BACK_MS = 14000;
  var GRACE_MIN = 10;   /* default */
  var graceMin = 10;     /* manager setting, from att_settings.grace_min */

  /* three fixed shifts, Africa/Cairo */
  var SHIFTS = {
    1: { start: 8,  end: 16, label: '8 الصبح – 4 العصر',   short: '8ص–4م' },
    2: { start: 16, end: 24, label: '4 العصر – 12 بالليل', short: '4م–12م' },
    3: { start: 0,  end: 8,  label: '12 بالليل – 8 الصبح', short: '12م–8ص' }
  };

  /* ------------------------------------------------------------ helpers */

  var GTOKEN_KEY = 'att-g-token';
  var guardToken = null;

  function readGuardToken() {
    try { guardToken = localStorage.getItem(GTOKEN_KEY) || null; } catch (e) { guardToken = null; }
    return guardToken;
  }
  function saveGuardToken(t) {
    guardToken = t || null;
    try { if (t) localStorage.setItem(GTOKEN_KEY, t); else localStorage.removeItem(GTOKEN_KEY); } catch (e) {}
  }

  function el(id) { return document.getElementById(id); }

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }

  function toLatinDigits(s) {
    return String(s).replace(/[\u0660-\u0669\u06F0-\u06F9]/g, function (d) {
      var c = d.charCodeAt(0);
      return String(c >= 0x06F0 ? c - 0x06F0 : c - 0x0660);
    });
  }

  /* Loose Arabic folding for search only — never for display. */
  function norm(v) {
    if (v == null) return '';
    return toLatinDigits(String(v))
      .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
      .replace(/\u0640/g, '')
      .replace(/[\u064B-\u0652\u0670]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0626/g, '\u064A')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0629/g, '\u0647')
      .replace(/\s+/g, ' ')
      .trim();
  }

  var WEEK = ['الأحد', 'الاتنين', 'الثلاثا', 'الأربعا', 'الخميس', 'الجمعة', 'السبت'];
  var MONTH = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
               'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  function tzParts(d) {
    var p = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(d).reduce(function (o, x) { o[x.type] = x.value; return o; }, {});
    return p;
  }

  function tzOffsetMs(d) {
    var p = tzParts(d);
    var asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute, +p.second);
    return asUTC - Math.floor(d.getTime() / 1000) * 1000;
  }

  /* Local (Cairo) calendar day -> UTC instants */
  function dayBounds(y, m, d) {
    var guess = Date.UTC(y, m - 1, d, 0, 0, 0);
    var off = tzOffsetMs(new Date(guess));
    var start = guess - off;
    off = tzOffsetMs(new Date(start));
    start = guess - off;
    var end = start + 24 * 3600 * 1000;
    return { start: new Date(start), end: new Date(end) };
  }

  function cairoNow() {
    var p = tzParts(new Date());
    return { y: +p.year, m: +p.month, d: +p.day, hh: +p.hour % 24, mm: +p.minute };
  }

  function shiftNo() {
    var n = cairoNow();
    if (n.hh >= 8 && n.hh < 16) return 1;
    if (n.hh >= 16) return 2;
    return 3;
  }

  function shiftStartAt(no, ref) {
    var p = tzParts(ref || new Date());
    var b = dayBounds(+p.year, +p.month, +p.day);
    return new Date(b.start.getTime() + SHIFTS[no].start * 3600 * 1000);
  }

  function shiftEndAt(no, ref) {
    return new Date(shiftStartAt(no, ref).getTime() + 8 * 3600 * 1000);
  }

  function lateMin(no, iso) {
    var d = (new Date(iso).getTime() - shiftStartAt(no, new Date(iso)).getTime()) / 60000;
    return d > graceMin ? Math.round(d) : 0;
  }

  function earlyArrMin(no, iso) {
    var d = (shiftStartAt(no, new Date(iso)).getTime() - new Date(iso).getTime()) / 60000;
    return d > graceMin ? Math.round(d) : 0;
  }

  function earlyMin(no, iso) {
    var d = (shiftEndAt(no, new Date(iso)).getTime() - new Date(iso).getTime()) / 60000;
    return d > graceMin ? Math.round(d) : 0;
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    var p = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true
    }).formatToParts(d).reduce(function (o, x) { o[x.type] = x.value; return o; }, {});
    var hh = parseInt(p.hour, 10);
    var pm = String(p.dayPeriod || '').toLowerCase().indexOf('p') === 0;
    var h12 = hh % 12 === 0 ? 12 : hh % 12;
    return h12 + ':' + p.minute + ' ' + (pm ? 'م' : 'ص');
  }

  function fmtDayLong(d) {
    return WEEK[d.getDay()] + ' ' + d.getDate() + ' ' + MONTH[d.getMonth()] + ' ' + d.getFullYear();
  }

  function fmtDayShort(iso) {
    var d = new Date(iso);
    var p = tzParts(d);
    return (+p.day) + ' ' + MONTH[(+p.month) - 1];
  }

  function dateInputValue(d) {
    var p = tzParts(d);
    return p.year + '-' + p.month + '-' + p.day;
  }

  /* --------------------------------------------------------------- net */

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({
      apikey: SB_KEY,
      Authorization: 'Bearer ' + ((opts.token) || SB_KEY)
    }, opts.headers || {});
    return fetch(SB_URL + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body,
      cache: 'no-store'
    }).then(function (r) {
      return r.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (e) { data = t; }
        if (!r.ok) {
          var err = new Error((data && data.message) || ('HTTP ' + r.status));
          err.status = r.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function rpc(name, args, token) {
    return api('/rest/v1/rpc/' + name, {
      method: 'POST',
      token: token,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {})
    });
  }

  /* ------------------------------------------------------------ screens */

  var SCREENS = ['screen-list', 'screen-pin', 'screen-action', 'screen-req', 'screen-cam', 'screen-done', 'screen-join', 'screen-join-done', 'screen-login', 'screen-admin'];

  function show(id) {
    SCREENS.forEach(function (s) {
      var node = el(s);
      if (node) node.hidden = (s !== id);
    });
    if (id !== 'screen-cam') stopCamera();
    window.scrollTo(0, 0);
  }

  function setMsg(node, text, cls) {
    if (!node) return;
    node.textContent = text || '';
    node.className = 'msg' + (cls ? ' ' + cls : '');
  }

  /* ---------------------------------------------------------- public UI */

  var guards = [];
  var guard = null;
  var kind = null;
  var photoBlob = null;
  var photoObjUrl = null;
  var camStream = null;
  var busy = false;

  var AV_BASE = SB_URL + '/storage/v1/object/public/att-avatars/';

  function avatarUrl(path) {
    if (!path) return null;
    if (/^https?:/.test(path)) return path;
    return AV_BASE + path.replace(/^\/+/, '');
  }

  function loadGuards() {
    var grid = el('guard-grid');
    grid.innerHTML = '<p class="msg">جارٍ تحميل الأسماء…</p>';
    return rpc('att_roster', {})
      .then(function (rows) {
        guards = Array.isArray(rows) ? rows : [];
        renderGuards();
        return guards;
      })
      .catch(function () {
        grid.innerHTML = '';
        setMsg(el('list-msg'), 'مش قادرين نجيب الأسماء دلوقتي. اتأكد من النت وجرّب تحديث الصفحة.', 'msg--err');
        throw new Error('guards');
      });
  }

  function renderGuards() {
    var grid = el('guard-grid');
    if (!guards.length) {
      grid.innerHTML = '';
      setMsg(el('list-msg'), 'مفيش حد متسجل لسه. اضغط «سجّل نفسك» تحت.', '');
      return;
    }
    setMsg(el('list-msg'), '');
    grid.innerHTML = guards.map(function (g) {
      var av = avatarUrl(g.avatar_path);
      var face = av
        ? '<img class="tile-img" loading="lazy" alt="' + esc(g.name) + '" src="' + esc(av) + '">'
        : '<span class="tile-img tile-initial">' + esc((g.name || '؟').charAt(0)) + '</span>';
      return '<button class="tile" type="button" data-id="' + esc(g.id) + '">' +
        face +
        '<span class="tile-name">' + esc(g.name) + '</span>' +
        '<span class="tile-shift">' + esc(SHIFTS[+g.shift || 1].short) + '</span>' +
        '</button>';
    }).join('');

    Array.prototype.forEach.call(grid.querySelectorAll('[data-id]'), function (b) {
      b.addEventListener('click', function () {
        var g = guards.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
        if (g) openGate(g);
      });
    });
  }


  /* ------------------------------------------------- my numbers (guard) */

  function cairoDay(iso) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    } catch (e) { return ''; }
  }

  function reqKindLabel(k) {
    if (k === 'leave') return 'إجازة';
    if (k === 'late') return 'إذن تأخير';
    return 'طلب';
  }

  function reqStatusLabel(s) {
    if (s === 'approved') return 'معتمد';
    if (s === 'rejected') return 'مرفوض';
    return 'مستني';
  }

  function renderMy(s) {
    var mc = el('my-card');
    if (!mc) return;
    var exc = {};
    (s.excused || []).forEach(function (d) { exc[String(d).slice(0, 10)] = true; });
    var seen = {}, lateCount = 0;
    (s.ins || []).forEach(function (r) {
      var dk = cairoDay(r.at);
      if (!dk || exc[dk]) return;
      if (lateMin(+r.shift || 1, r.at) > 0 && !seen[dk]) { seen[dk] = true; lateCount++; }
    });
    var myIn = {}, myLeave = {}, myManualAbs = {};
    (s.ins || []).forEach(function (r) { myIn[cairoDay(r.at)] = 1; });
    (s.leaves || []).forEach(function (d) { myLeave[String(d).slice(0, 10)] = 1; });
    (s.manual_abs || []).forEach(function (d) { myManualAbs[String(d).slice(0, 10)] = 1; });
    restDays = parseRest(s.rest);
    var myAbs = absentDays({ created_at: s.since || null }, myIn, myLeave, myManualAbs, restMap(), dayWindow(28));
    var ded = Number(s.ded || 0);
    var absDed = myAbs.length * absenceDeductDays;
    var dedTotal = ded + absDed;
    var ent = (s.leave_days == null ? 21 : Number(s.leave_days));
    var used = Number(s.leave_used || 0);
    var left = Math.max(0, ent - used);
    var dedList = (s.ded_list || []).slice(0, 3);
    var reqs = (s.reqs || []).slice(0, 3);

    var html = '<p class="my-title">أرقامك انت بس</p>' +
      '<div class="my-row"><span>تأخيرك في آخر 4 أسابيع</span><b>' + (lateCount ? lateCount + ' مرة' : 'مفيش') + '</b></div>' +
      '<div class="my-row"><span>غيابك</span><b>' + (myAbs.length ? myAbs.length + ' يوم' : 'مفيش') + '</b></div>' +
      '<div class="my-row"><span>خصوماتك</span><b>' + (dedTotal > 0 ? fmtDays(dedTotal) : 'مفيش') + '</b></div>' +
      '<div class="my-row"><span>إجازتك الباقية</span><b>' + left + ' من ' + ent + ' يوم</b></div>';

    if (absDed > 0 || ded > 0) {
      html += '<div class="my-sub">من إيه</div>' +
        (absDed > 0 ? '<div class="my-line"><span>غياب (' + myAbs.length + ' يوم)</span><b>' + esc(fmtDays(absDed)) + '</b></div>' : '') +
        (ded > 0 ? '<div class="my-line"><span>خصومات مسجلة</span><b>' + esc(fmtDays(ded)) + '</b></div>' : '');
    }

    if (dedList.length) {
      html += '<div class="my-sub">تفاصيل الخصم</div>';
      dedList.forEach(function (d) {
        var day = d.day ? fmtDayShort(d.day + 'T00:00:00') : '';
        var why = d.kind === 'absence' ? 'غياب' : (d.reason ? d.reason : 'خصم');
        html += '<div class="my-line"><span>' + esc(day) + ' · ' + esc(why) + '</span><b>' + esc(fmtDays(Number(d.days))) + '</b></div>';
      });
    }

    if (reqs.length) {
      html += '<div class="my-sub">آخر طلباتك</div>';
      reqs.forEach(function (q) {
        var day = q.day ? fmtDayShort(q.day + 'T00:00:00') : '';
        var extra = q.kind === 'late' && q.minutes ? ' · ' + q.minutes + ' د' : '';
        html += '<div class="my-line"><span>' + esc(reqKindLabel(q.kind)) + ' ' + esc(day) + esc(extra) + '</span><b class="st-' + esc(q.status) + '">' + esc(reqStatusLabel(q.status)) + '</b></div>';
      });
    }

    if (lateCount > 0 || ded > 0) {
      html += '<p class="my-hint">الخصم بيتحسب لما التأخير يزيد عن المسموح. الإذن المعتمد بيشيل اليوم من الحساب.</p>';
    }

    mc.innerHTML = html;
    mc.hidden = false;
  }


  /* ------------------------------------------- بوابة الحارس (رقم سري) */

  var gate = { g: null, mode: 'pin', buf: '', pin1: '', tail: '', phone: '', forgot: false, code: '' };
  var otpOn = false;

  function openGate(g) {
    gate = { g: g, mode: g.has_pin ? 'pin' : 'tail', buf: '', pin1: '', tail: '', phone: '', forgot: false, code: '' };
    paintGate();
    show('screen-pin');
  }

  function paintGate() {
    var t = gate.mode === 'pin' ? 'اكتب الرقم السري بتاعك'
      : gate.mode === 'tail' ? 'أول مرة: اكتب آخر 4 أرقام من موبايلك'
      : gate.mode === 'phone' ? 'اكتب رقم الموبايل اللي سجلت بيه'
      : gate.mode === 'code' ? (gate.channel === 'telegram' ? 'بعتنالك كود على تيليجرام. اكتبه هنا' : 'بعتنالك كود على واتساب. اكتبه هنا')
      : gate.mode === 'new' ? (gate.forgot ? 'اختار رقم سري جديد من 4 أرقام' : 'اختار رقم سري من 4 أرقام')
      : 'اكتب نفس الرقم تاني';
    el('pin-name').textContent = gate.g ? gate.g.name : '';
    el('pin-title').textContent = t;
    var n = gate.mode === 'phone' ? 11 : gate.mode === 'code' ? 6 : 4;
    var dots = [];
    for (var i = 0; i < n; i++) dots.push('<span class="pin-dot' + (i < gate.buf.length ? ' pin-dot--on' : '') + '"></span>');
    el('pin-dots').innerHTML = dots.join('');
    if (el('pin-forgot')) el('pin-forgot').hidden = gate.mode !== 'pin';
  }

  function startForgot() {
    gate.forgot = true;
    gate.mode = 'phone';
    gate.buf = '';
    gate.pin1 = '';
    gate.tail = '';
    gate.channel = '';
    paintGate();
    setMsg(el('pin-msg'), '');
    if (gate.g) {
      rpc('att_otp_available', { p_guard: gate.g.id }).then(function (v) { otpOn = !!v; }).catch(function () { otpOn = false; });
    }
  }

  function pinLen() { return gate.mode === 'phone' ? 11 : gate.mode === 'code' ? 6 : 4; }

  function pinKey(d) {
    var max = pinLen();
    if (!gate.g || gate.buf.length >= max) return;
    gate.buf += d;
    setMsg(el('pin-msg'), '');
    paintGate();
    if (gate.buf.length === pinLen()) setTimeout(pinDone, 130);
  }

  function pinBack() {
    gate.buf = gate.buf.slice(0, -1);
    paintGate();
  }

  function pinDone() {
    var v = gate.buf;
    if (gate.mode === 'pin') { doGuardLogin(gate.g.id, v); return; }
    if (gate.mode === 'phone') {
      gate.phone = v; gate.buf = '';
      if (otpOn) { sendOtp(); return; }
      gate.mode = 'new'; paintGate(); return;
    }
    if (gate.mode === 'code') { gate.code = v; gate.mode = 'new'; gate.buf = ''; paintGate(); return; }
    if (gate.mode === 'tail') { gate.tail = v; gate.mode = 'new'; gate.buf = ''; paintGate(); return; }
    if (gate.mode === 'new') { gate.pin1 = v; gate.mode = 'confirm'; gate.buf = ''; paintGate(); return; }
    if (v !== gate.pin1) {
      gate.mode = 'new'; gate.buf = ''; gate.pin1 = '';
      paintGate();
      setMsg(el('pin-msg'), 'الرقمين مش زي بعض. جرّب تاني.', 'msg--err');
      return;
    }
    if (gate.forgot) {
      if (otpOn) { doOtpVerify(gate.g.id, gate.code, v); return; }
      doGuardReset(gate.g.id, gate.phone, v); return;
    }
    doGuardFirst(gate.g.id, gate.tail, v);
  }

  function sendOtp() {
    setMsg(el('pin-msg'), 'بنبعت الكود…');
    rpc('att_otp_start', { p_guard: gate.g.id, p_phone: gate.phone }).then(function (res) {
      if (res && res.sent) {
        gate.channel = res.channel || '';
        gate.mode = 'code';
        paintGate();
        setMsg(el('pin-msg'), res.channel === 'telegram' ? 'الكود وصلك على تيليجرام. صالح 5 دقايق.' : 'الكود وصلك على واتساب. صالح 5 دقايق.', 'msg--ok');
      } else {
        otpOn = false;
        gate.mode = 'new';
        paintGate();
        setMsg(el('pin-msg'), 'الكود مش متاح دلوقتي، فتقدر تغيّر الرقم على طول.', '');
      }
    }).catch(function (e) {
      var m = String((e && e.message) || '');
      gate.buf = ''; gate.mode = 'phone'; gate.phone = '';
      paintGate();
      setMsg(el('pin-msg'),
        m.indexOf('mismatch') > -1 ? 'الرقم ده مش مطابق للموبايل المسجل على الاسم ده. جرّب تاني.'
        : m.indexOf('too_many') > -1 ? 'طلبت كود كتير. استنى ربع ساعة وجرّب تاني.'
        : 'مش قادرين نبعت الكود دلوقتي. جرّب تاني.', 'msg--err');
    });
  }

  function doOtpVerify(id, code, pin) {
    setMsg(el('pin-msg'), 'بنتأكد…');
    rpc('att_otp_verify', { p_guard: id, p_code: code, p_pin: pin }).then(afterGuardAuth).catch(function (e) {
      var m = String((e && e.message) || '');
      gate.buf = '';
      if (m.indexOf('bad_code') > -1) { gate.mode = 'code'; paintGate(); setMsg(el('pin-msg'), 'الكود مش صح. جرّب تاني أو اطلب كود جديد.', 'msg--err'); return; }
      gate.mode = 'phone'; gate.phone = ''; gate.pin1 = ''; paintGate();
      setMsg(el('pin-msg'), m.indexOf('no_code') > -1 ? 'الكود خلص. اطلب كود جديد.' : 'مش قادرين نغيّر الرقم دلوقتي. جرّب تاني.', 'msg--err');
    });
  }

  function doGuardReset(id, phone, pin) {
    setMsg(el('pin-msg'), 'بنتأكد…');
    rpc('att_guard_reset', { p_guard: id, p_phone: phone, p_pin: pin }).then(afterGuardAuth).catch(function (e) {
      var m = String((e && e.message) || '');
      gate.buf = ''; gate.mode = 'phone'; gate.phone = ''; gate.pin1 = '';
      paintGate();
      setMsg(el('pin-msg'),
        m.indexOf('mismatch') > -1 ? 'الرقم ده مش مطابق للموبايل المسجل على الاسم ده. جرّب تاني.'
        : m.indexOf('too_many') > -1 ? 'محاولات كتير. استنى شوية وجرّب تاني.'
        : 'مش قادرين نغيّر الرقم دلوقتي. جرّب تاني.', 'msg--err');
    });
  }

  function afterGuardAuth(res) {
    if (!res || !res.token) throw new Error('AUTH');
    saveGuardToken(res.token);
    pickGuard(res.guard, true);
  }

  function doGuardLogin(id, pin) {
    setMsg(el('pin-msg'), 'بنتأكد…');
    rpc('att_guard_login', { p_guard: id, p_pin: pin }).then(afterGuardAuth).catch(function (e) {
      var m = String((e && e.message) || '');
      gate.buf = '';
      paintGate();
      setMsg(el('pin-msg'), m.indexOf('bad_pin') > -1 ? 'الرقم السري مش صح. جرّب تاني.' : 'مش قادرين ندخلك دلوقتي. جرّب تاني.', 'msg--err');
    });
  }

  function doGuardFirst(id, tail, pin) {
    setMsg(el('pin-msg'), 'بنحفظ…');
    rpc('att_guard_first', { p_guard: id, p_tail: tail, p_pin: pin }).then(afterGuardAuth).catch(function (e) {
      var m = String((e && e.message) || '');
      gate.buf = ''; gate.mode = 'tail'; gate.pin1 = ''; gate.tail = '';
      paintGate();
      setMsg(el('pin-msg'), m.indexOf('bad_tail') > -1 ? 'الأرقام دي مش مطابقة للموبايل المسجل. جرّب تاني.'
        : m.indexOf('has_pin') > -1 ? 'الاسم ده ليه رقم سري بالفعل. اكتبه.' : 'مش قادرين نحفظ الرقم. جرّب تاني.', 'msg--err');
    });
  }

  var tgTimer = null;

  function paintTg(linked) {
    var b = el('guard-tg');
    if (!b) return;
    b.hidden = !guard || linked;
    b.textContent = 'اربط تيليجرام (اختياري)';
  }

  function loadTgState() {
    if (!guard) return;
    var b = el('guard-tg');
    if (b) b.hidden = true;
    rpc('att_tg_ready', {}).then(function (ready) {
      if (!ready) { if (b) b.hidden = true; return; }
      return rpc('att_tg_linked', { p_guard: guard.id }).then(function (linked) {
        paintTg(!!linked);
      });
    }).catch(function () { if (b) b.hidden = true; });
  }

  function startTgLink() {
    if (!guard) return;
    setMsg(el('action-msg'), 'بنجهز اللينك…');
    rpc('att_tg_link_start', { p_guard: guard.id }).then(function (res) {
      if (!res || !res.url) throw new Error('NOURL');
      window.open(res.url, '_blank');
      setMsg(el('action-msg'), 'افتح تيليجرام ودوس Start، وبعدين استنى هنا.', '');
      var tries = 0;
      clearInterval(tgTimer);
      tgTimer = setInterval(function () {
        tries++;
        rpc('att_tg_poll', {}).then(function () {
          return new Promise(function (r) { setTimeout(r, 1200); });
        }).then(function () {
          return rpc('att_tg_ingest', {});
        }).then(function (out) {
          if (out && out.linked) {
            clearInterval(tgTimer);
            paintTg(true);
            setMsg(el('action-msg'), 'تم ربط تيليجرام. لو نسيت رقمك السري هتقدر تجيبه بالكود.', 'msg--ok');
          }
        }).catch(function () {});
        if (tries > 25) { clearInterval(tgTimer); setMsg(el('action-msg'), 'لو ربطت تيليجرام خلاص، اقفل الصفحة وافتحها تاني.', ''); }
      }, 2500);
    }).catch(function () {
      setMsg(el('action-msg'), 'مش قادرين نجهز اللينك دلوقتي.', 'msg--err');
    });
  }

  function guardOut() {
    var t = guardToken;
    saveGuardToken(null);
    if (t) rpc('att_guard_logout', { p_token: t }).catch(function () {});
    guard = null;
    show('screen-list');
    loadGuards().catch(function () {});
  }

  function restoreGuard() {
    var t = readGuardToken();
    if (!t) return Promise.resolve(false);
    return rpc('att_guard_me', { p_token: t }).then(function (res) {
      if (!res || !res.guard) { saveGuardToken(null); return false; }
      pickGuard(res.guard, true);
      return true;
    }).catch(function () { return false; });
  }

  function pickGuard(g, own) {
    guard = g;
    kind = null;
    el('g-name').textContent = g.name;
    el('g-shift').textContent = 'شفتك: ' + SHIFTS[+g.shift || 1].label;
    if (el('back-list')) el('back-list').hidden = !!own;
    if (el('guard-out')) el('guard-out').hidden = !own;
    if (own) loadTgState();
    var st = el('g-state');
    st.textContent = '';
    setMsg(el('action-msg'), '');
    el('btn-in').disabled = false;
    el('btn-out').disabled = false;
    show('screen-action');

    var mc0 = el('my-card');
    if (mc0) { mc0.hidden = false; mc0.innerHTML = '<p class="my-hint">بنحسب أرقامك…</p>'; }
    api('/rest/v1/att_settings?select=value&key=eq.absence_deduction_days').then(function (rows) {
      var v = rows && rows[0] ? parseFloat(rows[0].value) : NaN;
      if (!isNaN(v) && v > 0) absenceDeductDays = v;
    }).catch(function () {});

    rpc('att_my_numbers', { p_token: guardToken }).then(function (s) {
      if (!guard || guard.id !== g.id) return;
      renderMy(s || {});
    }).catch(function () { if (mc0) mc0.hidden = true; });

    rpc('att_last_t', { p_token: guardToken }).then(function (res) {
      if (!guard || guard.id !== g.id) return;
      if (!res || !res.kind) {
        st.innerHTML = 'مفيش تسجيل ليك لسه. اضغط <b>حضور</b> لما توصل.';
        return;
      }
      var when = fmtTime(res.at);
      var days = Math.floor((Date.now() - new Date(res.at).getTime()) / 86400000);
      if (days >= 1) when = fmtDayShort(res.at) + ' ' + when;
      if (res.kind === 'in') {
        st.innerHTML = '<span class="dot"></span>مسجل <b>حضور</b> من ' + esc(when);
      } else {
        st.innerHTML = 'آخر تسجيل: <b>انصراف</b> ' + esc(when);
      }
    }).catch(function () { /* status is a nicety, never a blocker */ });
  }

  /* ------------------------------------------------------------- camera */

  function openCam(which) {
    kind = which;
    photoBlob = null;
    if (photoObjUrl) { URL.revokeObjectURL(photoObjUrl); photoObjUrl = null; }
    el('cam-title').textContent = which === 'in' ? 'صوّر نفسك وانت داخل' : 'صوّر نفسك وانت ماشي';
    el('cam-sub').innerHTML = 'بص في الكاميرا واضغط <b>صوّر</b>. الصورة بتتسجل مع الوقت والمكان.';
    el('cam-still').hidden = true;
    el('cam-still').removeAttribute('src');
    el('cam-video').hidden = false;
    el('cam-shoot').hidden = false;
    el('cam-shoot').disabled = false;
    el('cam-submit').hidden = true;
    el('cam-retake').hidden = true;
    el('cam-pick').hidden = true;
    el('cam-file').value = '';
    setMsg(el('cam-msg'), '');
    show('screen-cam');
    startCamera();
  }

  function startCamera() {
    stopCamera();
    var overlay = el('cam-overlay');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camFallback('المتصفح ده مش بيسمح بالكاميرا من هنا.');
      return;
    }
    overlay.hidden = false;
    el('cam-overlay-text').textContent = 'بنفتح الكاميرا…';
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } },
      audio: false
    }).then(function (stream) {
      camStream = stream;
      var v = el('cam-video');
      v.srcObject = stream;
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
      overlay.hidden = true;
      el('cam-shoot').hidden = false;
    }).catch(function () {
      camFallback('الكاميرا مش متاحة على الجهاز ده.');
    });
  }

  function camFallback(reason) {
    el('cam-overlay').hidden = true;
    el('cam-video').hidden = true;
    el('cam-shoot').hidden = true;
    el('cam-pick').hidden = false;
    setMsg(el('cam-msg'), reason + ' اضغط الزرار اللي تحت وصوّر من كاميرا التليفون.', 'msg--err');
  }

  function stopCamera() {
    if (camStream) {
      try { camStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      camStream = null;
    }
    var v = el('cam-video');
    if (v) v.srcObject = null;
  }

  function useStill(blob) {
    photoBlob = blob;
    if (photoObjUrl) URL.revokeObjectURL(photoObjUrl);
    photoObjUrl = URL.createObjectURL(blob);
    stopCamera();
    el('cam-video').hidden = true;
    var still = el('cam-still');
    still.src = photoObjUrl;
    still.hidden = false;
    el('cam-shoot').hidden = true;
    el('cam-pick').hidden = true;
    el('cam-submit').hidden = false;
    el('cam-retake').hidden = false;
    setMsg(el('cam-msg'), '');
    el('cam-sub').innerHTML = 'الصورة دي هي اللي هتتسجل. لو مش واضحة، اضغط <b>صوّر تاني</b>.';
  }

  function canvasToBlob(canvas, cb) {
    if (canvas.toBlob) {
      canvas.toBlob(cb, 'image/jpeg', 0.72);
      return;
    }
    var d = canvas.toDataURL('image/jpeg', 0.72);
    var bin = atob(d.split(',')[1]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    cb(new Blob([arr], { type: 'image/jpeg' }));
  }

  function shoot() {
    var v = el('cam-video');
    if (!v || !v.videoWidth) {
      setMsg(el('cam-msg'), 'الكاميرا لسه بتفتح. استنى لحظة وجرّب تاني.', 'msg--err');
      return;
    }
    var vw = v.videoWidth, vh = v.videoHeight;
    var scale = Math.min(1, 900 / Math.max(vw, vh));
    var c = document.createElement('canvas');
    c.width = Math.round(vw * scale);
    c.height = Math.round(vh * scale);
    var ctx = c.getContext('2d');
    ctx.drawImage(v, 0, 0, c.width, c.height);
    canvasToBlob(c, function (blob) {
      if (!blob) { setMsg(el('cam-msg'), 'حصلت مشكلة في تصوير الصورة. جرّب تاني.', 'msg--err'); return; }
      useStill(blob);
    });
  }

  function fromFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type || '')) {
      setMsg(el('cam-msg'), 'الملف ده مش صورة. اختار صورة من الكاميرا.', 'msg--err');
      return;
    }
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      var scale = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
      var c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      canvasToBlob(c, function (blob) {
        if (blob) useStill(blob);
        else setMsg(el('cam-msg'), 'مش قادرين نقرا الصورة دي. جرّب صورة تانية.', 'msg--err');
      });
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      setMsg(el('cam-msg'), 'مش قادرين نقرا الصورة دي. جرّب صورة تانية.', 'msg--err');
    };
    img.src = url;
  }

  /* ------------------------------------------------------------ location */

  function getPosition() {
    return new Promise(function (resolve, reject) {
      if (!navigator.geolocation) return reject(new Error('no_geo'));
      navigator.geolocation.getCurrentPosition(function (p) {
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy });
      }, function (e) { reject(e); }, {
        enableHighAccuracy: true,
        timeout: 14000,
        maximumAge: 30000
      });
    });
  }

  function reverseGeocode(pos) {
    if (!pos) return Promise.resolve(null);
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 3500);
    var url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=ar' +
      '&lat=' + encodeURIComponent(pos.lat) + '&lon=' + encodeURIComponent(pos.lng);
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        clearTimeout(timer);
        if (!d) return null;
        var a = d.address || {};
        var bits = [];
        var road = a.road || a.pedestrian || a.footway || a.neighbourhood || a.suburb;
        if (road) bits.push(road);
        var area = a.suburb && a.suburb !== road ? a.suburb : (a.city_district || a.city || a.town || a.village);
        if (area && bits.indexOf(area) === -1) bits.push(area);
        var txt = bits.join('، ');
        if (!txt && d.display_name) txt = String(d.display_name).split(',').slice(0, 2).join('، ');
        return txt ? txt.slice(0, 180) : null;
      })
      .catch(function () { clearTimeout(timer); return null; });
  }

  /* -------------------------------------------------------------- submit */

  function uploadPhoto(blob) {
    var path = 'g/' + guard.id + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
    return fetch(SB_URL + '/storage/v1/object/att-photos/' + path, {
      method: 'POST',
      headers: {
        apikey: SB_KEY,
        Authorization: 'Bearer ' + SB_KEY,
        'Content-Type': 'image/jpeg',
        'cache-control': 'max-age=3600',
        'x-upsert': 'false'
      },
      body: blob
    }).then(function (r) {
      if (r.ok) return path;
      return r.text().then(function (t) { throw new Error('UPLOAD ' + r.status + ' ' + t); });
    });
  }

  /* --------------------------------------------------- مكان الموقع (نطاق) */
  var siteLat = null, siteLng = null, siteRadius = 100;
  var siteMap = null, siteMarker = null, siteCircle = null;

  function distanceM(lat1, lng1, lat2, lng2) {
    var R = 6371000, toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function loadSite() {
    return api('/rest/v1/att_settings?select=key,value&key=in.(site_lat,site_lng,site_radius)')
      .then(function (rows) {
        var m = {};
        (rows || []).forEach(function (r) { m[r.key] = r.value; });
        siteLat = (m.site_lat != null && m.site_lat !== '') ? parseFloat(m.site_lat) : null;
        siteLng = (m.site_lng != null && m.site_lng !== '') ? parseFloat(m.site_lng) : null;
        siteRadius = m.site_radius ? parseInt(m.site_radius, 10) : 100;
        if (!(siteRadius > 0)) siteRadius = 100;
        paintSite();
      }).catch(function () {});
  }

  function paintSite() {
    var coords = el('site-coords');
    if (coords) {
      coords.textContent = (siteLat != null && siteLng != null)
        ? ('المكان: ' + siteLat.toFixed(5) + ' , ' + siteLng.toFixed(5) + ' · النطاق ' + siteRadius + ' متر')
        : 'لسه محددتش مكان الموقع. لحد ما تحدده، التسجيل شغال من أي مكان.';
    }
    var ri = el('site-radius');
    if (ri && document.activeElement !== ri) ri.value = String(siteRadius);
    if (!siteMap) return;
    if (siteLat == null || siteLng == null) {
      if (siteMarker) { siteMap.removeLayer(siteMarker); siteMarker = null; }
      if (siteCircle) { siteMap.removeLayer(siteCircle); siteCircle = null; }
      return;
    }
    var ll = [siteLat, siteLng];
    if (!siteMarker) {
      siteMarker = L.marker(ll, { draggable: true }).addTo(siteMap);
      siteMarker.on('dragend', function () {
        var p = siteMarker.getLatLng();
        siteLat = p.lat; siteLng = p.lng; paintSite();
      });
    } else {
      siteMarker.setLatLng(ll);
    }
    if (!siteCircle) {
      siteCircle = L.circle(ll, { radius: siteRadius, color: '#c9a86a', weight: 2, fillColor: '#c9a86a', fillOpacity: 0.14 }).addTo(siteMap);
    } else {
      siteCircle.setLatLng(ll);
      siteCircle.setRadius(siteRadius);
    }
  }

  function initSiteMap() {
    if (siteMap || typeof L === 'undefined' || !el('site-map')) return;
    var center = (siteLat != null && siteLng != null) ? [siteLat, siteLng] : [30.0444, 31.2357];
    siteMap = L.map('site-map', { scrollWheelZoom: false }).setView(center, (siteLat != null) ? 17 : 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap'
    }).addTo(siteMap);
    siteMap.on('click', function (e) {
      siteLat = e.latlng.lat;
      siteLng = e.latlng.lng;
      paintSite();
      setMsg(el('site-msg'), 'دوس «حفظ المكان» عشان يتحفظ.', '');
    });
    paintSite();
  }

  function takeMySpot() {
    setMsg(el('site-msg'), 'بنجيب مكانك…');
    getPosition().then(function (p) {
      siteLat = p.lat; siteLng = p.lng;
      if (siteMap) siteMap.setView([p.lat, p.lng], 18);
      paintSite();
      setMsg(el('site-msg'), 'ده مكانك دلوقتي. لو مش مظبوط، حرّك الدبوس على الخريطة وبعدين احفظ.', 'msg--ok');
    }).catch(function () {
      setMsg(el('site-msg'), 'مش قادرين نجيب مكانك. اسمح للموقع في المتصفح وجرّب تاني، أو حدد المكان من الخريطة.', 'msg--err');
    });
  }

  function saveSite() {
    var r = parseInt((el('site-radius') || {}).value, 10);
    if (isNaN(r) || r < 20 || r > 2000) { setMsg(el('site-msg'), 'النطاق لازم يكون من 20 لـ 2000 متر.', 'msg--err'); return; }
    if (siteLat == null || siteLng == null) { setMsg(el('site-msg'), 'حدد مكان الموقع الأول من الخريطة أو من زرار «خد مكاني».', 'msg--err'); return; }
    siteRadius = r;
    setMsg(el('site-msg'), 'بنحفظ…');
    validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([
          { key: 'site_lat', value: String(siteLat) },
          { key: 'site_lng', value: String(siteLng) },
          { key: 'site_radius', value: String(siteRadius) }
        ])
      });
    }).then(function () {
      paintSite();
      setMsg(el('site-msg'), 'تم الحفظ. التسجيل بقى من جوه ' + siteRadius + ' متر بس.', 'msg--ok');
    }).catch(function () {
      setMsg(el('site-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err');
    });
  }

  function clearSite() {
    siteLat = null; siteLng = null;
    setMsg(el('site-msg'), 'بنحفظ…');
    validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([
          { key: 'site_lat', value: '' },
          { key: 'site_lng', value: '' }
        ])
      });
    }).then(function () {
      paintSite();
      setMsg(el('site-msg'), 'اتشال المكان. التسجيل رجع شغال من أي مكان.', 'msg--ok');
    }).catch(function () {
      setMsg(el('site-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err');
    });
  }

  function friendlyError(e) {
    var m = String((e && e.message) || '');
    if (m.indexOf('OUT_OF_RANGE:') === 0) {
      return 'انت برا نطاق الموقع — بينك وبين الكومباوند ' + m.split(':')[1] + ' متر، والمسموح ' + siteRadius + ' متر. قرّب من الموقع وجرّب تاني.';
    }
    if (m === 'no_geo') return 'مش قادرين نعرف مكانك. لازم تسمح للموقع في التليفون عشان تقدر تسجل.';
    if (m.indexOf('dup') > -1) return 'انت مسجل نفس الحاجة من شوية. استنى دقيقة وجرّب تاني.';
    if (m.indexOf('too_many') > -1) return 'محاولات كتير في وقت قصير. استنى شوية وجرّب تاني.';
    if (m.indexOf('bad_guard') > -1) return 'الاسم ده مش متاح دلوقتي. ارجع للقائمة واختار اسمك تاني.';
    if (m.indexOf('bad_photo') > -1) return 'الصورة مش وصلت. جرّب تصور تاني.';
    if (m.indexOf('UPLOAD') > -1) return 'الصورة مش اترفعت. اتأكد من النت وجرّب تاني.';
    return 'حصلت مشكلة والتسجيل متمش. اتأكد من النت وجرّب تاني.';
  }

  function submit() {
    if (busy || !photoBlob || !guard || !kind) return;
    busy = true;
    el('cam-submit').disabled = true;
    el('cam-retake').disabled = true;
    el('cam-overlay').hidden = false;
    el('cam-overlay-text').textContent = (kind === 'in') ? 'بناخد مكانك…' : 'بنحفظ التسجيل…';

    var posP = getPosition().catch(function () { return null; });

    posP.then(function (pos) {
      if (siteLat != null && siteLng != null) {
        if (!pos) throw new Error('no_geo');
        var dd = distanceM(pos.lat, pos.lng, siteLat, siteLng);
        if (dd > siteRadius) throw new Error('OUT_OF_RANGE:' + Math.round(dd));
      }
      return uploadPhoto(photoBlob).then(function (path) { return { pos: pos, path: path }; });
    }).then(function (res) {
      var pos = res.pos, path = res.path;
      el('cam-overlay-text').textContent = 'بنحفظ التسجيل…';
      return reverseGeocode(pos).then(function (place) {
        return rpc('att_checkin_t', {
          p_token: guardToken,
          p_kind: kind,
          p_photo: path,
          p_lat: pos ? pos.lat : null,
          p_lng: pos ? pos.lng : null,
          p_acc: pos ? pos.acc : null,
          p_place: place
        }).then(function (row) {
          return { row: row, pos: pos, place: place };
        });
      });
    }).then(function (out) {
      busy = false;
      el('cam-submit').disabled = false;
      el('cam-retake').disabled = false;
      el('cam-overlay').hidden = true;
      finish(kind, out.row, out.pos, out.place);
    }).catch(function (e) {
      busy = false;
      el('cam-submit').disabled = false;
      el('cam-retake').disabled = false;
      el('cam-overlay').hidden = true;
      setMsg(el('cam-msg'), friendlyError(e), 'msg--err');
    });
  }

  var backTimer = null;
  var tickTimer = null;

  function finish(which, row, pos, place) {
    el('done-title').textContent = which === 'in' ? 'تم تسجيل حضورك' : 'تم تسجيل انصرافك';
    var sh = (row && row.shift) || (+guard.shift || 1);
    var atISO = row && row.at ? row.at : new Date().toISOString();
    var extra = '';
    if (which === 'in') {
      var lm = lateMin(sh, atISO);
      var em0 = earlyArrMin(sh, atISO);
      extra = lm ? ' · متأخر ' + lm + ' دقيقة'
            : (em0 ? ' · وصلت قبل المعاد بـ ' + em0 + ' دقيقة' : ' · في المعاد');
    } else {
      var em = earlyMin(sh, atISO);
      extra = em ? ' · مشيت قبل المعاد بـ ' + em + ' دقيقة' : '';
    }
    el('done-when').textContent = guard.name + ' · ' + fmtTime(atISO) + extra;
    el('done-place').textContent = place
      ? place
      : (pos ? 'المكان متسجل بالإحداثيات' : 'المكان مش متسجل (الموقع مقفول على الجهاز)');
    el('done-photo').src = photoObjUrl || '';
    show('screen-done');

    var left = Math.round(AUTO_BACK_MS / 1000);
    el('done-auto').textContent = 'هترجع للقائمة لوحدها بعد ' + left + ' ثانية';
    clearInterval(tickTimer);
    tickTimer = setInterval(function () {
      left -= 1;
      if (left <= 0) { clearInterval(tickTimer); return; }
      el('done-auto').textContent = 'هترجع للقائمة لوحدها بعد ' + left + ' ثانية';
    }, 1000);
    clearTimeout(backTimer);
    backTimer = setTimeout(backToList, AUTO_BACK_MS);
  }

  function backToList() {
    if (guardToken && guard) { show('screen-action'); return; }
    clearTimeout(backTimer);
    clearInterval(tickTimer);
    guard = null; kind = null; photoBlob = null;
    if (photoObjUrl) { URL.revokeObjectURL(photoObjUrl); photoObjUrl = null; }
    el('guard-grid').innerHTML = '';
    setMsg(el('list-msg'), '');
    show('screen-list');
    loadGuards().catch(function () {});
  }

  /* --------------------------------------------------- guard self-join */

  var jBlob = null;
  var jShift = 2;

  function openJoin() {
    jBlob = null;
    jShift = 2;
    el('j-name').value = '';
    el('j-phone').value = '';
    el('j-photo-img').hidden = true;
    el('j-photo-img').style.display = 'none';
    el('j-photo-img').removeAttribute('src');
    el('j-photo-hint').hidden = false;
    el('j-photo-hint').textContent = 'صورتك — صوّر نفسك أو اختار من صورك';
    setMsg(el('j-msg'), '');
    markShiftPick();
    show('screen-join');
  }

  function markShiftPick() {
    Array.prototype.forEach.call(document.querySelectorAll('#j-shift .shift-opt'), function (b) {
      b.classList.toggle('is-on', +b.getAttribute('data-shift') === jShift);
    });
  }

  function joinPhoto(file) {
    if (!file) return;
    compressImage(file, 800, function (blob) {
      if (!blob) { setMsg(el('j-msg'), 'مش قادرين نقرا الصورة دي. جرّب تاني.', 'msg--err'); return; }
      jBlob = blob;
      var img = el('j-photo-img');
      img.src = URL.createObjectURL(blob);
      img.hidden = false;
      img.style.display = 'block';
      el('j-photo-hint').hidden = true;
      setMsg(el('j-msg'), '');
    });
  }

  function joinSend() {
    var name = (el('j-name').value || '').trim();
    var phone = (el('j-phone').value || '').replace(/[^0-9]/g, '');
    setMsg(el('j-msg'), '');
    if (name.length < 2) { setMsg(el('j-msg'), 'اكتب اسمك.', 'msg--err'); return; }
    if (!/^01[0125][0-9]{8}$/.test(phone)) { setMsg(el('j-msg'), 'اكتب رقم موبايل مصري صح، زي 01012345678.', 'msg--err'); return; }
    if (!jBlob) { setMsg(el('j-msg'), 'لازم تصوّر نفسك الأول.', 'msg--err'); return; }

    var btn = el('j-send');
    btn.disabled = true;
    setMsg(el('j-msg'), 'بنبعت…');
    var path = 'join/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
    var avPath = 'a/' + Date.now() + '-' + Math.random().toString(36).slice(2, 10) + '.jpg';

    fetch(SB_URL + '/storage/v1/object/att-photos/' + path, {
      method: 'POST',
      headers: {
        apikey: SB_KEY,
        Authorization: 'Bearer ' + SB_KEY,
        'Content-Type': 'image/jpeg',
        'x-upsert': 'false'
      },
      body: jBlob
    }).then(function (r) {
      if (!r.ok) throw new Error('UPLOAD');
      return fetch(SB_URL + '/storage/v1/object/att-avatars/' + avPath, {
        method: 'POST',
        headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'image/jpeg' },
        body: jBlob
      }).then(function (r2) { return r2.ok ? avPath : null; }).catch(function () { return null; });
    }).then(function (av) {
      return rpc('att_join', {
        p_name: name,
        p_phone: phone,
        p_photo: path,
        p_shift: jShift,
        p_avatar: av || null
      });
    }).then(function (res) {
      var g = { id: res.id, name: res.name, shift: res.shift };
      guard = g;
      kind = 'in';
      var posP = getPosition().catch(function () { return null; });
      return Promise.all([posP]).then(function (rr) {
        var pos = rr[0];
        return reverseGeocode(pos).then(function (place) {
          return rpc('att_checkin', {
            p_guard: g.id, p_kind: 'in', p_photo: path,
            p_lat: pos ? pos.lat : null, p_lng: pos ? pos.lng : null,
            p_acc: pos ? pos.acc : null, p_place: place
          }).then(function (row) {
            btn.disabled = false;
            finish('in', row, pos, place);
          });
        });
      });
    }).catch(function (e) {
      btn.disabled = false;
      var m = String((e && e.message) || '');
      if (m.indexOf('phone_exists') > -1) setMsg(el('j-msg'), 'الرقم ده متسجل قبل كده. لو ده انت، كلم المسؤول.', 'msg--err');
      else if (m.indexOf('bad_phone') > -1) setMsg(el('j-msg'), 'اكتب رقم موبايل مصري صح.', 'msg--err');
      else if (m.indexOf('too_many') > -1) setMsg(el('j-msg'), 'في طلبات كتير مستنية. استنى شوية وجرّب تاني.', 'msg--err');
      else if (m.indexOf('UPLOAD') > -1) setMsg(el('j-msg'), 'الصورة مش اترفعت. اتأكد من النت وجرّب تاني.', 'msg--err');
      else setMsg(el('j-msg'), 'حصلت مشكلة والطلب متمش. جرّب تاني.', 'msg--err');
    });
  }

  /* ------------------------------------------------------ pending guards */

  function loadPending() {
    var list = el('pending-list');
    var card = el('card-pending');
    if (!list || myRole !== 'manager') return Promise.resolve();
    return api('/rest/v1/att_guards?select=id,name,phone,shift,photo_path&pending=eq.true&order=created_at.asc',
      { token: token() })
      .then(function (rows) {
        rows = Array.isArray(rows) ? rows : [];
        if (card) card.hidden = !rows.length;
        if (!rows.length) { list.innerHTML = ''; return; }
        list.innerHTML = rows.map(function (g) {
          return '<li class="pend-row" data-pend="' + esc(g.id) + '">' +
            '<div class="row-thumb pend-thumb" data-pend-photo="' + esc(g.id) + '">…</div>' +
            '<div class="pend-info">' +
            '<div class="row-name">' + esc(g.name) + '</div>' +
            '<div class="row-meta" dir="ltr">' + esc(g.phone || '') + '</div>' +
            '<div class="row-meta">' + esc(SHIFTS[+g.shift || 1].label) + '</div>' +
            '</div>' +
            '<div class="row-acts">' +
            '<button class="row-btn row-btn--ok" data-approve="' + esc(g.id) + '">وافق</button>' +
            '<button class="row-btn row-btn--no" data-reject="' + esc(g.id) + '">ارفض</button>' +
            '</div></li>';
        }).join('');

        Array.prototype.forEach.call(list.querySelectorAll('[data-pend-photo]'), function (node) {
          var id = node.getAttribute('data-pend-photo');
          var g = rows.filter(function (x) { return x.id === id; })[0];
          if (!g || !g.photo_path) { node.textContent = '؟'; return; }
          signedUrl(g.photo_path).then(function (u) {
            if (u) node.innerHTML = '<img alt="" src="' + esc(u) + '">';
          });
        });

        Array.prototype.forEach.call(list.querySelectorAll('[data-approve]'), function (b) {
          b.addEventListener('click', function () {
            b.disabled = true;
            patchGuard(b.getAttribute('data-approve'), { active: true, pending: false }).then(function () {
              setMsg(el('pending-msg'), 'تمت الموافقة. الاسم بقى في قائمة الأمن.', 'msg--ok');
              return Promise.all([loadPending(), loadAllGuards()]);
            }).catch(function () {
              b.disabled = false;
              setMsg(el('pending-msg'), 'تعذّر. جرّب تاني.', 'msg--err');
            });
          });
        });

        Array.prototype.forEach.call(list.querySelectorAll('[data-reject]'), function (b) {
          b.addEventListener('click', function () {
            if (!window.confirm('هيتشال الطلب خالص. نكمل؟')) return;
            b.disabled = true;
            validSession().then(function (s) {
              if (!s) throw new Error('SIGNED_OUT');
              return api('/rest/v1/att_guards?id=eq.' + encodeURIComponent(b.getAttribute('data-reject')), {
                method: 'DELETE',
                token: s.access_token
              });
            }).then(function () {
              setMsg(el('pending-msg'), 'الطلب اتشال.', 'msg--ok');
              return loadPending();
            }).catch(function () {
              b.disabled = false;
              setMsg(el('pending-msg'), 'تعذّر. جرّب تاني.', 'msg--err');
            });
          });
        });
      })
      .catch(function () { if (card) card.hidden = true; });
  }

  /* --------------------------------------------------------------- auth */

  var session = null;

  function readSession() {
    try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { session = null; }
    return session;
  }

  function storeSession(s) {
    session = s;
    try {
      if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

  function storeSessionFromAuth(d) {
    storeSession({
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: Date.now() + ((d.expires_in || 3600) * 1000),
      email: (d.user && d.user.email) || (session && session.email) || DEFAULT_EMAIL
    });
  }

  function refreshSession() {
    if (!session || !session.refresh_token) return Promise.reject(new Error('NO_REFRESH'));
    return fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: session.refresh_token })
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) { storeSessionFromAuth(d); return session; });
  }

  function validSession() {
    if (!session || !session.access_token) return Promise.resolve(null);
    if (session.expires_at && session.expires_at - 60000 > Date.now()) return Promise.resolve(session);
    return refreshSession().catch(function () { storeSession(null); return null; });
  }

  function token() { return session ? session.access_token : null; }

  function signIn(email, pin) {
    return fetch(SB_URL + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: pin })
    }).then(function (r) {
      if (r.status === 429) throw new Error('THROTTLED');
      if (r.status === 400 || r.status === 401) throw new Error('WRONG');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) {
      storeSessionFromAuth(d);
      try { localStorage.setItem(EMAIL_KEY, email); } catch (e) {}
      return session;
    });
  }

  /* -------------------------------------------------------------- admin */

  var signedCache = {};
  var myRole = null;
  var gfileId = null;
  var dayDate = null;

  function signedUrl(path) {
    if (!path) return Promise.resolve(null);
    if (signedCache[path]) return Promise.resolve(signedCache[path]);
    return api('/storage/v1/object/sign/att-photos/' + path, {
      method: 'POST',
      token: token(),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 3600 })
    }).then(function (d) {
      if (!d || !d.signedURL) return null;
      var url = SB_URL + '/storage/v1' + d.signedURL;
      signedCache[path] = url;
      return url;
    }).catch(function () { return null; });
  }

  function recordQuery(fromISO, toISO) {
    return api('/rest/v1/att_records?select=id,guard_id,kind,at,photo_path,place,lat,lng,accuracy,shift,guard:att_guards(name,shift)' +
      '&at=gte.' + encodeURIComponent(fromISO) + '&at=lt.' + encodeURIComponent(toISO) +
      '&order=at.desc&limit=800', { token: token() });
  }

  function groupByGuard(rows) {
    var byId = {};
    rows.forEach(function (r) {
      var id = r.guard_id;
      if (!byId[id]) {
        byId[id] = { guard_id: id, name: (r.guard && r.guard.name) || '—', rows: [] };
      }
      byId[id].rows.push(r);
    });
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }

  function statHtml(items) {
    return items.map(function (s) {
      return '<div class="stat"><div class="stat-num">' + esc(s.num) + '</div>' +
        '<div class="stat-label">' + esc(s.label) + '</div></div>';
    }).join('');
  }

  function thumbHtml(rec) {
    return '<div class="row-thumb" data-rec="' + esc(rec.id) + '" role="button" tabindex="0" aria-label="صورة التسجيل">…</div>';
  }

  function paintThumbs(container, rows) {
    var nodes = container.querySelectorAll('[data-rec]');
    Array.prototype.forEach.call(nodes, function (node) {
      var id = node.getAttribute('data-rec');
      var rec = rows.filter(function (r) { return r.id === id; })[0];
      if (!rec) return;
      signedUrl(rec.photo_path).then(function (url) {
        if (!url) { node.textContent = 'مفيش'; return; }
        node.innerHTML = '<img alt="صورة ' + esc(rec.guard && rec.guard.name ? rec.guard.name : '') + '" src="' + esc(url) + '" loading="lazy">';
      });
      node.addEventListener('click', function () { openRecord(rec); });
      node.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openRecord(rec); }
      });
    });
  }

  function openRecord(rec) {
    var name = (rec.guard && rec.guard.name) || '';
    el('modal-title').textContent = name + ' · ' + (rec.kind === 'in' ? 'حضور' : 'انصراف');
    el('modal-when').textContent = fmtTime(rec.at) + ' · ' + fmtDayLong(new Date(rec.at));
    var photo = el('modal-photo');
    photo.removeAttribute('src');
    photo.alt = 'صورة ' + name;
    signedUrl(rec.photo_path).then(function (url) {
      if (url) photo.src = url;
      else el('modal-photo-wrap').textContent = 'الصورة مش متاحة دلوقتي';
    });
    var placeTxt = rec.place || '';
    if (rec.lat != null && rec.lng != null) {
      placeTxt = (placeTxt ? placeTxt + ' · ' : '') +
        (+rec.lat).toFixed(5) + ', ' + (+rec.lng).toFixed(5) +
        (rec.accuracy ? ' (±' + Math.round(rec.accuracy) + ' م)' : '');
      var a = el('modal-map');
      a.href = 'https://www.google.com/maps?q=' + rec.lat + ',' + rec.lng;
      a.hidden = false;
    } else {
      placeTxt = 'المكان مش متسجل — الجهاز كان قافل الموقع.';
      el('modal-map').hidden = true;
    }
    el('modal-place').textContent = placeTxt;
    el('modal').hidden = false;
  }

  function closeRecord() {
    el('modal').hidden = true;
    el('modal-photo').removeAttribute('src');
  }

  var reqLateMap = {}, reqLeaveMap = {};
  var lateAlertOn = true;

  function paintLateToggle() {
    var b = el('late-toggle');
    if (b) b.textContent = lateAlertOn ? 'إيقاف التنبيه' : 'تشغيل التنبيه';
  }

  function loadLateAlertSetting() {
    return api('/rest/v1/att_settings?key=eq.late_alert_on&select=value')
      .then(function (rows) {
        var v = rows && rows.length ? rows[0].value : null;
        lateAlertOn = (v == null) ? true : (v === '1');
        paintLateToggle();
      }).catch(function () {});
  }

  function saveLateAlert(on) {
    return validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'late_alert_on', value: on ? '1' : '0' }])
      });
    }).then(function () {
      lateAlertOn = on;
      paintLateToggle();
      setMsg(el('late-toggle-msg'), on ? 'التنبيه شغّال.' : 'التنبيه متوقف.', 'msg--ok');
      loadLateAlert();
    }).catch(function () {
      setMsg(el('late-toggle-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err');
    });
  }

  function loadLateAlert() {
    var card = el('card-late'), badge = el('late-badge');
    if (!card) return Promise.resolve();
    if (!lateAlertOn) { card.hidden = true; if (badge) badge.hidden = true; return Promise.resolve(); }
    var p = tzParts(new Date());
    var today = dayBounds(+p.year, +p.month, +p.day);
    var from = new Date(today.start.getTime() - 28 * 86400000);
    return Promise.all([
      recordQuery(today.start.toISOString(), new Date().toISOString()),
      recordQuery(from.toISOString(), new Date().toISOString()),
      loadDayReqs(todayStr())
    ]).then(function (res) {
      var todayRows = Array.isArray(res[0]) ? res[0] : [];
      var monthRows = Array.isArray(res[1]) ? res[1] : [];
      var days = {};
      monthRows.forEach(function (r) {
        if (r.kind !== 'in') return;
        var k = r.guard_id + '|' + String(r.at).slice(0, 10);
        if (!days[k] && lateMin(+r.shift || 1, r.at) > 0) days[k] = 1;
      });
      var perGuard = {};
      Object.keys(days).forEach(function (k) {
        var gid = k.split('|')[0];
        perGuard[gid] = (perGuard[gid] || 0) + 1;
      });
      var items = [];
      todayRows.forEach(function (r) {
        if (r.kind !== 'in') return;
        var s = +r.shift || 1;
        var lm = lateMin(s, r.at);
        if (lm <= 0) return;
        items.push({ gid: r.guard_id, shift: s, at: r.at, lm: lm, excused: reqLateMap[r.guard_id] != null });
      });
      items.sort(function (a, b) { return b.lm - a.lm; });
      var bad = items.filter(function (x) { return !x.excused; });
      if (badge) { badge.hidden = !bad.length; badge.textContent = String(bad.length); }
      card.hidden = false;
      el('late-list').innerHTML = items.length ? items.map(function (x) {
        var g = guardsAll.filter(function (y) { return y.id === x.gid; })[0];
        return '<div class="req-card"><div class="row-name">' + esc(g ? g.name : 'حارس') + '</div>' +
          '<div class="row-meta">' + esc(SHIFTS[x.shift].short) + ' · حضور ' + esc(fmtTime(x.at)) + ' · متأخر ' + x.lm + ' دقيقة' +
          (x.excused ? ' <span class="tag tag--ok">بإذن</span>' : ' <span class="tag tag--late">من غير إذن</span>') + '</div>' +
          '<div class="row-meta">مرات التأخير في آخر 4 أسابيع: ' + (perGuard[x.gid] || 1) + '</div></div>';
      }).join('') : '<p class="panel-hint">مفيش تأخير النهاردة.</p>';
    }).catch(function () { card.hidden = true; if (badge) badge.hidden = true; });
  }

  function todayStr() { return dateInputValue(new Date()); }

  function loadDayReqs(dateStr) {
    reqLateMap = {}; reqLeaveMap = {};
    return api('/rest/v1/att_requests?select=guard_id,kind,day,to_day,minutes&status=eq.approved&limit=500', { token: token() })
      .then(function (rows) {
        (Array.isArray(rows) ? rows : []).forEach(function (r) {
          if (r.kind === 'late' && r.day === dateStr) reqLateMap[r.guard_id] = r.minutes || 0;
          if (r.kind === 'leave' && r.day <= dateStr && (r.to_day || r.day) >= dateStr) reqLeaveMap[r.guard_id] = true;
        });
      }).catch(function () {});
  }

  function loadNow() {
    var list = el('present-list');
    var sNo = shiftNo();
    list.innerHTML = '<p class="msg">جارٍ التحميل…</p>';
    setMsg(el('now-msg'), '');
    var ensure = guardsAll.length ? Promise.resolve() : loadAllGuards();

    return ensure.then(function () {
      el('now-shift').innerHTML =
        '<div class="sh-title">الشفت الحالي</div>' +
        '<div class="sh-name">' + esc(SHIFTS[sNo].label) + '</div>' +
        '<div class="sh-title">من ' + esc(fmtTime(shiftStartAt(sNo).toISOString())) + ' لـ ' +
        esc(fmtTime(shiftEndAt(sNo).toISOString())) + '</div>';

      if (!guardsAll.length) {
        el('now-stats').innerHTML = '';
        list.innerHTML = '<p class="msg">مفيش أسماء متسجلة لسه. وافق على طلبات التسجيل من قسم «الأسماء» فوق، أو ضيف الأسماء من هناك.</p>';
        return null;
      }

      var from = new Date(Date.now() - 30 * 3600 * 1000);
      return Promise.all([
        recordQuery(from.toISOString(), new Date(Date.now() + 5 * 60 * 1000).toISOString()),
        loadDayReqs(todayStr())
      ])
        .then(function (res) { renderNowByShift(Array.isArray(res[0]) ? res[0] : [], sNo); loadLateAlert(); })
        .catch(function () {
          list.innerHTML = '';
          setMsg(el('now-msg'), 'مش قادرين نجيب السجل دلوقتي. جرّب تحديث.', 'msg--err');
        });
    }).catch(function () {
      list.innerHTML = '';
      setMsg(el('now-msg'), 'مش قادرين نجيب الأسماء دلوقتي. جرّب تحديث.', 'msg--err');
    });
  }

  var SHIFT_SECTIONS = {
    1: { title: 'الشفت الصباحي', hours: '8 الصبح – 4 العصر' },
    2: { title: 'الشفت المسائي', hours: '4 العصر – 12 بالليل' },
    3: { title: 'الشفت الليلي', hours: '12 بالليل – 8 الصبح' }
  };

  function shiftState(g, rows, s) {
    var start = shiftStartAt(s).getTime();
    var end = shiftEndAt(s).getTime();
    var inRec = null, outRec = null;
    rows.forEach(function (r) {
      if (r.guard_id !== g.id) return;
      var t = new Date(r.at).getTime();
      if (t < start || t > end) return;
      if (r.kind === 'in' && (!inRec || t > new Date(inRec.at).getTime())) inRec = r;
      if (r.kind === 'out' && (!outRec || t > new Date(outRec.at).getTime())) outRec = r;
    });
    if (inRec && outRec && new Date(outRec.at) < new Date(inRec.at)) outRec = null;
    return { inRec: inRec, outRec: outRec };
  }

  function shiftHead(s, curShift, summary) {
    var sec = SHIFT_SECTIONS[s];
    return '<div class="shift-sec__head">' +
      '<span class="shift-sec__name">' + esc(sec.title) + '</span>' +
      '<span class="shift-sec__hours">' + esc(sec.hours) + '</span>' +
      (s === curShift ? '<span class="shift-sec__tag">الشفت الحالي</span>' : '') +
      '</div>' +
      '<div class="shift-sec__sum">' + esc(summary) + '</div>';
  }

  function renderNowByShift(rows, curShift) {
    var list = el('present-list');
    var html = '';
    var stats = null;

    [1, 2, 3].forEach(function (s) {
      var gs = guardsAll.filter(function (g) { return g.active && (+g.shift === s); });
      var arrived = 0, lateCount = 0, lateTotal = 0, leaveCount = 0;

      var cards = gs.map(function (g) {
        var st = shiftState(g, rows, s);
        var tag, meta = '';
        if (st.outRec) {
          tag = '<span class="tag tag--out">خرج</span>';
          meta = (st.inRec ? 'حضور ' + fmtTime(st.inRec.at) + ' · ' : '') + 'انصراف ' + fmtTime(st.outRec.at);
        } else if (st.inRec) {
          var lm = lateMin(s, st.inRec.at);
          var excused = lm > 0 && reqLateMap[g.guard_id || g.id] != null;
          arrived++;
          if (lm > 0 && !excused) { lateCount++; lateTotal += lm; }
          tag = lm > 0
            ? (excused
                ? '<span class="tag tag--ok">متأخر ' + lm + ' دقيقة · بإذن</span>'
                : '<span class="tag tag--late">متأخر ' + lm + ' دقيقة</span>')
            : '<span class="tag tag--in">موجود</span>';
          meta = 'حضور ' + fmtTime(st.inRec.at);
        } else if (reqLeaveMap[g.guard_id || g.id]) {
          leaveCount++;
          tag = '<span class="tag tag--ok">إجازة رسمية</span>';
          meta = 'معاه إجازة معتمدة';
        } else {
          tag = '<span class="tag tag--warn">لسه مجابش</span>';
        }
        var thumbRec = st.inRec || st.outRec;
        var place = thumbRec ? (thumbRec.place || (thumbRec.lat != null ? 'مكان متسجل بالإحداثيات' : 'المكان مش متسجل')) : '';
        return '<div class="row-card">' +
          (thumbRec ? thumbHtml(thumbRec) : '<div class="row-thumb row-thumb--none" aria-hidden="true">؟</div>') +
          '<div><div class="row-name">' + esc(g.name) + '</div>' +
          '<div class="row-meta">' + tag + esc(meta) + '</div>' +
          (place ? '<div class="row-meta">' + esc(place) + '</div>' : '') +
          '</div>' +
          '<div class="row-acts">' +
          (thumbRec ? '<button class="row-btn" data-open="' + esc(thumbRec.id) + '">الصورة</button>' : '') +
          '</div></div>';
      }).join('');

      if (s === curShift) stats = { total: gs.length, arrived: arrived, late: lateCount, leave: leaveCount };

      var summary = gs.length
        ? ('وصل ' + arrived + ' من ' + gs.length +
           (lateCount ? ' · متأخر ' + lateCount + ' بإجمالي ' + lateTotal + ' دقيقة' : ''))
        : 'مفيش أسماء مسجّلة على الشفت ده';

      html += '<div class="shift-sec">' + shiftHead(s, curShift, summary) + cards + '</div>';
    });

    el('now-stats').innerHTML = stats ? statHtml([
      { num: stats.total, label: 'مطلوبين في الشفت' },
      { num: stats.arrived, label: 'وصلوا' },
      { num: stats.late, label: 'وصلوا متأخر' },
      { num: Math.max(0, stats.total - stats.arrived - (stats.leave || 0)), label: 'لسه مجابوش' }
    ]) : '';

    list.innerHTML = html;
    Array.prototype.forEach.call(list.querySelectorAll('[data-open]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-open');
        var rec = rows.filter(function (r) { return r.id === id; })[0];
        if (rec) openRecord(rec);
      });
    });
    paintThumbs(list, rows);
    setMsg(el('now-msg'), '');
  }

  function isToday(iso) {
    var p = tzParts(new Date(iso));
    var n = cairoNow();
    return (+p.year === n.y && +p.month === n.m && +p.day === n.d);
  }

  function loadDay(dateStr) {
    var parts = String(dateStr).split('-');
    var y = +parts[0], m = +parts[1], d = +parts[2];
    var b = dayBounds(y, m, d);
    var list = el('day-list');
    list.innerHTML = '<p class="msg">جارٍ التحميل…</p>';
    setMsg(el('day-msg'), '');
    return Promise.all([recordQuery(b.start.toISOString(), b.end.toISOString()), loadDayReqs(String(dateStr))])
      .then(function (res0) {
        var rows = Array.isArray(res0[0]) ? res0[0] : [];
        var totalArrived = 0, totalLeft = 0, html = '';

        [1, 2, 3].forEach(function (s) {
          var mine = rows.filter(function (r) { return (+r.shift || 1) === s; });
          var groups = groupByGuard(mine);
          var secArrived = 0, secLeft = 0, secLateTotal = 0;

          var cards = groups.map(function (g) {
            var ins = g.rows.filter(function (r) { return r.kind === 'in'; });
            var outs = g.rows.filter(function (r) { return r.kind === 'out'; });
            var firstIn = ins.length ? ins[ins.length - 1] : null;
            var lastOut = outs.length ? outs[0] : null;
            if (firstIn) secArrived++;
            if (lastOut) secLeft++;
            var stillIn = g.rows[0].kind === 'in';
            var tag = stillIn
              ? '<span class="tag tag--in">لسه موجود</span>'
              : (lastOut ? '<span class="tag tag--out">مشي</span>' : '');
            var bits = [];
            if (firstIn) {
              var lm = lateMin(s, firstIn.at);
              var ea = earlyArrMin(s, firstIn.at);
              var excused = lm > 0 && reqLateMap[g.guard_id || g.id] != null;
              if (lm > 0 && !excused) secLateTotal += lm;
              bits.push('حضور ' + fmtTime(firstIn.at) +
                (lm ? ' (متأخر ' + lm + 'د' + (excused ? ' · بإذن' : '') + ')' : (ea ? ' (قبل المعاد ' + ea + 'د)' : '')));
            }
            if (lastOut) {
              var em = earlyMin(s, lastOut.at);
              bits.push('انصراف ' + fmtTime(lastOut.at) + (em ? ' (مشي بدري ' + em + 'د)' : ''));
            }
            if (!firstIn && reqLeaveMap[g.guard_id || g.id]) bits.push('إجازة رسمية');
            else if (!firstIn) bits.push('مفيش حضور متسجل');
            var thumbRec = firstIn || g.rows[0];
            return '<div class="row-card">' + thumbHtml(thumbRec) +
              '<div><div class="row-name">' + esc(g.name) + '</div>' +
              '<div class="row-meta">' + tag + esc(bits.join(' · ')) + '</div>' +
              '<div class="row-meta">' + esc((thumbRec.place) || (thumbRec.lat != null ? 'مكان متسجل بالإحداثيات' : 'المكان مش متسجل')) + '</div></div>' +
              '<div class="row-acts">' +
              '<button class="row-btn" data-open="' + esc(thumbRec.id) + '">الصورة</button>' +
              (lastOut ? '<button class="row-btn" data-open="' + esc(lastOut.id) + '">الانصراف</button>' : '') +
              '</div></div>';
          }).join('');

          totalArrived += secArrived;
          totalLeft += secLeft;

          var summary = groups.length
            ? ('سجلوا حضور ' + secArrived + ' من ' + groups.length +
               (secLeft ? ' · سجلوا انصراف ' + secLeft : '') +
               (secLateTotal ? ' · إجمالي التأخير ' + secLateTotal + ' دقيقة' : ''))
            : 'مفيش تسجيل على الشفت ده';

          html += '<div class="shift-sec">' + shiftHead(s, null, summary) + cards + '</div>';
        });

        var onLeave = guardsAll.filter(function (g) { return g.active && reqLeaveMap[g.guard_id || g.id]; });
        if (onLeave.length) {
          html += '<div class="shift-sec"><div class="shift-sec__head"><span class="shift-sec__name">إجازات رسمية</span>' +
            '<span class="shift-sec__hours">' + onLeave.length + ' بإجازة معتمدة</span></div>' +
            onLeave.map(function (g) {
              return '<div class="req-card"><div class="row-name">' + esc(g.name) + '</div>' +
                '<div class="row-meta"><span class="tag tag--ok">إجازة رسمية</span></div></div>';
            }).join('') + '</div>';
        }

        el('day-stats').innerHTML = statHtml([
          { num: totalArrived, label: 'سجلوا حضور' },
          { num: totalLeft, label: 'سجلوا انصراف' },
          { num: Math.max(0, (guardsAll.length || 0) - totalArrived), label: 'مفيش لهم تسجيل' }
        ]);

        list.innerHTML = html;
        Array.prototype.forEach.call(list.querySelectorAll('[data-open]'), function (b) {
          b.addEventListener('click', function () {
            var id = b.getAttribute('data-open');
            var rec = rows.filter(function (r) { return r.id === id; })[0];
            if (rec) openRecord(rec);
          });
        });
        paintThumbs(list, rows);
        setMsg(el('day-msg'), '');
      })
      .catch(function () {
        list.innerHTML = '';
        setMsg(el('day-msg'), 'مش قادرين نجيب سجل اليوم ده. جرّب تاني.', 'msg--err');
      });
  }

  /* ---------------------------------------------------------- admin: names */

  var guardsAll = [];

  function loadAllGuards() {
    return api('/rest/v1/att_guards?select=id,name,active,sort,shift,phone,photo_path&pending=eq.false&order=sort.asc,name.asc', { token: token() })
      .then(function (rows) {
        guardsAll = Array.isArray(rows) ? rows : [];
        renderNames();
        return guardsAll;
      });
  }

  function deleteGuard(id) {
    var g = (guardsAll.filter(function (x) { return x.id === id; })[0]) || null;
    var nm = g ? g.name : '';
    if (!window.confirm('حذف نهائي: «' + nm + '» هيتشال من القائمة خلاص، وكل تسجيلاته (حضور وانصراف) هتتشال معاه. مفيش رجوع بعد كده. متأكد؟')) return Promise.resolve(false);
    return api('/rest/v1/att_records?guard_id=eq.' + encodeURIComponent(id), { method: 'DELETE', token: token() })
      .catch(function () { return null; })
      .then(function () {
        return api('/rest/v1/att_guards?id=eq.' + encodeURIComponent(id), { method: 'DELETE', token: token() });
      })
      .then(function () { return loadAllGuards(); })
      .then(function () {
        setMsg(el('names-msg'), 'اتحذف من القائمة نهائي.', 'msg--ok');
        return true;
      })
      .catch(function () {
        setMsg(el('names-msg'), 'تعذّر الحذف. جرّب تاني.', 'msg--err');
        return false;
      });
  }

  function renderNames() {
    var list = el('names-list');
    if (!guardsAll.length) {
      list.innerHTML = '<li class="msg">مفيش أسماء لسه. ضيف الأسماء من الفوق.</li>';
      return;
    }
    list.innerHTML = guardsAll.map(function (g) {
      return '<li class="name-row' + (g.active ? '' : ' is-off') + '">' +
        '<span class="nm">' + esc(g.name) + (g.active ? '' : '<small>مش ظاهر للأمن</small>') + '</span>' +
        '<span class="row-acts">' +
        '<button class="row-btn" data-file="' + esc(g.id) + '">الملف</button>' +
        '<select class="shift-select" data-shift="' + esc(g.id) + '" aria-label="شفت الاسم">' +
        [1, 2, 3].map(function (k) {
          return '<option value="' + k + '"' + (+g.shift === k ? ' selected' : '') + '>' +
            esc(SHIFTS[k].short) + '</option>';
        }).join('') + '</select>' +
        '<button class="row-btn" data-rename="' + esc(g.id) + '">غيّر الاسم</button>' +
        (g.active
          ? '<button class="row-btn" data-off="' + esc(g.id) + '">شيله</button>'
          : '<button class="row-btn" data-on="' + esc(g.id) + '">رجّعه</button>') +
        '<button class="row-btn row-btn--danger" data-del="' + esc(g.id) + '">حذف</button>' +
        '</span></li>';
    }).join('');

    Array.prototype.forEach.call(list.querySelectorAll('[data-file]'), function (b) {
      b.addEventListener('click', function () { openGuardFile(b.getAttribute('data-file')); });
    });

    Array.prototype.forEach.call(list.querySelectorAll('[data-shift]'), function (sel) {
      sel.addEventListener('change', function () {
        var id = sel.getAttribute('data-shift');
        patchGuard(id, { shift: +sel.value }).then(function () {
          setMsg(el('names-msg'), 'تم تغيير الشفت.', 'msg--ok');
          return loadAllGuards();
        }).catch(function () {
          setMsg(el('names-msg'), 'تعذّر تغيير الشفت. جرّب تاني.', 'msg--err');
          return loadAllGuards();
        });
      });
    });

    Array.prototype.forEach.call(list.querySelectorAll('[data-del]'), function (b) {
      b.addEventListener('click', function () {
        deleteGuard(b.getAttribute('data-del')).then(function (ok) {
          if (ok) { loadPending(); loadNow(); }
        });
      });
    });

    Array.prototype.forEach.call(list.querySelectorAll('[data-rename]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-rename');
        var g = guardsAll.filter(function (x) { return x.id === id; })[0];
        var name = window.prompt('الاسم الجديد:', g ? g.name : '');
        if (name == null) return;
        name = name.trim();
        if (name.length < 2) { setMsg(el('names-msg'), 'الاسم قصير جداً.', 'msg--err'); return; }
        patchGuard(id, { name: name }).then(function () {
          setMsg(el('names-msg'), 'تم تغيير الاسم.', 'msg--ok');
          return loadAllGuards();
        }).catch(function () { setMsg(el('names-msg'), 'تعذّر تغيير الاسم. جرّب تاني.', 'msg--err'); });
      });
    });
    Array.prototype.forEach.call(list.querySelectorAll('[data-off]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-off');
        if (!window.confirm('الاسم هيختفي من قائمة الأمن. السجلات القديمة بتفضل موجودة. نكمل؟')) return;
        patchGuard(id, { active: false }).then(function () {
          setMsg(el('names-msg'), 'الاسم اتشال من القائمة.', 'msg--ok');
          return loadAllGuards();
        }).catch(function () { setMsg(el('names-msg'), 'تعذّر شيل الاسم. جرّب تاني.', 'msg--err'); });
      });
    });
    Array.prototype.forEach.call(list.querySelectorAll('[data-on]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-on');
        patchGuard(id, { active: true }).then(function () {
          setMsg(el('names-msg'), 'الاسم رجع للقائمة.', 'msg--ok');
          return loadAllGuards();
        }).catch(function () { setMsg(el('names-msg'), 'تعذّر رجوع الاسم. جرّب تاني.', 'msg--err'); });
      });
    });
  }

  function patchGuard(id, patch) {
    return validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_guards?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(patch)
      });
    });
  }

  function addNames() {
    var raw = (el('add-names').value || '').split('\n');
    var rowsIn = raw.map(function (line) {
      var t = line.replace(/[\u200B-\u200F]/g, '').trim();
      if (!t) return null;
      var shift = 1;
      var m = t.match(/^(.*?)[\s]*[,،\-–]+[\s]*([123])\s*$/);
      if (m) { t = m[1].trim(); shift = +m[2]; }
      if (t.length < 2 || t.length > 60) return null;
      return { name: t, shift: shift };
    }).filter(Boolean);

    var seen = {};
    rowsIn = rowsIn.filter(function (r) {
      var k = norm(r.name);
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });
    if (!rowsIn.length) {
      setMsg(el('add-msg'), 'اكتب اسم واحد على الأقل (حرفين أو أكتر).', 'msg--err');
      return;
    }
    var existing = {};
    guardsAll.forEach(function (g) { existing[norm(g.name)] = 1; });
    var fresh = rowsIn.filter(function (r) { return !existing[norm(r.name)]; });
    if (!fresh.length) {
      setMsg(el('add-msg'), 'الأسماء دي كلها موجودة بالفعل.', 'msg--err');
      return;
    }
    var btn = el('add-btn');
    btn.disabled = true;
    validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_guards', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(fresh)
      });
    }).then(function () {
      btn.disabled = false;
      el('add-names').value = '';
      setMsg(el('add-msg'), 'تمت إضافة ' + fresh.length + ' اسم.', 'msg--ok');
      return loadAllGuards();
    }).catch(function () {
      btn.disabled = false;
      setMsg(el('add-msg'), 'تعذّر إضافة الأسماء. جرّب تاني.', 'msg--err');
    });
  }

  function changePin() {
    var a = (el('pin-new').value || '').trim();
    var b = (el('pin-new2').value || '').trim();
    if (!/^[0-9]{6}$/.test(a)) { setMsg(el('pin-msg'), 'الرقم لازم يكون 6 أرقام بالظبط.', 'msg--err'); return; }
    if (a !== b) { setMsg(el('pin-msg'), 'الرقمين مش زي بعض.', 'msg--err'); return; }
    el('pin-save').disabled = true;
    validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return fetch(SB_URL + '/auth/v1/user', {
        method: 'PUT',
        headers: { apikey: SB_KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: a, data: { has_pin: true } })
      }).then(function (r) { if (!r.ok) throw new Error('PIN'); });
    }).then(function () {
      el('pin-save').disabled = false;
      el('pin-new').value = '';
      el('pin-new2').value = '';
      setMsg(el('pin-msg'), 'تم تغيير الرقم. استخدمه المرة الجاية.', 'msg--ok');
    }).catch(function () {
      el('pin-save').disabled = false;
      setMsg(el('pin-msg'), 'تعذّر تغيير الرقم. جرّب رقماً تاني.', 'msg--err');
    });
  }


  /* --------------------------------------------------- طلبات الأذونات */
  var reqKind = 'late', reqWhy = '';

  function openReq() {
    if (!guard) return;
    reqKind = 'late'; reqWhy = '';
    el('req-who').textContent = guard.name + ' · شفتك: ' + SHIFTS[+guard.shift || 1].label;
    el('req-day').value = todayStr();
    el('req-from').value = todayStr();
    el('req-to').value = todayStr();
    el('req-note').value = '';
    setMsg(el('req-msg'), '');
    el('req-mine').innerHTML = '';
    paintReqKind();
    show('screen-req');
    loadMyReqs();
  }

  function paintReqKind() {
    Array.prototype.forEach.call(el('req-kind').querySelectorAll('[data-kind]'), function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-kind') === reqKind);
    });
    el('req-late').hidden = reqKind !== 'late';
    el('req-leave').hidden = reqKind !== 'leave';
  }

  function reqLabel(r) {
    if (r.kind === 'late') return 'إذن تأخير · ' + r.day + ' · ' + (r.minutes || 0) + ' دقيقة';
    return 'إجازة · من ' + r.day + (r.to_day && r.to_day !== r.day ? ' لـ ' + r.to_day : '');
  }

  function reqStatusHtml(st) {
    if (st === 'approved') return '<span class="tag tag--ok">معتمد</span>';
    if (st === 'rejected') return '<span class="tag tag--late">مرفوض</span>';
    return '<span class="tag tag--pend">تحت المراجعة</span>';
  }

  function loadMyReqs() {
    if (!guard) return;
    rpc('att_my_requests_t', { p_token: guardToken }).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      if (!rows.length) { el('req-mine').innerHTML = ''; return; }
      el('req-mine').innerHTML = '<p class="panel-hint">طلباتك اللي فاتت</p>' + rows.slice(0, 6).map(function (r) {
        return '<div class="req-card"><div class="row-name">' + esc(reqLabel(r)) + '</div>' +
          '<div class="row-meta">' + reqStatusHtml(r.status) + '</div></div>';
      }).join('');
    }).catch(function () {});
  }

  function sendReq() {
    if (!guard) return;
    var reason = reqWhy || (el('req-note').value || '').trim();
    if (!reason) { setMsg(el('req-msg'), 'اختار السبب الأول.', 'msg--err'); return; }
    var args = { p_token: guardToken, p_kind: reqKind, p_day: null, p_to_day: null, p_minutes: null, p_reason: reason };
    if (reqKind === 'late') {
      args.p_day = el('req-day').value || todayStr();
      args.p_minutes = parseInt(el('req-min').value, 10) || 30;
    } else {
      args.p_day = el('req-from').value || todayStr();
      args.p_to_day = el('req-to').value || args.p_day;
    }
    el('req-send').disabled = true;
    setMsg(el('req-msg'), 'بنبعت…');
    rpc('att_request_add_t', args).then(function () {
      el('req-send').disabled = false;
      setMsg(el('req-msg'), 'تم إرسال الطلب. المشرف العام هيراجعه.', 'msg--ok');
      loadMyReqs();
    }).catch(function () {
      el('req-send').disabled = false;
      setMsg(el('req-msg'), 'مش قادرين نبعت الطلب. جرّب تاني.', 'msg--err');
    });
  }

  /* ------------------------------------------- الطلبات عند المسؤولين */
  var allReqs = [];

  function fillDedGuards() {
    var sel = el('ded-guard');
    if (!sel) return;
    var cur = sel.value;
    sel.innerHTML = '<option value="">اختار الحارس</option>' + guardsAll.filter(function (g) { return g.active; }).map(function (g) {
      return '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>';
    }).join('');
    if (cur) sel.value = cur;
  }

  function guardNameOf(id) {
    var g = guardsAll.filter(function (x) { return x.id === id; })[0];
    return g ? g.name : 'حارس';
  }

  function loadRequests() {
    var list = el('req-list');
    list.innerHTML = '<p class="msg">جارٍ التحميل…</p>';
    setMsg(el('req-msg'), '');
    var ensure = guardsAll.length ? Promise.resolve() : loadAllGuards();
    return ensure.then(function () {
      return api('/rest/v1/att_requests?select=id,guard_id,kind,day,to_day,minutes,reason,status,created_at&order=created_at.desc&limit=200', { token: token() });
    }).then(function (rows) {
      allReqs = Array.isArray(rows) ? rows : [];
      renderRequests();
    }).catch(function () {
      list.innerHTML = '';
      setMsg(el('req-msg'), 'مش قادرين نجيب الطلبات دلوقتي. جرّب تحديث.', 'msg--err');
    });
  }

  function reqCard(r, canDecide) {
    var line = r.kind === 'late'
      ? 'إذن تأخير · ' + r.day + ' · ' + (r.minutes || 0) + ' دقيقة'
      : 'إجازة رسمية · من ' + r.day + (r.to_day && r.to_day !== r.day ? ' لـ ' + r.to_day : '');
    var acts = '';
    if (canDecide) {
      acts = '<div class="row-acts">' +
        '<button class="row-btn row-btn--ok" type="button" data-ok="' + esc(r.id) + '">موافقة</button>' +
        '<button class="row-btn row-btn--no" type="button" data-no="' + esc(r.id) + '">رفض</button></div>';
    }
    return '<div class="req-card"><div class="row-name">' + esc(guardNameOf(r.guard_id)) + '</div>' +
      '<div class="row-meta">' + esc(line) + '</div>' +
      (r.reason ? '<div class="row-meta">السبب: ' + esc(r.reason) + '</div>' : '') +
      '<div class="row-meta">' + reqStatusHtml(r.status) + '</div>' + acts + '</div>';
  }

  function renderRequests() {
    var sup = myRole === 'supervisor';
    var pending = allReqs.filter(function (r) { return r.status === 'pending'; });
    var done = allReqs.filter(function (r) { return r.status !== 'pending'; }).slice(0, 20);
    if (!allReqs.length) {
      el('req-list').innerHTML = '<div class="panel-card"><p class="msg">مفيش طلبات لسه.</p></div>';
      return;
    }
    var html = '<div class="panel-card"><div class="panel-title">طلبات مستنية</div>' +
      (pending.length ? pending.map(function (r) { return reqCard(r, sup); }).join('') : '<p class="panel-hint">مفيش طلبات مستنية.</p>') +
      '</div><div class="panel-card"><div class="panel-title">طلبات اتحسمت</div>' +
      (done.length ? done.map(function (r) { return reqCard(r, false); }).join('') : '<p class="panel-hint">لسه مفيش.</p>') +
      '</div>';
    el('req-list').innerHTML = html;
    Array.prototype.forEach.call(el('req-list').querySelectorAll('[data-ok],[data-no]'), function (b) {
      b.addEventListener('click', function () {
        decideRequest(b.getAttribute('data-ok') || b.getAttribute('data-no'), !!b.getAttribute('data-ok'), b);
      });
    });
  }

  function decideRequest(id, ok, btn) {
    btn.disabled = true;
    rpc('att_requests_decide', { p_id: id, p_ok: ok }, token()).then(function () {
      setMsg(el('req-msg'), ok ? 'تمت الموافقة.' : 'تم الرفض.', 'msg--ok');
      loadRequests();
    }).catch(function () {
      btn.disabled = false;
      setMsg(el('req-msg'), 'مش قادرين نحفظ القرار. جرّب تاني.', 'msg--err');
    });
  }

  function loadLeave() {
    var box = el('leave-list');
    if (!box) return Promise.resolve();
    var ensure = guardsAll.length ? Promise.resolve() : loadAllGuards();
    return ensure.then(function () {
      return api('/rest/v1/att_guards?select=id,name,shift,leave_days,active&pending=eq.false&order=sort.asc,name.asc', { token: token() });
    }).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      var act = rows.filter(function (g) { return g.active; });
      if (!act.length) { box.innerHTML = '<p class="panel-hint">مفيش أسماء لسه.</p>'; return; }
      box.innerHTML = act.map(function (g) {
        return '<div class="leave-row"><span class="row-name">' + esc(g.name) + '</span>' +
          '<input type="number" min="0" max="365" inputmode="numeric" value="' + (g.leave_days == null ? '' : g.leave_days) + '" placeholder="0" data-leave="' + esc(g.id) + '">' +
          '<span class="req-meta">يوم في السنة</span></div>';
      }).join('');
      Array.prototype.forEach.call(box.querySelectorAll('[data-leave]'), function (inp) {
        inp.addEventListener('change', function () { saveLeave(inp.getAttribute('data-leave'), inp); });
      });
    }).catch(function () {});
  }

  function saveLeave(id, inp) {
    var v = parseInt(inp.value, 10);
    if (isNaN(v) || v < 0 || v > 365) { setMsg(el('leave-msg'), 'اكتب رقم من 0 لـ 365.', 'msg--err'); return; }
    rpc('att_set_leave', { p_guard: id, p_days: v }, token()).then(function () {
      setMsg(el('leave-msg'), 'تم الحفظ.', 'msg--ok');
    }).catch(function () {
      setMsg(el('leave-msg'), 'مش قادرين نحفظ. جرّب تاني.', 'msg--err');
    });
  }


  /* ------------------------------------------------------- الخصومات */
  var lateAllowed = 3, lateDeductDays = 0.5, absenceDeductDays = 1;
  var restDays = [];   /* weekdays with no work: 0=الأحد ... 6=السبت */
  var REST_NAMES = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];


  function parseRest(v) {
    return String(v == null ? '' : v).split(',')
      .map(function (x) { return parseInt(x, 10); })
      .filter(function (n) { return !isNaN(n) && n >= 0 && n <= 6; });
  }

  function restMap() {
    var o = {};
    restDays.forEach(function (n) { o[n] = 1; });
    return o;
  }

  /* last `count` calendar days, ending yesterday (Cairo calendar) */
  function dayWindow(count) {
    var p = tzParts(new Date());
    var base = Date.UTC(+p.year, +p.month - 1, +p.day) - 86400000;
    var out = [];
    for (var i = 0; i < count; i++) {
      var dt = new Date(base - i * 86400000);
      var y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
      out.push({
        key: y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d,
        dow: dt.getUTCDay()
      });
    }
    return out;
  }

  /* days the guard was supposed to work, had no check-in, was not on approved leave,
     and no one recorded a manual absence for him */
  function isoOf(ts) {
    var s = String(ts == null ? '' : ts);
    if (/^\d{4}-\d{2}-\d{2} \d/.test(s)) return s.replace(' ', 'T');
    return s;
  }

  function absentDays(guard, inDays, leaveDays, manualAbsDays, rest, days) {
    if (!restDays.length) return [];            /* no rest days set -> absence off */
    var since = guard.created_at ? cairoDay(isoOf(guard.created_at)) : '';
    return days.filter(function (d) {
      if (rest[d.dow]) return false;
      if (since && d.key < since) return false;
      if (inDays[d.key]) return false;
      if (leaveDays[d.key]) return false;
      if (manualAbsDays[d.key]) return false;
      return true;
    }).map(function (d) { return d.key; });
  }

  function paintRestChips() {
    var box = el('rest-chips');
    if (!box) return;
    box.innerHTML = REST_NAMES.map(function (nm, i) {
      var on = restDays.indexOf(i) >= 0;
      return '<button class="rest-chip' + (on ? ' rest-chip--on' : '') + '" type="button" data-rest="' + i + '">' + nm + '</button>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('[data-rest]'), function (b) {
      b.addEventListener('click', function () {
        var n = parseInt(b.getAttribute('data-rest'), 10);
        var at = restDays.indexOf(n);
        if (at >= 0) restDays.splice(at, 1); else restDays.push(n);
        paintRestChips();
      });
    });
  }

  function saveRestDays() {
    setMsg(el('rest-msg'), 'بنحفظ…');
    restDays.sort();
    validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'rest_days', value: restDays.join(',') }])
      });
    }).then(function () {
      setMsg(el('rest-msg'), restDays.length
        ? 'تم الحفظ. أي يوم مش من ' + restDays.map(function (n) { return REST_NAMES[n]; }).join(' و') + ' ومفيش فيه حضور بيتحسب غياب.'
        : 'تم الحفظ. مفيش أيام راحة محددة، فالغياب مش بيتحسب لحد ما تحدد.', 'msg--ok');
      loadDeductions();
    }).catch(function () { setMsg(el('rest-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err'); });
  }

  function paintDeductInputs() {
    if (el('ded-late-allowed')) el('ded-late-allowed').value = String(lateAllowed);
    if (el('ded-late-days')) el('ded-late-days').value = String(lateDeductDays);
    if (el('ded-abs-days')) el('ded-abs-days').value = String(absenceDeductDays);
  }

  function loadDeductSettings() {
    return api('/rest/v1/att_settings?select=key,value&key=in.(late_allowed,late_deduction_days,absence_deduction_days,rest_days)')
      .then(function (rows) {
        var m = {};
        (rows || []).forEach(function (r) { m[r.key] = r.value; });
        lateAllowed = (m.late_allowed != null && m.late_allowed !== '') ? parseInt(m.late_allowed, 10) : 3;
        lateDeductDays = (m.late_deduction_days != null && m.late_deduction_days !== '') ? parseFloat(m.late_deduction_days) : 0.5;
        absenceDeductDays = (m.absence_deduction_days != null && m.absence_deduction_days !== '') ? parseFloat(m.absence_deduction_days) : 1;
        restDays = parseRest(m.rest_days);
        paintDeductInputs();
        paintRestChips();
      }).catch(function () {});
  }

  function saveDeductSettings() {
    var a = parseInt((el('ded-late-allowed') || {}).value, 10);
    var ld = parseFloat((el('ded-late-days') || {}).value);
    var ad = parseFloat((el('ded-abs-days') || {}).value);
    if (isNaN(a) || a < 0 || a > 30) { setMsg(el('ded-set-msg'), 'عدد مرات التأخير المسموحة من 0 لـ 30.', 'msg--err'); return; }
    if (isNaN(ld) || ld <= 0 || ld > 30) { setMsg(el('ded-set-msg'), 'قيمة خصم التأخير لازم تكون أكبر من صفر.', 'msg--err'); return; }
    if (isNaN(ad) || ad <= 0 || ad > 30) { setMsg(el('ded-set-msg'), 'قيمة خصم الغياب لازم تكون أكبر من صفر.', 'msg--err'); return; }
    setMsg(el('ded-set-msg'), 'بنحفظ…');
    validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([
          { key: 'late_allowed', value: String(a) },
          { key: 'late_deduction_days', value: String(ld) },
          { key: 'absence_deduction_days', value: String(ad) }
        ])
      });
    }).then(function () {
      lateAllowed = a; lateDeductDays = ld; absenceDeductDays = ad;
      paintDeductInputs();
      setMsg(el('ded-set-msg'), 'تم الحفظ.', 'msg--ok');
      loadDeductions();
    }).catch(function () { setMsg(el('ded-set-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err'); });
  }

  function loadDeductions() {
    var box = el('ded-list');
    if (!box) return Promise.resolve();
    box.innerHTML = '<p class="msg">جارٍ التحميل…</p>';
    setMsg(el('ded-msg'), '');
    var ensure = guardsAll.length ? Promise.resolve() : loadAllGuards();
    return ensure.then(function () {
      var p = tzParts(new Date());
      var today = dayBounds(+p.year, +p.month, +p.day);
      var from = new Date(today.start.getTime() - 28 * 86400000);
      return Promise.all([
        recordQuery(from.toISOString(), new Date().toISOString()),
        api('/rest/v1/att_requests?select=guard_id,kind,day,to_day&status=eq.approved&limit=500', { token: token() }),
        api('/rest/v1/att_deductions?select=id,guard_id,day,days,kind,reason,created_at&order=created_at.desc&limit=200', { token: token() }),
        api('/rest/v1/att_guards?select=id,name,active,shift,created_at&pending=eq.false&order=sort.asc,name.asc', { token: token() })
      ]);
    }).then(function (res) {
      var rows = Array.isArray(res[0]) ? res[0] : [];
      var reqs = Array.isArray(res[1]) ? res[1] : [];
      var manual = Array.isArray(res[2]) ? res[2] : [];
      var gs = Array.isArray(res[3]) && res[3].length ? res[3] : guardsAll;
      var excused = {};
      reqs.forEach(function (r) { if (r.kind === 'late') excused[r.guard_id + '|' + r.day] = 1; });
      var lateDays = {};
      rows.forEach(function (r) {
        if (r.kind !== 'in') return;
        if (lateMin(+r.shift || 1, r.at) <= 0) return;
        var d = String(r.at).slice(0, 10);
        if (excused[r.guard_id + '|' + d]) return;
        lateDays[r.guard_id] = lateDays[r.guard_id] || {};
        lateDays[r.guard_id][d] = 1;
      });
      var inDays = {}, leaveDays = {}, absManual = {};
      rows.forEach(function (r) {
        if (r.kind === 'in') {
          inDays[r.guard_id] = inDays[r.guard_id] || {};
          inDays[r.guard_id][String(r.at).slice(0, 10)] = 1;
        }
      });
      reqs.forEach(function (r) {
        if (r.kind !== 'leave') return;
        leaveDays[r.guard_id] = leaveDays[r.guard_id] || {};
        var a = String(r.day), b = String(r.to_day || r.day);
        var t = new Date(a + 'T00:00:00Z').getTime();
        var end = new Date(b + 'T00:00:00Z').getTime();
        for (var k = 0; k < 40 && t <= end; k++) {
          leaveDays[r.guard_id][new Date(t).toISOString().slice(0, 10)] = 1;
          t += 86400000;
        }
      });
      manual.forEach(function (m) {
        if (m.kind !== 'absence') return;
        absManual[m.guard_id] = absManual[m.guard_id] || {};
        absManual[m.guard_id][String(m.day).slice(0, 10)] = 1;
      });
      var rest = restMap();
      var days = dayWindow(28);
      var out = gs.filter(function (g) { return g.active; }).map(function (g) {
        var ld = Object.keys(lateDays[g.id] || {}).sort();
        var over = Math.max(0, ld.length - lateAllowed);
        var auto = over * lateDeductDays;
        var abs = absentDays(g, inDays[g.id] || {}, leaveDays[g.id] || {}, absManual[g.id] || {}, rest, days);
        var autoAbs = abs.length * absenceDeductDays;
        var mine = manual.filter(function (m) { return m.guard_id === g.id; });
        var mdays = mine.reduce(function (a, m) { return a + Number(m.days || 0); }, 0);
        return { g: g, lateCount: ld.length, over: over, auto: auto, absDays: abs.length, autoAbs: autoAbs,
                 manual: mine, mdays: mdays, total: auto + autoAbs + mdays };
      });
      renderDeductions(out);
    }).catch(function () {
      box.innerHTML = '';
      setMsg(el('ded-msg'), 'مش قادرين نجيب الخصومات دلوقتي. جرّب تحديث.', 'msg--err');
    });
  }

  function renderDeductions(out) {
    var box = el('ded-list');
    if (!out.length) { box.innerHTML = '<p class="panel-hint">مفيش أسماء متسجلة لسه.</p>'; return; }
    var noRest = restDays.length ? '' : '<div class="panel-card"><p class="msg">مفيش أيام راحة محددة في «إعدادات»، فالغياب مش بيتحسب لحد ما تحددها.</p></div>';
    box.innerHTML = noRest + out.map(function (o) {
      var rowsHtml = o.manual.map(function (m) {
        return '<div class="row-meta">' + esc(String(m.day)) + ' · ' + (m.kind === 'absence' ? 'غياب بدون إذن' : 'خصم يدوي') +
          ' · ' + Number(m.days) + ' يوم' + (m.reason ? ' · ' + esc(m.reason) : '') +
          ' <button class="linklike" type="button" data-del="' + esc(m.id) + '">شيل</button></div>';
      }).join('');
      return '<div class="req-card"><div class="row-name">' + esc(o.g.name) + '</div>' +
        '<div class="row-meta">تأخير في آخر 4 أسابيع: ' + o.lateCount + ' مرة · المسموح ' + lateAllowed +
        (o.over ? ' · اتعدّى ' + o.over + ' مرة' : '') + '</div>' +
        '<div class="row-meta">خصم تلقائي من التأخير: ' + fmtDays(o.auto) + ' · غياب محسوب: ' + (o.absDays ? o.absDays + ' يوم (' + fmtDays(o.autoAbs) + ')' : 'مفيش') + ' · خصم يدوي: ' + fmtDays(o.mdays) + '</div>' +
        '<div class="row-meta"><b>الإجمالي: ' + fmtDays(o.total) + '</b></div>' +
        rowsHtml + '</div>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('[data-del]'), function (b) {
      b.addEventListener('click', function () { deleteDeduction(b.getAttribute('data-del'), b); });
    });
  }

  function fmtDays(n) {
    n = Number(n || 0);
    if (!n) return 'مفيش';
    if (n === 0.5) return 'نص يوم';
    if (n === 1) return 'يوم';
    if (n === 2) return 'يومين';
    return n + ' يوم';
  }

  function addDeduction() {
    var gid = (el('ded-guard') || {}).value;
    var kind = (el('ded-kind') || {}).value || 'manual';
    var days = kind === 'absence' ? absenceDeductDays : parseFloat((el('ded-days') || {}).value);
    var day = (el('ded-day') || {}).value || todayStr();
    var reason = ((el('ded-reason') || {}).value || '').trim();
    if (!gid) { setMsg(el('ded-msg'), 'اختار الحارس الأول.', 'msg--err'); return; }
    if (isNaN(days) || days <= 0) { setMsg(el('ded-msg'), 'اختار قيمة الخصم.', 'msg--err'); return; }
    el('ded-save').disabled = true;
    setMsg(el('ded-msg'), 'بنحفظ…');
    rpc('att_deduction_add', { p_guard: gid, p_day: day, p_days: days, p_kind: kind, p_reason: reason }, token())
      .then(function () {
        el('ded-save').disabled = false;
        setMsg(el('ded-msg'), 'تم تسجيل الخصم.', 'msg--ok');
        if (el('ded-reason')) el('ded-reason').value = '';
        loadDeductions();
      }).catch(function () {
        el('ded-save').disabled = false;
        setMsg(el('ded-msg'), 'مش قادرين نسجل الخصم. جرّب تاني.', 'msg--err');
      });
  }

  function deleteDeduction(id, btn) {
    btn.disabled = true;
    rpc('att_deduction_del', { p_id: id }, token()).then(function () {
      setMsg(el('ded-msg'), 'اتشال.', 'msg--ok');
      loadDeductions();
    }).catch(function () {
      btn.disabled = false;
      setMsg(el('ded-msg'), 'مش قادرين نشيله. جرّب تاني.', 'msg--err');
    });
  }

  /* ------------------------------------------------------------ admin UI */

  function openAdminTab(name) {
    if (name === 'names' && myRole !== 'manager') name = 'now';
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      var on = t.getAttribute('data-tab') === name;
      t.classList.toggle('is-on', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    ['now', 'day', 'req', 'ded', 'names', 'more'].forEach(function (k) {
      var p = el('tab-' + k);
      if (p) p.hidden = (k !== name);
    });
    if (name === 'now') loadNow();
    if (name === 'day') loadDay(dayDate || dateInputValue(new Date()));
    if (name === 'names') { loadAllGuards().then(fillPinResetGuards).catch(function () {}); loadPending(); }
    if (name === 'more') fillPinResetGuards();
    if (name === 'ded') { loadDeductions(); fillDedGuards(); }
    if (name === 'req') {
      loadRequests();
      if (el('card-leave')) el('card-leave').hidden = myRole !== 'supervisor';
      if (myRole === 'supervisor') loadLeave();
    }
  }

  function enterAdmin() {
    el('admin-who').textContent = (session && session.email) || '';
    dayDate = dateInputValue(new Date());
    el('day-input').value = dayDate;
    show('screen-admin');
    var manager = myRole === 'manager';
    var namesTab = document.querySelector('[data-tab="names"]');
    var staff = manager || myRole === 'hr' || myRole === 'supervisor';
    if (namesTab) namesTab.hidden = !staff;
    var addCard = document.getElementById('add-names');
    if (addCard && addCard.closest('.panel-card')) addCard.closest('.panel-card').hidden = !manager;
    if (el('card-theme')) el('card-theme').hidden = !manager;
    if (el('card-cover')) el('card-cover').hidden = !manager;
    if (el('card-staff')) el('card-staff').hidden = !manager;
    if (el('card-grace')) el('card-grace').hidden = !manager;
    if (el('card-late-alert')) el('card-late-alert').hidden = !manager;
    if (el('card-site')) el('card-site').hidden = !manager;
    if (el('card-ded')) el('card-ded').hidden = !manager;
    if (el('card-rest')) el('card-rest').hidden = !manager;
    if (el('card-pin-reset')) el('card-pin-reset').hidden = !(manager || myRole === 'hr' || myRole === 'supervisor');
    if (manager) { loadSite().then(function () { initSiteMap(); }); }
    loadAllGuards().catch(function () {});
    loadLateAlertSetting().then(function () { paintLateToggle(); });
    loadDeductSettings();
    if (manager && el('staff-list')) loadStaff().catch(function () {});
    openAdminTab('now');
  }

  function tryEnterAdmin() {
    readSession();
    validSession().then(function (s) {
      if (!s) { openLogin(); return; }
      return rpc('att_role', {}, s.access_token).then(function (role) {
        if (role === 'manager' || role === 'hr' || role === 'supervisor') { myRole = role; enterAdmin(); }
        else {
          storeSession(null);
          openLogin('الحساب ده مش مسموح له يدخل هنا.');
        }
      });
    }).catch(function () { openLogin(); });
  }

  function openLogin(msgText) {
    var mail = DEFAULT_EMAIL;
    try { mail = localStorage.getItem(EMAIL_KEY) || DEFAULT_EMAIL; } catch (e) {}
    el('login-email').value = mail;
    el('login-pin').value = '';
    setMsg(el('login-msg'), msgText || '');
    show('screen-login');
    el('login-pin').focus({ preventScroll: true });
  }

  function doLogin() {
    var mail = (el('login-email').value || '').trim().toLowerCase();
    var pin = (el('login-pin').value || '').trim();
    setMsg(el('login-msg'), '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setMsg(el('login-msg'), 'اكتب البريد الإلكتروني.', 'msg--err'); return; }
    if (!/^[0-9]{6}$/.test(pin)) { setMsg(el('login-msg'), 'الرقم لازم يكون 6 أرقام.', 'msg--err'); return; }
    el('login-btn').disabled = true;
    signIn(mail, pin).then(function (s) {
      return rpc('att_role', {}, s.access_token).then(function (role) {
        if (role === 'manager' || role === 'hr' || role === 'supervisor') { myRole = role; return true; }
        storeSession(null);
        throw new Error('NOT_ADMIN');
      });
    }).then(function () {
      el('login-btn').disabled = false;
      enterAdmin();
    }).catch(function (e) {
      el('login-btn').disabled = false;
      var m = String(e && e.message);
      if (m === 'THROTTLED') setMsg(el('login-msg'), 'محاولات كتير في وقت قصير. استنى شوية وجرّب تاني.', 'msg--err');
      else if (m === 'NOT_ADMIN') setMsg(el('login-msg'), 'الحساب ده مش مسؤول عن الحضور.', 'msg--err');
      else setMsg(el('login-msg'), 'البريد أو الرقم مش صح. جرّب تاني.', 'msg--err');
    });
  }

  /* --------------------------------------------------------------- theme */

  function themeNow() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function applyTheme(mode) {
    if (mode === 'light') document.documentElement.setAttribute('data-theme', 'light');
    else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem('att-theme', mode); } catch (e) {}
    var b = el('theme-toggle');
    if (b) b.textContent = mode === 'light' ? 'خلّيه غامق' : 'خلّيه فاتح';
  }

  function loadTheme() {
    return api('/rest/v1/att_settings?key=eq.theme&select=value')
      .then(function (rows) {
        var v = rows && rows.length ? rows[0].value : null;
        if (v === 'light' || v === 'dark') applyTheme(v);
      })
      .catch(function () {});
  }

  function saveTheme(mode) {
    return validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'theme', value: mode }])
      });
    });
  }

  /* --------------------------------------------------------------- cover */

  var DEFAULT_COVER = 'logo-full.png';

  function applyCover(url) {
    var img = el('hero-img');
    var fig = el('hero');
    if (img) img.src = url || DEFAULT_COVER;
    if (fig) {
      fig.hidden = false;
      fig.className = 'hero ' + (url ? 'hero--photo' : 'hero--logo');
    }
    var prev = el('cover-preview');
    if (prev) {
      prev.classList.toggle('is-empty', !url);
      prev.innerHTML = url
        ? '<img alt="صورة الغلاف" src="' + esc(url) + '">'
        : 'مفيش صورة غلاف';
    }
    var clr = el('cover-clear');
    if (clr) clr.hidden = !url;
    var acts = clr ? clr.parentNode : null;
    if (acts && acts.classList) acts.classList.toggle('cover-actions--single', !url);
  }

  function loadCover() {
    return api('/rest/v1/att_settings?key=eq.cover_url&select=value')
      .then(function (rows) {
        var v = rows && rows.length ? rows[0].value : null;
        applyCover(v || null);
      })
      .catch(function () {});
  }

  function loadGrace() {
    return api('/rest/v1/att_settings?key=eq.grace_min&select=value')
      .then(function (rows) {
        var v = rows && rows.length ? parseInt(rows[0].value, 10) : NaN;
        if (!isNaN(v) && v >= 0 && v <= 60) graceMin = v;
        var inp = el('grace-input');
        if (inp) inp.value = String(graceMin);
      })
      .catch(function () {});
  }

  function saveGrace() {
    var v = parseInt((el('grace-input') || {}).value, 10);
    if (isNaN(v) || v < 0 || v > 60) {
      setMsg(el('grace-msg'), 'اكتب رقم من 0 لـ 60.', 'msg--err');
      return Promise.resolve();
    }
    setMsg(el('grace-msg'), 'بنحفظ…');
    return validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'grace_min', value: String(v) }])
      });
    }).then(function () {
      graceMin = v;
      setMsg(el('grace-msg'), 'تم الحفظ. التأخير بقى محسوب على ' + v + ' دقيقة سماح.', 'msg--ok');
      loadNow();
      loadDay(el('day-input') ? el('day-input').value : '');
    }).catch(function () {
      setMsg(el('grace-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err');
    });
  }

  function saveCover(url) {
    return validSession().then(function (s) {
      if (!s) throw new Error('SIGNED_OUT');
      return api('/rest/v1/att_settings', {
        method: 'POST',
        token: s.access_token,
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'cover_url', value: url || '' }])
      });
    });
  }

  function uploadCover(file) {
    if (!file || myRole !== 'manager') return;
    setMsg(el('cover-msg'), 'جارٍ رفع الصورة…');
    compressImage(file, 1600, function (blob) {
      if (!blob) { setMsg(el('cover-msg'), 'مش قادرين نقرا الصورة دي.', 'msg--err'); return; }
      var name = 'cover-' + Date.now() + '.jpg';
      fetch(SB_URL + '/storage/v1/object/att-covers/' + name, {
        method: 'POST',
        headers: {
          apikey: SB_KEY,
          Authorization: 'Bearer ' + token(),
          'Content-Type': 'image/jpeg',
          'x-upsert': 'false'
        },
        body: blob
      }).then(function (r) {
        if (!r.ok) throw new Error('UP');
        var url = SB_URL + '/storage/v1/object/public/att-covers/' + name;
        return saveCover(url).then(function () { return url; });
      }).then(function (url) {
        applyCover(url);
        setMsg(el('cover-msg'), 'تم تغيير الصورة.', 'msg--ok');
      }).catch(function () {
        setMsg(el('cover-msg'), 'تعذّر رفع الصورة. جرّب صورة أصغر.', 'msg--err');
      });
    });
  }

  /* ---------------------------------------------------------- guard file */

  function compressImage(file, maxSide, cb) {
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      var c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      canvasToBlob(c, cb);
    };
    img.onerror = function () { URL.revokeObjectURL(url); cb(null); };
    img.src = url;
  }

  function makeAvatar(blob) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        var side = Math.min(img.naturalWidth, img.naturalHeight);
        var sx = (img.naturalWidth - side) / 2;
        var sy = (img.naturalHeight - side) / 2;
        var c = document.createElement('canvas');
        c.width = 260;
        c.height = 260;
        c.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, 260, 260);
        URL.revokeObjectURL(url);
        canvasToBlob(c, function (out) { resolve(out || null); });
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  function loadPinLog(id) {
    var box = el('gfile-pin-log');
    if (!box) return;
    box.textContent = '';
    rpc('att_pin_resets_of', { p_guard: id }, token()).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      if (!rows.length) { box.textContent = 'مفيش تصفير للرقم السري قبل كده.'; return; }
      box.innerHTML = rows.map(function (r) {
        return 'آخر تصفير: ' + esc(fmtDayShort(r.at)) + ' · ' + esc(fmtTime(r.at)) + (r.by ? ' · ' + esc(r.by) : '');
      }).join('<br>');
    }).catch(function () { box.textContent = ''; });
  }

  function fillPinResetGuards() {
    var sel = el('pinr-guard');
    if (!sel) return;
    var cur = sel.value;
    var list = guardsAll.filter(function (g) { return g.active; });
    sel.innerHTML = '<option value="">اختار الحارس</option>' + list.map(function (g) {
      return '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>';
    }).join('');
    if (cur) sel.value = cur;
  }

  function resetPinFromSettings() {
    var b = el('pinr-go');
    var id = (el('pinr-guard') || {}).value;
    if (!id) { setMsg(el('pinr-msg'), 'اختار الحارس الأول.', 'msg--err'); return; }
    if (!b.getAttribute('data-armed')) {
      b.setAttribute('data-armed', '1');
      b.textContent = 'متأكد؟ اضغط تاني';
      setTimeout(function () {
        if (!b.getAttribute('data-armed')) return;
        b.removeAttribute('data-armed');
        b.textContent = 'صفّر الرقم السري';
      }, 5000);
      return;
    }
    b.removeAttribute('data-armed');
    b.disabled = true;
    setMsg(el('pinr-msg'), 'بنصفّر…');
    rpc('att_guard_pin_clear', { p_guard: id }, token()).then(function () {
      b.textContent = 'تم التصفير';
      var g = guardsAll.filter(function (x) { return x.id === id; })[0];
      setMsg(el('pinr-msg'), 'الرقم السري بتاع ' + (g ? g.name : 'الحارس') + ' اتشال. أول ما يفتح التطبيق هيكتب آخر 4 أرقام من موبايله ويختار رقم جديد.', 'msg--ok');
      rpc('att_pin_resets_of', { p_guard: id }, token()).then(function (rows) {
        rows = Array.isArray(rows) ? rows : [];
        if (!rows.length) return;
        var r = rows[0];
        el('pinr-log').innerHTML = 'آخر تصفير: ' + esc(fmtDayShort(r.at)) + ' · ' + esc(fmtTime(r.at)) + (r.by ? ' · ' + esc(r.by) : '');
      }).catch(function () {});
    }).catch(function () {
      setMsg(el('pinr-msg'), 'تعذّر التصفير. جرّب تاني.', 'msg--err');
      b.textContent = 'صفّر الرقم السري';
    }).then(function () { b.disabled = false; });
  }

  function resetGuardPin() {
    var b = el('gfile-pin-reset');
    if (!gfileId || !b) return;
    if (!b.getAttribute('data-armed')) {
      b.setAttribute('data-armed', '1');
      b.textContent = 'متأكد؟ اضغط تاني';
      setTimeout(function () {
        if (!b.getAttribute('data-armed')) return;
        b.removeAttribute('data-armed');
        b.textContent = 'صفّر الرقم السري';
      }, 5000);
      return;
    }
    b.removeAttribute('data-armed');
    b.disabled = true;
    setMsg(el('gfile-pin-msg'), 'بنصفّر…');
    rpc('att_guard_pin_clear', { p_guard: gfileId }, token()).then(function () {
      b.textContent = 'تم التصفير';
      setMsg(el('gfile-pin-msg'), 'الرقم السري اتشال. أول ما يفتح التطبيق هيكتب آخر 4 أرقام من موبايله ويختار رقم جديد.', 'msg--ok');
      loadPinLog(gfileId);
    }).catch(function () {
      setMsg(el('gfile-pin-msg'), 'تعذّر التصفير. جرّب تاني.', 'msg--err');
      b.textContent = 'صفّر الرقم السري';
    }).then(function () { b.disabled = false; });
  }

  function openGuardFile(id) {
    var g = guardsAll.filter(function (x) { return x.id === id; })[0];
    if (!g) return;
    gfileId = id;
    var manager = myRole === 'manager';

    el('gfile-name').textContent = g.name;
    el('gfile-shift').textContent = 'شفت ' + SHIFTS[+g.shift || 1].label;
    el('gfile-phone').value = g.phone || '';
    el('gfile-shift-sel').value = String(+g.shift || 1);
    el('gfile-photo').innerHTML = esc((g.name || '؟').charAt(0));
    el('gfile-recent').innerHTML = '<p class="msg">جارٍ التحميل…</p>';
    setMsg(el('gfile-msg'), '');
    el('gfile-save').hidden = !manager;
    if (el('gfile-del')) el('gfile-del').hidden = !manager;
    if (el('gfile-pin-msg')) setMsg(el('gfile-pin-msg'), '');
    if (el('gfile-pin-reset')) { el('gfile-pin-reset').textContent = 'صفّر الرقم السري'; el('gfile-pin-reset').setAttribute('data-armed', ''); }
    loadPinLog(id);
    el('gfile-photo-btn').hidden = !manager;
    el('gfile-phone').disabled = !manager;
    el('gfile-shift-sel').disabled = !manager;
    el('gmodal').hidden = false;

    if (g.photo_path) {
      signedUrl(g.photo_path).then(function (u) {
        if (u) el('gfile-photo').innerHTML = '<img alt="صورة ' + esc(g.name) + '" src="' + esc(u) + '">';
      });
    }

    api('/rest/v1/att_records?select=id,kind,at,place,shift&guard_id=eq.' + encodeURIComponent(id) +
        '&order=at.desc&limit=25', { token: token() })
      .then(function (rows) {
        rows = Array.isArray(rows) ? rows : [];
        if (!rows.length) {
          el('gfile-recent').innerHTML = '<p class="msg">مفيش تسجيلات لسه للشخص ده.</p>';
          return;
        }
        el('gfile-recent').innerHTML = rows.map(function (r) {
          var sh = +r.shift || 1;
          var note = '';
          if (r.kind === 'in') {
            var lm = lateMin(sh, r.at);
            var ea2 = earlyArrMin(sh, r.at);
            note = lm ? ' · متأخر ' + lm + ' دقيقة' : (ea2 ? ' · قبل المعاد ' + ea2 + ' دقيقة' : '');
          } else {
            var em = earlyMin(sh, r.at);
            note = em ? ' · مشي بدري ' + em + ' دقيقة' : '';
          }
          return '<div class="gfile-rec"><span><b>' + (r.kind === 'in' ? 'حضور' : 'انصراف') + '</b> ' +
            esc(fmtDayShort(r.at)) + ' · ' + esc(fmtTime(r.at)) + esc(note) + '</span>' +
            '<span>' + esc(r.place || (r.lat != null ? 'إحداثيات' : '—')) + '</span></div>';
        }).join('');
      })
      .catch(function () {
        el('gfile-recent').innerHTML = '<p class="msg">مش قادرين نجيب السجل.</p>';
      });
  }

  function deleteFromFile() {
    if (!gfileId || myRole !== 'manager') return;
    deleteGuard(gfileId).then(function (ok) {
      if (!ok) return;
      el('gmodal').hidden = true;
      loadPending();
      loadNow();
    });
  }

  function saveGuardFile() {
    if (!gfileId || myRole !== 'manager') return;
    var phone = (el('gfile-phone').value || '').trim();
    var shift = +el('gfile-shift-sel').value;
    setMsg(el('gfile-msg'), 'جارٍ الحفظ…');
    patchGuard(gfileId, { phone: phone || null, shift: shift }).then(function () {
      setMsg(el('gfile-msg'), 'تم الحفظ.', 'msg--ok');
      return loadAllGuards();
    }).catch(function () {
      setMsg(el('gfile-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err');
    });
  }

  function uploadGuardPhoto(file) {
    if (!file || !gfileId || myRole !== 'manager') return;
    setMsg(el('gfile-msg'), 'جارٍ رفع الصورة…');
    compressImage(file, 720, function (blob) {
      if (!blob) { setMsg(el('gfile-msg'), 'مش قادرين نقرا الصورة دي.', 'msg--err'); return; }
      var path = 'p/' + gfileId + '/' + Date.now() + '.jpg';
      fetch(SB_URL + '/storage/v1/object/att-photos/' + path, {
        method: 'POST',
        headers: {
          apikey: SB_KEY,
          Authorization: 'Bearer ' + token(),
          'Content-Type': 'image/jpeg',
          'x-upsert': 'false'
        },
        body: blob
      }).then(function (r) {
        if (!r.ok) throw new Error('UP');
        return patchGuard(gfileId, { photo_path: path });
      }).then(function () {
        return signedUrl(path);
      }).then(function (u) {
        if (u) el('gfile-photo').innerHTML = '<img alt="" src="' + esc(u) + '">';
        setMsg(el('gfile-msg'), 'تم تغيير الصورة.', 'msg--ok');
        return loadAllGuards();
      }).catch(function () {
        setMsg(el('gfile-msg'), 'تعذّر رفع الصورة. جرّب صورة أصغر.', 'msg--err');
      });
    });
  }

  /* --------------------------------------------------------------- staff */

  function loadStaff() {
    var list = el('staff-list');
    if (!list) return Promise.resolve();
    list.innerHTML = '<li class="msg">جارٍ التحميل…</li>';
    return api('/rest/v1/att_staff?select=user_id,role,display_name,email&order=created_at.asc', { token: token() })
      .then(function (rows) {
        rows = Array.isArray(rows) ? rows : [];
        if (!rows.length) {
          list.innerHTML = '<li class="msg">مفيش حد متسجل.</li>';
          return;
        }
        list.innerHTML = rows.map(function (s) {
          var role = s.role === 'manager' ? 'مدير' : 'موارد بشرية';
          var mine = session && session.email && s.email &&
            s.email.toLowerCase() === String(session.email).toLowerCase();
          return '<li class="name-row"><span class="nm">' + esc(s.display_name || s.email) +
            '<small>' + esc(s.email || '') + ' · ' + esc(role) + (mine ? ' · انت' : '') + '</small></span>' +
            '<span class="row-acts">' +
            (mine ? '' : '<button class="row-btn" data-staff-del="' + esc(s.user_id) + '">شيله</button>') +
            '</span></li>';
        }).join('');

        Array.prototype.forEach.call(list.querySelectorAll('[data-staff-del]'), function (b) {
          b.addEventListener('click', function () {
            if (!window.confirm('هيتمنع من الدخول على اللوحة. نكمل؟')) return;
            rpc('att_remove_staff', { p_user: b.getAttribute('data-staff-del') }, token())
              .then(function () {
                setMsg(el('staff-msg'), 'اتشال من اللوحة.', 'msg--ok');
                return loadStaff();
              })
              .catch(function () {
                setMsg(el('staff-msg'), 'تعذّر شيله. جرّب تاني.', 'msg--err');
              });
          });
        });
      })
      .catch(function () { list.innerHTML = '<li class="msg">مش قادرين نجيب القائمة.</li>'; });
  }

  function addStaff() {
    var name = (el('st-name').value || '').trim();
    var email = (el('st-email').value || '').trim().toLowerCase();
    var role = el('st-role').value;
    var pin = (el('st-pin').value || '').trim();
    setMsg(el('staff-msg'), '');
    if (name.length < 2) { setMsg(el('staff-msg'), 'اكتب اسم الشخص.', 'msg--err'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setMsg(el('staff-msg'), 'اكتب بريد إلكتروني صح.', 'msg--err'); return; }
    if (!/^[0-9]{6}$/.test(pin)) { setMsg(el('staff-msg'), 'الرقم السري لازم 6 أرقام.', 'msg--err'); return; }
    el('st-add').disabled = true;
    rpc('att_add_staff', { p_email: email, p_name: name, p_pin: pin, p_role: role }, token())
      .then(function () {
        el('st-add').disabled = false;
        el('st-name').value = '';
        el('st-email').value = '';
        el('st-pin').value = '';
        setMsg(el('staff-msg'), 'تم. اديله البريد والرقم السري، وهيدخل من «دخول».', 'msg--ok');
        return loadStaff();
      })
      .catch(function (e) {
        el('st-add').disabled = false;
        var m = String(e && e.message);
        if (m.indexOf('exists') > -1) setMsg(el('staff-msg'), 'البريد ده متسجل قبل كده.', 'msg--err');
        else if (m.indexOf('bad_email') > -1) setMsg(el('staff-msg'), 'اكتب بريد إلكتروني صح.', 'msg--err');
        else if (m.indexOf('bad_pin') > -1) setMsg(el('staff-msg'), 'الرقم السري لازم 6 أرقام.', 'msg--err');
        else setMsg(el('staff-msg'), 'تعذّر إضافة الشخص. جرّب تاني.', 'msg--err');
      });
  }

  /* ---------------------------------------------------------------- boot */

  function tickClock() {
    var n = cairoNow();
    var d = new Date();
    var hh = n.hh % 12 === 0 ? 12 : n.hh % 12;
    var mm = ('0' + n.mm).slice(-2);
    el('head-clock').textContent = WEEK[d.getDay()] + ' ' + n.d + ' ' + MONTH[n.m - 1] +
      ' · ' + hh + ':' + mm + ' ' + (n.hh >= 12 ? 'م' : 'ص');
  }

  function boot() {
    el('foot-year').textContent = String(cairoNow().y);
    applyTheme(themeNow());
    loadTheme();
    loadCover();
    loadGrace();
    tickClock();
    setInterval(tickClock, 30000);

    el('join-cta').addEventListener('click', function () { openJoin(); });
    if (el('join-big')) el('join-big').addEventListener('click', function () { openJoin(); });
    if (el('corner-admin')) el('corner-admin').addEventListener('click', function (ev) { ev.preventDefault(); tryEnterAdmin(); });
    Array.prototype.forEach.call(document.querySelectorAll('#pin-pad [data-key]'), function (b) {
      b.addEventListener('click', function () { pinKey(b.getAttribute('data-key')); });
    });
    if (el('pin-del')) el('pin-del').addEventListener('click', pinBack);
    if (el('pin-back')) el('pin-back').addEventListener('click', function () { gate.buf = ''; show('screen-list'); });
    if (el('pin-forgot')) el('pin-forgot').addEventListener('click', startForgot);
    if (el('gfile-pin-reset')) el('gfile-pin-reset').addEventListener('click', resetGuardPin);
    if (el('pinr-go')) el('pinr-go').addEventListener('click', resetPinFromSettings);
    if (el('guard-tg')) el('guard-tg').addEventListener('click', startTgLink);
    rpc('att_otp_available', {}).then(function (v) { otpOn = !!v; }).catch(function () { otpOn = false; });
    if (el('guard-out')) el('guard-out').addEventListener('click', guardOut);

    el('back-list').addEventListener('click', backToList);
    el('btn-in').addEventListener('click', function () { openCam('in'); });
    el('btn-out').addEventListener('click', function () { openCam('out'); });

    el('cam-back').addEventListener('click', function () { stopCamera(); show('screen-action'); });
    el('cam-shoot').addEventListener('click', shoot);
    el('cam-pick').addEventListener('click', function () { el('cam-file').click(); });
    el('cam-file').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (f) fromFile(f);
    });
    el('cam-retake').addEventListener('click', function () {
      photoBlob = null;
      el('cam-still').hidden = true;
      el('cam-video').hidden = false;
      el('cam-submit').hidden = true;
      el('cam-retake').hidden = true;
      el('cam-shoot').hidden = false;
      setMsg(el('cam-msg'), '');
      startCamera();
    });
    el('cam-submit').addEventListener('click', submit);
    el('done-back').addEventListener('click', backToList);

    el('foot-login').addEventListener('click', function (ev) {
      ev.preventDefault();
      tryEnterAdmin();
    });
    el('login-btn').addEventListener('click', doLogin);
    el('login-pin').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') doLogin(); });
    el('login-cancel').addEventListener('click', function () {
      show('screen-list');
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    });

    el('admin-out').addEventListener('click', function () {
      storeSession(null);
      signedCache = {};
      show('screen-list');
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    });

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.addEventListener('click', function () { openAdminTab(t.getAttribute('data-tab')); });
    });

    el('day-input').addEventListener('change', function () {
      dayDate = el('day-input').value || dateInputValue(new Date());
      loadDay(dayDate);
    });
    el('day-today').addEventListener('click', function () {
      dayDate = dateInputValue(new Date());
      el('day-input').value = dayDate;
      loadDay(dayDate);
    });

    el('add-btn').addEventListener('click', addNames);
    el('st-add').addEventListener('click', addStaff);
    el('cover-btn').addEventListener('click', function () { el('cover-file').click(); });
    el('cover-file').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (f) uploadCover(f);
      ev.target.value = '';
    });
    if (el('ded-save')) el('ded-save').addEventListener('click', addDeduction);
    if (el('ded-set-save')) el('ded-set-save').addEventListener('click', saveDeductSettings);
    if (el('rest-save')) el('rest-save').addEventListener('click', saveRestDays);
    if (el('ded-kind')) el('ded-kind').addEventListener('change', function () {
      var abs = el('ded-kind').value === 'absence';
      if (el('ded-days-wrap')) el('ded-days-wrap').hidden = abs;
    });
    if (el('site-spot')) el('site-spot').addEventListener('click', takeMySpot);
    if (el('site-save')) el('site-save').addEventListener('click', saveSite);
    if (el('site-clear')) el('site-clear').addEventListener('click', clearSite);
    if (el('late-toggle')) el('late-toggle').addEventListener('click', function () { saveLateAlert(!lateAlertOn); });
    if (el('req-open')) el('req-open').addEventListener('click', openReq);
    if (el('req-back')) el('req-back').addEventListener('click', function () { show('screen-action'); });
    if (el('req-send')) el('req-send').addEventListener('click', sendReq);
    Array.prototype.forEach.call(document.querySelectorAll('#req-kind [data-kind]'), function (b) {
      b.addEventListener('click', function () { reqKind = b.getAttribute('data-kind'); paintReqKind(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('#req-why [data-why]'), function (b) {
      b.addEventListener('click', function () {
        reqWhy = b.getAttribute('data-why');
        Array.prototype.forEach.call(document.querySelectorAll('#req-why [data-why]'), function (x) {
          x.classList.toggle('is-on', x === b);
        });
      });
    });
    el('cover-clear').addEventListener('click', function () {
      saveCover('').then(function () {
        applyCover(null);
        setMsg(el('cover-msg'), 'اتشالت صورة الغلاف.', 'msg--ok');
      }).catch(function () {
        setMsg(el('cover-msg'), 'تعذّر الحفظ. جرّب تاني.', 'msg--err');
      });
    });
    el('theme-toggle').addEventListener('click', function () {
      var next = themeNow() === 'light' ? 'dark' : 'light';
      setMsg(el('theme-msg'), 'جارٍ الحفظ…');
      saveTheme(next).then(function () {
        applyTheme(next);
        setMsg(el('theme-msg'), 'تم تغيير اللون.', 'msg--ok');
      }).catch(function () { setMsg(el('theme-msg'), 'تعذّر تغيير اللون. جرّب تاني.', 'msg--err'); });
    });
    el('gmodal-close').addEventListener('click', function () { el('gmodal').hidden = true; });
    el('gmodal-backdrop').addEventListener('click', function () { el('gmodal').hidden = true; });
    el('gfile-save').addEventListener('click', saveGuardFile);
    if (el('grace-save')) el('grace-save').addEventListener('click', saveGrace);
    if (el('gfile-del')) el('gfile-del').addEventListener('click', deleteFromFile);
    el('gfile-photo-btn').addEventListener('click', function () { el('gfile-photo-file').click(); });
    el('gfile-photo-file').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (f) uploadGuardPhoto(f);
      ev.target.value = '';
    });
    el('pin-save').addEventListener('click', changePin);

    el('modal-close').addEventListener('click', closeRecord);
    el('modal-backdrop').addEventListener('click', closeRecord);
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeRecord(); });

    el('j-cam').addEventListener('click', function () { el('j-file').click(); });
    el('j-file').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (f) joinPhoto(f);
      ev.target.value = '';
    });
    if (el('j-gal')) el('j-gal').addEventListener('click', function () { el('j-gal-file').click(); });
    if (el('j-gal-file')) el('j-gal-file').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (f) joinPhoto(f);
      ev.target.value = '';
    });
    Array.prototype.forEach.call(document.querySelectorAll('#j-shift .shift-opt'), function (b) {
      b.addEventListener('click', function () {
        jShift = +b.getAttribute('data-shift');
        markShiftPick();
      });
    });
    el('j-send').addEventListener('click', joinSend);
    el('join-done-back').addEventListener('click', function () {
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
      show('screen-list');
    });

    if (location.hash === '#join') { openJoin(); return; }
    if (location.hash === '#admin') tryEnterAdmin();
    else {
      show('screen-list');
      loadGuards().catch(function () {});
      restoreGuard().catch(function () {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
