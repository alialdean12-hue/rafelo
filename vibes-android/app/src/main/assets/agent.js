// Rafelo Vibes page agent. Injected into vibes.ai by the app.
// The app keeps the queue; this script only types, clicks and reports what it sees.
(function () {
  if (window.__rafelo) return;
  var R = (window.__rafelo = {});

  function cfg() {
    try { return JSON.parse(RafeloBridge.config()); } catch (e) { return {}; }
  }
  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    var s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  }
  function q(sel) {
    if (!sel) return null;
    try {
      var all = document.querySelectorAll(sel);
      for (var i = 0; i < all.length; i++) if (visible(all[i])) return all[i];
    } catch (e) {}
    return null;
  }
  function area(e) { var r = e.getBoundingClientRect(); return r.width * r.height; }
  function center(e) { var r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }
  function dist(a, b) { var p = center(a), o = center(b); return Math.hypot(p[0] - o[0], p[1] - o[1]); }

  function findInput() {
    var el = q(cfg().inputSelector);
    if (el) return el;
    var c = Array.prototype.slice.call(document.querySelectorAll(
      'textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"], input[type="text"], input:not([type])'
    )).filter(visible);
    c.sort(function (a, b) { return area(b) - area(a); });
    return c[0] || null;
  }

  var SEND_WORDS = /send|submit|generate|create|imagine|make|go\b|إرسال|ارسال|إنشاء|انشاء|توليد|أنشئ/i;
  function enabled(b) { return !b.disabled && b.getAttribute('aria-disabled') !== 'true'; }
  function label(b) {
    return ((b.getAttribute('aria-label') || '') + ' ' + (b.title || '') + ' ' + (b.textContent || '')).trim();
  }
  function findSend(input) {
    var el = q(cfg().sendSelector);
    if (el) return el;
    var btns = Array.prototype.slice.call(document.querySelectorAll('button, [role="button"]'))
      .filter(visible).filter(enabled);
    var named = btns.filter(function (b) { return SEND_WORDS.test(label(b)); });
    if (input) {
      if (named.length) { named.sort(function (a, b) { return dist(a, input) - dist(b, input); }); return named[0]; }
      var form = input.closest('form');
      if (form) {
        var s = form.querySelector('button[type="submit"]');
        if (s && visible(s)) return s;
      }
    }
    return named[0] || null;
  }

  function setText(el, text) {
    el.focus();
    if (el.isContentEditable) {
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      var ok = document.execCommand('insertText', false, text);
      if (!ok || (el.textContent || '').indexOf(text.slice(0, 12)) < 0) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      }
    } else {
      var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      if (el.select) el.select();
      var ok2 = document.execCommand('insertText', false, text);
      if (!ok2 || el.value !== text) {
        setter.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  }
  function pressEnter(el) {
    ['keydown', 'keypress', 'keyup'].forEach(function (t) {
      el.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    });
  }
  function tap(el) {
    el.scrollIntoView({ block: 'center' });
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(function (t) {
      var E = t.indexOf('pointer') === 0 ? PointerEvent : MouseEvent;
      el.dispatchEvent(new E(t, { bubbles: true, cancelable: true, view: window }));
    });
    el.click();
  }

  function mediaList() {
    var min = cfg().minMediaSize || 256;
    var out = [], seen = {};
    function add(url, type) {
      if (!url || url.indexOf('data:') === 0 || seen[url]) return;
      seen[url] = 1; out.push({ url: url, type: type });
    }
    document.querySelectorAll('video').forEach(function (v) {
      var s = v.currentSrc || v.src;
      if (!s) { var so = v.querySelector('source'); s = so && so.src; }
      add(s, 'video');
    });
    document.querySelectorAll('img').forEach(function (i) {
      if ((i.naturalWidth || 0) >= min && (i.naturalHeight || 0) >= min) add(i.currentSrc || i.src, 'image');
    });
    return out;
  }
  function busy() {
    var sel = cfg().busySelector;
    if (sel && q(sel)) return true;
    var b = document.querySelectorAll('[role="progressbar"], [aria-busy="true"]');
    for (var i = 0; i < b.length; i++) if (visible(b[i])) return true;
    return false;
  }

  // ---- API used by the app (return plain objects; WebView serialises them) ----
  R.ping = function () { return { ok: true, url: location.href }; };

  R.snapshot = function () { return mediaList().map(function (m) { return m.url; }); };

  R.state = function () { return { busy: busy(), media: mediaList(), url: location.href }; };

  R.submit = function (text, useEnter) {
    var input = findInput();
    if (!input) return { ok: false, error: 'no-input' };
    setText(input, text);
    if (useEnter) { pressEnter(input); return { ok: true, via: 'enter' }; }
    var btn = findSend(input);
    if (!btn) { pressEnter(input); return { ok: true, via: 'enter-fallback' }; }
    // Some sites enable the button a moment after input; the app waits before calling send().
    R._pendingButton = btn;
    return { ok: true, via: 'button-pending' };
  };
  R.send = function () {
    var input = findInput();
    var btn = findSend(input) || R._pendingButton;
    if (!btn) { if (input) pressEnter(input); return { ok: !!input, via: 'enter' }; }
    tap(btn);
    return { ok: true, via: 'button' };
  };

  // Download a blob: URL by reading it in the page and handing it to the app.
  R.fetchBlob = function (url, id) {
    fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
      var fr = new FileReader();
      fr.onload = function () { RafeloBridge.blobData(id, fr.result, b.type || ''); };
      fr.onerror = function () { RafeloBridge.blobData(id, '', ''); };
      fr.readAsDataURL(b);
    }).catch(function () { RafeloBridge.blobData(id, '', ''); });
    return { ok: true };
  };

  // ---- Picker: the user taps an element and we remember a CSS selector for it ----
  function cssPath(el) {
    var attrs = ['data-testid', 'aria-label', 'placeholder', 'name'];
    for (var i = 0; i < attrs.length; i++) {
      var v = el.getAttribute(attrs[i]);
      if (v) {
        var s = el.tagName.toLowerCase() + '[' + attrs[i] + '="' + v.replace(/"/g, '\\"') + '"]';
        try { if (document.querySelectorAll(s).length === 1) return s; } catch (e) {}
      }
    }
    if (el.id) {
      var idSel = '#' + CSS.escape(el.id);
      if (document.querySelectorAll(idSel).length === 1) return idSel;
    }
    var parts = [], e = el;
    while (e && e.nodeType === 1 && e !== document.body && parts.length < 10) {
      var p = e.tagName.toLowerCase(), par = e.parentElement;
      if (par) {
        var sib = Array.prototype.filter.call(par.children, function (x) { return x.tagName === e.tagName; });
        if (sib.length > 1) p += ':nth-of-type(' + (sib.indexOf(e) + 1) + ')';
      }
      parts.unshift(p);
      var sel = parts.join(' > ');
      if (document.querySelectorAll(sel).length === 1) return sel;
      e = par;
    }
    return parts.join(' > ');
  }

  R.pick = function (kind, bannerText) {
    R.cancelPick();
    var banner = document.createElement('div');
    banner.id = '__rafelo_banner';
    banner.textContent = bannerText;
    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#6C3BFF;color:#fff;' +
      'font:600 15px sans-serif;padding:12px;text-align:center;direction:rtl;';
    document.documentElement.appendChild(banner);
    var block = function (ev) { ev.stopPropagation(); };
    var onClick = function (ev) {
      ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
      var t = ev.target;
      if (t === banner) { R.cancelPick(); RafeloBridge.picked(kind, ''); return; }
      if (kind === 'input') t = t.closest('textarea, [contenteditable], [role="textbox"], input') || t;
      if (kind === 'send') t = t.closest('button, [role="button"], a') || t;
      var sel = cssPath(t);
      t.style.outline = '3px solid #00E5A0';
      setTimeout(function () { t.style.outline = ''; }, 1500);
      R.cancelPick();
      RafeloBridge.picked(kind, sel);
    };
    R._pick = { onClick: onClick, block: block };
    window.addEventListener('click', onClick, true);
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(function (t) { window.addEventListener(t, block, true); });
    return { ok: true };
  };
  R.cancelPick = function () {
    var b = document.getElementById('__rafelo_banner');
    if (b) b.remove();
    if (R._pick) {
      window.removeEventListener('click', R._pick.onClick, true);
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(function (t) { window.removeEventListener(t, R._pick.block, true); });
      R._pick = null;
    }
    return { ok: true };
  };

  R.test = function () {
    var input = findInput();
    var btn = findSend(input);
    [input, btn].forEach(function (x, i) {
      if (!x) return;
      x.style.outline = '3px solid ' + (i ? '#FF4D8D' : '#00E5A0');
      setTimeout(function () { x.style.outline = ''; }, 2500);
    });
    return { input: !!input, send: !!btn, media: mediaList().length, busy: busy() };
  };
})();
