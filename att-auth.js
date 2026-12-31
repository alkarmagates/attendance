/* Alkarma attendance — sign-in hardening.
   Loaded before the app so it can shape how the manager signs in:
   - the session lives in this tab only (closing the page ends it),
   - 30 minutes without use ends the session,
   - wrong PINs are counted in the database and the account locks for a while,
   - the manager can change their own PIN from inside the app.
   The app itself is untouched. */
(function () {
  'use strict';

  var SESSION_KEY = 'att-session';
  var EMAIL_KEY = 'att-email';
  var OWNER_EMAIL = 'alkarmagates1@gmail.com';
  var IDLE_MINUTES = 30;
  var SB = 'https://jrcjlpmwfuvovxphlvp.supabase.co'; /* replaced below */

  SB = 'https://jrcjlpmwfufwovxphlvp.supabase.co';
  var KEY = 'sb_publishable_RpiqGg3IxSui9UuoExQQ_g_T1DIGWcd';

  /* 1. The saved login stops surviving the page. */
  var setItem = Storage.prototype.setItem;
  var getItem = Storage.prototype.getItem;
  var removeItem = Storage.prototype.removeItem;
  Storage.prototype.setItem = function (k, v) {
    if (this === window.localStorage && (k === SESSION_KEY || k === EMAIL_KEY)) return window.sessionStorage.setItem(k, v);
    return setItem.call(this, k, v);
  };
  Storage.prototype.getItem = function (k) {
    if (this === window.localStorage && (k === SESSION_KEY || k === EMAIL_KEY)) return window.sessionStorage.getItem(k);
    return getItem.call(this, k);
  };
  Storage.prototype.removeItem = function (k) {
    if (this === window.localStorage && (k === SESSION_KEY || k === EMAIL_KEY)) {
      window.sessionStorage.removeItem(k);
      return removeItem.call(this, k);
    }
    return removeItem.call(this, k);
  };
  try { window.localStorage.removeItem(SESSION_KEY); window.localStorage.removeItem(EMAIL_KEY); } catch (e) {}

  function sessionToken() {
    try {
      var raw = window.sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      return (s && (s.access_token || (s.session && s.session.access_token))) || null;
    } catch (e) { return null; }
  }
  function signedIn() { return !!sessionToken(); }

  /* 2. Leaving the page open and unused ends the session. */
  var last = Date.now();
  function touch() { last = Date.now(); }
  ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'].forEach(function (ev) {
    window.addEventListener(ev, touch, { passive: true });
  });
  setInterval(function () {
    if (!signedIn()) return;
    if (Date.now() - last < IDLE_MINUTES * 60000) return;
    try { window.sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    location.reload();
  }, 30000);

  /* 3. The email field starts empty: everyone types their own address.
     Only the app's own prefill is cleared, and only while nobody is typing,
     so whatever the person types stays exactly as typed and the server
     decides whether that account belongs here. */
  function clearPrefill() {
    var mail = document.getElementById('login-email');
    var scr = document.getElementById('screen-login');
    if (!mail || !scr || scr.hidden) return;
    if (document.activeElement === mail) return;
    var stored = '';
    try { stored = window.sessionStorage.getItem(EMAIL_KEY) || ''; } catch (e) {}
    var v = mail.value;
    if (v && (v === OWNER_EMAIL || v === stored)) mail.value = '';
  }

  document.addEventListener('DOMContentLoaded', function () {
    var mail = document.getElementById('login-email');
    if (mail) mail.setAttribute('placeholder', 'بريدك الإلكتروني');
    var pin = document.getElementById('login-pin');
    if (pin) pin.setAttribute('placeholder', '••••••');

    var scr = document.getElementById('screen-login');
    if (scr) {
      var run = function () {
        [0, 60, 200, 600].forEach(function (ms) { setTimeout(clearPrefill, ms); });
      };
      new MutationObserver(function () { if (!scr.hidden) run(); })
        .observe(scr, { attributes: true, attributeFilter: ['hidden'] });
      if (!scr.hidden) run();
    }
    addChangePinButton();
  });

  /* 4. Wrong PINs are counted in the database, so the lock holds on every
     device and every tab. The check runs before the app asks Supabase. */
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/auth/v1/token?grant_type=password') !== -1 && init && init.body) {
      var body = null;
      try { body = JSON.parse(init.body); } catch (e) {}
      if (body && body.email && body.password) {
        try { window.sessionStorage.setItem('att-session-email', body.email); } catch (e) {}
        return guard(body.email, body.password).then(function (gate) {
          if (gate && gate.locked) {
            var mins = Math.max(1, Math.ceil((gate.seconds_left || 0) / 60));
            announce('الحساب مقفول مؤقتًا بعد محاولات غلط كتير. جرّب تاني بعد ' + mins + ' دقيقة.');
            return fake(429, { error: 'locked', message: 'locked:' + mins });
          }
          if (gate && gate.ok === false && typeof gate.left === 'number') {
            announce('البريد أو الرقم مش صح. فاضل ' + gate.left + ' محاولة قبل ما الحساب يتقفل ربع ساعة.');
            return fake(401, { error: 'invalid_credentials', message: 'wrong_pin', left: gate.left });
          }
          return realFetch(input, init);
        });
      }
    }
    return realFetch(input, init);
  };

  function announce(text) {
    [250, 1200, 2600].forEach(function (ms) {
      setTimeout(function () {
        var el = document.getElementById('login-msg');
        var scr = document.getElementById('screen-login');
        if (!el || !scr || scr.hidden) return;
        el.textContent = text;
      }, ms);
    });
  }

  function fake(status, payload) {
    return Promise.resolve(new Response(JSON.stringify(payload), {
      status: status,
      headers: { 'Content-Type': 'application/json' }
    }));
  }

  function guard(email, pin) {
    return realFetch(SB + '/rest/v1/rpc/villa_login', {
      method: 'POST',
      headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_email: email, p_pin: pin })
    }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }

  /* 5. Change my own PIN, from inside the app, for the signed-in account only. */
  function addChangePinButton() {
    var host = document.getElementById('screen-home') || document.body;
    if (document.getElementById('att-change-pin')) return;
    var btn = document.createElement('button');
    btn.id = 'att-change-pin';
    btn.type = 'button';
    btn.textContent = 'تغيير الرقم السري';
    btn.style.cssText = 'position:fixed;bottom:14px;inset-inline-start:14px;z-index:9000;' +
      'padding:9px 14px;border-radius:999px;border:1px solid #c9a86a;background:#0a1018;' +
      'color:#f2e7cf;font:600 12px/1.2 system-ui,sans-serif;display:none';
    document.body.appendChild(btn);

    var box = document.createElement('div');
    box.id = 'att-change-pin-box';
    box.style.cssText = 'position:fixed;inset:0;z-index:9500;background:rgba(6,10,14,.72);' +
      'display:none;align-items:center;justify-content:center;padding:18px';
    box.innerHTML =
      '<div style="background:#0d141a;color:#edf0ea;border:1px solid #22303a;border-radius:14px;' +
      'padding:18px;width:100%;max-width:340px;font:14px/1.7 system-ui,sans-serif">' +
        '<h3 style="margin:0 0 12px;font-size:16px">تغيير الرقم السري</h3>' +
        '<label style="display:block;margin-bottom:10px">الرقم الحالي' +
          '<input id="cp-cur" type="password" inputmode="numeric" maxlength="6" dir="ltr" ' +
          'style="width:100%;margin-top:4px;padding:10px;border-radius:9px;border:1px solid #22303a;background:#0a1014;color:#edf0ea"></label>' +
        '<label style="display:block;margin-bottom:10px">الرقم الجديد' +
          '<input id="cp-new" type="password" inputmode="numeric" maxlength="6" dir="ltr" ' +
          'style="width:100%;margin-top:4px;padding:10px;border-radius:9px;border:1px solid #22303a;background:#0a1014;color:#edf0ea"></label>' +
        '<label style="display:block;margin-bottom:14px">تأكيد الرقم الجديد' +
          '<input id="cp-new2" type="password" inputmode="numeric" maxlength="6" dir="ltr" ' +
          'style="width:100%;margin-top:4px;padding:10px;border-radius:9px;border:1px solid #22303a;background:#0a1014;color:#edf0ea"></label>' +
        '<p id="cp-msg" style="margin:0 0 12px;color:#e0b46a;min-height:18px"></p>' +
        '<div style="display:flex;gap:8px">' +
          '<button id="cp-save" type="button" style="flex:1;padding:10px;border-radius:9px;border:0;background:#c9a86a;color:#0a1018;font-weight:700">حفظ</button>' +
          '<button id="cp-cancel" type="button" style="flex:1;padding:10px;border-radius:9px;border:1px solid #22303a;background:transparent;color:#edf0ea">إلغاء</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(box);

    function show() {
      if (!signedIn()) return;
      document.getElementById('cp-msg').textContent = '';
      ['cp-cur', 'cp-new', 'cp-new2'].forEach(function (id) { document.getElementById(id).value = ''; });
      box.style.display = 'flex';
    }
    function hide() { box.style.display = 'none'; }

    btn.addEventListener('click', show);
    document.getElementById('cp-cancel').addEventListener('click', hide);
    box.addEventListener('click', function (e) { if (e.target === box) hide(); });
    document.getElementById('cp-save').addEventListener('click', function () {
      var cur = (document.getElementById('cp-cur').value || '').trim();
      var nw = (document.getElementById('cp-new').value || '').trim();
      var nw2 = (document.getElementById('cp-new2').value || '').trim();
      var msg = document.getElementById('cp-msg');
      if (!/^[0-9]{6}$/.test(cur) || !/^[0-9]{6}$/.test(nw)) { msg.textContent = 'الرقم لازم 6 أرقام.'; return; }
      if (nw !== nw2) { msg.textContent = 'الرقم الجديد والتأكيد مش زي بعض.'; return; }
      if (nw === cur) { msg.textContent = 'اختار رقماً جديداً.'; return; }
      var token = sessionToken();
      if (!token) { msg.textContent = 'لازم تدخل الأول.'; return; }
      msg.textContent = 'جارٍ الحفظ…';
      /* The current PIN has to be right, and it goes through the same counter. */
      guard(emailOf(), cur).then(function (gate) {
        if (gate && gate.locked) throw new Error('locked:' + Math.max(1, Math.ceil((gate.seconds_left || 0) / 60)));
        if (!gate || gate.ok !== true) throw new Error('wrong');
        return realFetch(SB + '/auth/v1/user', {
          method: 'PUT',
          headers: { apikey: KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: nw })
        });
      }).then(function (r) {
        if (!r.ok) throw new Error('rejected');
        msg.textContent = 'تم تغيير الرقم السري.';
        setTimeout(hide, 1400);
      }).catch(function (e) {
        var t = String(e && e.message || '');
        if (t.indexOf('locked:') === 0) msg.textContent = 'الحساب مقفول مؤقتًا. جرّب بعد ' + t.split(':')[1] + ' دقيقة.';
        else if (t === 'wrong') msg.textContent = 'الرقم الحالي مش صح.';
        else msg.textContent = 'تعذّر التغيير، جرّب تاني.';
      });
    });

    function emailOf() {
      try {
        var own = window.sessionStorage.getItem('att-session-email');
        if (own) return own;
        var raw = window.sessionStorage.getItem(SESSION_KEY);
        var s = JSON.parse(raw || '{}');
        return (s && s.email) || (s && s.user && s.user.email) || '';
      } catch (e) { return ''; }
    }

    setInterval(function () { btn.style.display = signedIn() ? 'block' : 'none'; }, 1500);
  }
})();
