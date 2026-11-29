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

  var HINT = /describe|prompt|imagine|idea|صِف|صف |وصف|اكتب|فكرة/i;
  function hintOf(el) {
    var h = (el.getAttribute('placeholder') || '') + ' ' + (el.getAttribute('aria-placeholder') || '') + ' ' +
      (el.getAttribute('data-placeholder') || '') + ' ' + (el.getAttribute('aria-label') || '');
    // Rich editors draw their placeholder as a sibling element.
    var p = el.parentElement;
    if (p && h.trim() === '') h += ' ' + (p.textContent || '').slice(0, 80);
    return h;
  }
  function findInput() {
    var el = q(cfg().inputSelector);
    if (el) return el;
    var c = Array.prototype.slice.call(document.querySelectorAll(
      'textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"], input[type="text"], input:not([type])'
    )).filter(visible).filter(function (e) { return e.type !== 'search' && e.type !== 'hidden'; });
    // Editors nested in another editable element: keep the outermost.
    c = c.filter(function (e) { return !c.some(function (o) { return o !== e && o.contains(e); }); });
    var hinted = c.filter(function (e) { return HINT.test(hintOf(e)); });
    var pool = hinted.length ? hinted : c;
    pool.sort(function (a, b) { return area(b) - area(a); });
    return pool[0] || null;
  }

  var SEND_WORDS = /send|submit|generate|create|imagine|make|go\b|إرسال|ارسال|إنشاء|انشاء|توليد|أنشئ/i;
  function enabled(b) { return !b.disabled && b.getAttribute('aria-disabled') !== 'true'; }
  function label(b) {
    return ((b.getAttribute('aria-label') || '') + ' ' + (b.title || '') + ' ' + (b.textContent || '')).trim();
  }
  function isMenuish(b) {
    return b.getAttribute('role') === 'tab' || b.getAttribute('aria-haspopup') ||
      b.hasAttribute('aria-expanded') || b.closest('[role="tablist"]');
  }
  function composerButtons(input) {
    // Walk up from the input until a container holds a few buttons: that is the prompt box.
    var box = input;
    for (var i = 0; i < 7 && box && box.parentElement; i++) {
      box = box.parentElement;
      var bs = Array.prototype.slice.call(box.querySelectorAll('button, [role="button"]')).filter(visible);
      if (bs.length >= 2) return bs;
    }
    return [];
  }
  function findSend(input) {
    var el = q(cfg().sendSelector);
    if (el) return el;
    if (input) {
      var local = composerButtons(input).filter(function (b) { return !isMenuish(b); });
      var lab = local.filter(function (b) { return enabled(b) && (b.type === 'submit' || SEND_WORDS.test(label(b))); });
      if (lab.length) return lab[0];
      // The send button is usually the big icon-only button (an arrow) in the prompt box.
      var icon = local.filter(function (b) { return (b.textContent || '').trim().length <= 1 && b.querySelector('svg, img'); });
      icon.sort(function (a, b) { return area(b) - area(a); });
      if (icon.length) return icon[0];
    }
    var btns = Array.prototype.slice.call(document.querySelectorAll('button, [role="button"]'))
      .filter(visible).filter(enabled).filter(function (b) { return !isMenuish(b); });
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

  function textOf(el) { return el.isContentEditable ? (el.innerText || el.textContent || '') : (el.value || ''); }
  function has(el, text) { return textOf(el).replace(/\s+/g, ' ').indexOf(text.slice(0, 15)) >= 0; }
  function pasteText(el, text) {
    try {
      el.focus();
      var dt = new DataTransfer();
      dt.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch (e) {}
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
    input.scrollIntoView({ block: 'center' });
    input.click();
    setText(input, text);
    if (!has(input, text)) pasteText(input, text);
    if (!has(input, text)) return { ok: false, error: 'text-not-set' };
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

  R.inputHas = function (text) {
    var input = findInput();
    return { has: !!input && has(input, text) };
  };
  R.enter = function () { var i = findInput(); if (i) pressEnter(i); return { ok: !!i }; };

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

  // A text description of the page's prompt box, buttons and media, for the developer.
  // Only structure: tag names, labels, button texts, media addresses (no account data, no cookies).
  R.report = function () {
    var out = [];
    function attrs(e) {
      var a = [];
      ['role', 'aria-label', 'aria-haspopup', 'aria-expanded', 'aria-pressed', 'aria-selected', 'type', 'placeholder',
        'aria-placeholder', 'data-placeholder', 'data-testid', 'contenteditable', 'disabled', 'aria-disabled', 'download']
        .forEach(function (n) { if (e.hasAttribute && e.hasAttribute(n)) a.push(n + '="' + (e.getAttribute(n) || '').slice(0, 40) + '"'); });
      return a.join(' ');
    }
    function line(e) {
      var t = (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
      var r = e.getBoundingClientRect();
      return e.tagName.toLowerCase() + ' ' + attrs(e) + (t ? ' «' + t + '»' : '') + ' @' + Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height);
    }
    function host(u) { try { var x = new URL(u, location.href); return x.protocol + '//' + x.host + x.pathname.slice(0, 40); } catch (e) { return String(u).slice(0, 60); } }
    out.push('URL ' + location.host + location.pathname);
    out.push('VIEW ' + innerWidth + 'x' + innerHeight);
    var input = findInput();
    out.push('\n# INPUT'); out.push(input ? line(input) : 'none');
    if (input) {
      out.push('\n# PROMPT BOX BUTTONS');
      composerButtons(input).slice(0, 25).forEach(function (b) { out.push(line(b)); });
    }
    out.push('\n# SEND PICKED'); var s = findSend(input); out.push(s ? line(s) : 'none');
    out.push('\n# EDITABLES');
    document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"], input').forEach(function (e) {
      if (visible(e)) out.push(line(e));
    });
    out.push('\n# VIDEOS');
    document.querySelectorAll('video').forEach(function (v, i) {
      if (i > 15) return;
      var link = v.closest('a');
      out.push('video src=' + host(v.currentSrc || v.src || (v.querySelector('source') || {}).src || '') +
        ' poster=' + host(v.poster || '') + ' ready=' + v.readyState + ' ' + Math.round(v.getBoundingClientRect().width) + 'w' +
        (link ? ' link=' + host(link.href) : ''));
    });
    out.push('\n# BIG IMAGES');
    document.querySelectorAll('img').forEach(function (im, i) {
      if (i > 40 || im.naturalWidth < 200) return;
      out.push('img ' + host(im.currentSrc || im.src) + ' ' + im.naturalWidth + 'x' + im.naturalHeight);
    });
    out.push('\n# DOWNLOAD-LIKE BUTTONS');
    document.querySelectorAll('button, a, [role="button"], [role="menuitem"]').forEach(function (b) {
      if (/download|تنزيل|تحميل|save|حفظ|more|المزيد/i.test(label(b))) out.push(line(b));
    });
    out.push('\n# OPEN MENUS / DIALOGS');
    document.querySelectorAll('[role="menu"], [role="dialog"], [role="listbox"]').forEach(function (m) {
      if (!visible(m)) return;
      out.push(line(m));
      m.querySelectorAll('[role="menuitem"], [role="option"], button, [role="radio"], [role="switch"]').forEach(function (x, i) { if (i < 30) out.push('  ' + line(x)); });
    });
    return { text: out.join('\n').slice(0, 12000) };
  };

  // ---- Scene linking: last frame of the previous clip becomes the next clip's start frame ----
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function waitFor(fn, ms) {
    var t = Date.now();
    while (Date.now() - t < ms) { var v = fn(); if (v) return v; await sleep(250); }
    return null;
  }
  function byText(re, root) {
    var els = (root || document).querySelectorAll('button, [role="button"], [role="tab"], a, label');
    for (var i = 0; i < els.length; i++) if (visible(els[i]) && re.test(label(els[i]))) return els[i];
    return null;
  }
  function topDialog() {
    var d = Array.prototype.filter.call(document.querySelectorAll('[role="dialog"], [aria-modal="true"]'), visible);
    return d[d.length - 1] || null;
  }
  function dataUrlToFile(dataUrl, name) {
    var parts = dataUrl.split(','), mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
    var bin = atob(parts[1]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name, { type: mime });
  }
  function giveFile(input, file) {
    var dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function hookFilePicker() {
    if (R._hooked) return;
    R._hooked = true;
    var orig = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      // While we have a frame to upload, hand it over instead of opening the phone's file picker.
      if (this.type === 'file' && R._pendingFile) { var f = R._pendingFile; R._pendingFile = null; giveFile(this, f); return; }
      return orig.apply(this, arguments);
    };
  }

  // Reads the last frame of a video in the page (fallback when the app has no downloaded file).
  R.lastFrame = function (url) {
    R._frame = null; R._frameErr = null;
    fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
      var u = URL.createObjectURL(b), v = document.createElement('video');
      v.muted = true; v.preload = 'auto'; v.playsInline = true;
      v.addEventListener('loadedmetadata', function () { v.currentTime = Math.max(0, (v.duration || 0) - 0.15); }, { once: true });
      v.addEventListener('seeked', function () {
        try {
          var c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0);
          R._frame = c.toDataURL('image/jpeg', 0.92);
        } catch (e) { R._frameErr = String(e); }
        URL.revokeObjectURL(u);
      }, { once: true });
      v.addEventListener('error', function () { R._frameErr = 'video error'; }, { once: true });
      v.src = u;
    }).catch(function (e) { R._frameErr = String(e); });
    return { ok: true };
  };
  R.frameState = function () { return { ready: !!R._frame, error: R._frameErr }; };
  R.takeFrame = function () { var f = R._frame; R._frame = null; return { frame: f || '' }; };

  var RE_TOGGLE = /start,?\s*end frame|إطار البداية والنهاية|الإطار الافتتاحي والختامي/i;
  var RE_ADD_START = /add start frame|إضافة إطار البداية|إضافة الإطار الافتتاحي|إطار البداية/i;
  var RE_UPLOAD = /upload|تحميل|رفع/i;
  var RE_ADD_TO_VIDEO = /add to video|إضافة إلى الفيديو/i;

  var RE_INGREDIENTS = /المكونات|ingredients/i;
  var RE_KIND = {
    character: /الشخصية|character/i,
    style: /النمط|style/i,
    scene: /المشهد|scene/i,
  };
  var RE_ADD_TO_PROMPT = /add to prompt|إضافة إلى الأمر/i;

  // In an open upload window: press upload, hand over the file, wait, then press the confirm button.
  async function uploadInDialog(file, confirmRe) {
    hookFilePicker();
    R._pendingFile = file;
    var dlg = await waitFor(topDialog, 5000);
    if (!dlg) throw 'window did not open';
    var up = await waitFor(function () { return byText(RE_UPLOAD, dlg); }, 4000);
    if (!up) throw 'no upload button';
    tap(up);
    await sleep(1500);
    if (R._pendingFile) {
      // The site did not call input.click(): put the file into its file field directly.
      var inputs = document.querySelectorAll('input[type="file"]');
      var inp = inputs[inputs.length - 1];
      if (!inp) throw 'no file field';
      var f = R._pendingFile; R._pendingFile = null;
      giveFile(inp, f);
    }
    // Wait for the confirm button to become active (upload finished); select the image if needed.
    var t0 = Date.now(), clickedThumb = false;
    while (Date.now() - t0 < 45000) {
      var d = topDialog();
      if (!d) return; // the window closed by itself: added
      var btn = byText(confirmRe, d);
      if (btn && enabled(btn)) { tap(btn); await sleep(1200); break; }
      if (!clickedThumb && Date.now() - t0 > 6000) {
        var imgs = Array.prototype.filter.call(d.querySelectorAll('img'), visible);
        if (imgs.length) { tap(imgs[0]); clickedThumb = true; }
      }
      await sleep(500);
    }
    if (topDialog()) throw 'window still open';
  }

  function runTask(fn) {
    R._sf = 'working';
    fn().then(function () { R._sf = 'done'; }, function (e) { R._pendingFile = null; R._sf = 'error: ' + e; });
    return { ok: true };
  }

  // Opens "Add start frame", uploads the image and confirms. Progress is read with sfState().
  R.setStartFrame = function (dataUrl) {
    return runTask(async function () {
      var add = byText(RE_ADD_START);
      if (!add) {
        var tog = byText(RE_TOGGLE);
        if (tog) { tap(tog); await sleep(800); }
        add = await waitFor(function () { return byText(RE_ADD_START); }, 4000);
      }
      if (!add) throw 'no "Add start frame" button';
      tap(add);
      await uploadInDialog(dataUrlToFile(dataUrl, 'rafelo-start-frame.jpg'), RE_ADD_TO_VIDEO);
    });
  };

  // Adds an ingredient picture: kind = character | style | scene.
  R.addIngredient = function (kind, dataUrl) {
    return runTask(async function () {
      var open = byText(RE_INGREDIENTS);
      if (!open) throw 'no ingredients button';
      tap(open);
      var item = await waitFor(function () {
        var els = document.querySelectorAll('[role="menuitem"], [role="option"], button, [role="button"], li');
        for (var i = 0; i < els.length; i++) {
          var e = els[i];
          if (visible(e) && RE_KIND[kind].test(label(e)) && label(e).length < 30 && !RE_INGREDIENTS.test(label(e))) return e;
        }
        return null;
      }, 4000);
      if (!item) throw 'no "' + kind + '" item in ingredients menu';
      tap(item);
      await uploadInDialog(dataUrlToFile(dataUrl, 'rafelo-' + kind + '.jpg'), RE_ADD_TO_PROMPT);
    });
  };
  // ---- Result rows on the project page ----
  // Each result is a row with up to 4 videos, the prompt text and a "نسخ الأمر" (copy prompt) button.
  var RE_COPY = /نسخ الأمر|copy prompt/i;
  var RE_FAILED = /couldn.?t generate|generation failed|generation timed out|تعذّر|تعذر|فشل/i;
  function norm(t) { return (t || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function copyButtons(root) {
    return Array.prototype.filter.call((root || document).querySelectorAll('button, [role="button"]'),
      function (b) { return RE_COPY.test(label(b)); });
  }
  function resultRows() {
    var rows = [];
    copyButtons().forEach(function (b) {
      // Grow from the button to the largest box that still holds only this one copy button.
      var g = b;
      while (g.parentElement && g.parentElement !== document.body && copyButtons(g.parentElement).length === 1) g = g.parentElement;
      if (rows.indexOf(g) < 0) rows.push(g);
    });
    return rows; // document order: newest first on vibes.ai
  }
  function rowInfo(g) {
    var vids = [];
    g.querySelectorAll('video').forEach(function (v) {
      var src = v.currentSrc || v.src || ((v.querySelector('source') || {}).src || '');
      if (/^https?:/.test(src) && vids.indexOf(src) < 0) vids.push(src);
    });
    var text = norm(g.textContent);
    return { videos: vids, failed: RE_FAILED.test(text) && vids.length === 0, text: text.slice(0, 160) };
  }
  // key: start of our prompt. Returns all rows plus the rows whose text contains the key.
  R.rows = function (key) {
    var k = norm(key), rows = resultRows();
    var matched = [];
    rows.forEach(function (g) { if (k && norm(g.textContent).indexOf(k) >= 0) matched.push(rowInfo(g)); });
    var top = rows.length ? rowInfo(rows[0]) : null;
    return { total: rows.length, matched: matched, top: top };
  };

  // ---- Manual extend: open a video, type what happens next, send, come back ----
  var RE_MANUAL_EXTEND = /manual extend|تمديد يدوي/i;
  var RE_EXTEND = /^\s*(extend|تمديد)\s*$/i;
  var RE_EXTEND_HINT = /extend|تمديد/i;
  var RE_BACK = /^(back|go back|رجوع|العودة|عودة|السابق)$/i;

  function findExtendInput() {
    var c = Array.prototype.filter.call(document.querySelectorAll(
      'textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]'), visible);
    for (var i = 0; i < c.length; i++) if (RE_EXTEND_HINT.test(hintOf(c[i]))) return c[i];
    return null;
  }
  function onProjectPage() {
    var i = findInput();
    return !!i && /صِف|صف|describe a video|describe an image/i.test(hintOf(i));
  }

  R.openVideo = function (url) {
    return runTask(async function () {
      var v = null;
      document.querySelectorAll('video').forEach(function (x) {
        if (!v && (x.currentSrc === url || x.src === url)) v = x;
      });
      if (!v) throw 'video not found on page';
      v.scrollIntoView({ block: 'center' });
      await sleep(400);
      tap(v.closest('a, button, [role="button"]') || v.parentElement || v);
      // Tapping a video opens either the extend box directly, or the video screen with "Manual extend".
      var found = await waitFor(function () { return findExtendInput() || byText(RE_MANUAL_EXTEND); }, 15000);
      if (!found) {
        var sec = byText(RE_EXTEND);
        if (sec) { tap(sec); found = await waitFor(function () { return findExtendInput() || byText(RE_MANUAL_EXTEND); }, 4000); }
      }
      if (!found) throw 'neither the extend box nor "Manual extend" appeared';
    });
  };

  R.manualExtend = function (text) {
    return runTask(async function () {
      var input = findExtendInput();
      if (!input) {
        var btn = byText(RE_MANUAL_EXTEND);
        if (!btn) throw 'no extend box and no "Manual extend" button';
        tap(btn);
        input = await waitFor(findExtendInput, 10000);
      }
      if (!input) throw 'no extend text box';
      input.click();
      setText(input, text);
      if (!has(input, text)) pasteText(input, text);
      if (!has(input, text)) throw 'could not type the extend text';
      await sleep(600);
      // Send: the arrow button next to the box, or Enter.
      var send = composerButtons(input).filter(function (b) {
        return enabled(b) && !isMenuish(b) && (b.textContent || '').trim().length <= 1 && b.querySelector('svg, img');
      })[0];
      if (send) tap(send); else pressEnter(input);
      var accepted = await waitFor(function () { var x = findExtendInput(); return !x || !has(x, text); }, 12000);
      if (!accepted) { pressEnter(input); accepted = await waitFor(function () { var x = findExtendInput(); return !x || !has(x, text); }, 6000); }
      if (!accepted) throw 'extend was not accepted';
      await sleep(1500);
      // Back to the project page: close a window that stayed open, then go back if needed.
      var dlgLeft = topDialog();
      if (dlgLeft && !onProjectPage()) {
        var x = Array.prototype.filter.call(dlgLeft.querySelectorAll('button, [role="button"]'), function (b) {
          return visible(b) && (/close|إغلاق/i.test(b.getAttribute('aria-label') || '') || /^\s*[×✕x]\s*$/i.test(b.textContent || ''));
        })[0];
        if (x) { tap(x); await sleep(1000); }
      }
      if (!onProjectPage()) {
        var close = Array.prototype.filter.call(document.querySelectorAll('button, [role="button"], a'), function (b) {
          return visible(b) && RE_BACK.test((b.getAttribute('aria-label') || '').trim());
        })[0];
        if (close) tap(close); else history.back();
        if (!(await waitFor(onProjectPage, 8000))) { history.back(); await waitFor(onProjectPage, 8000); }
      }
      if (!onProjectPage()) throw 'could not return to the project page';
    });
  };

  R.toProject = function () {
    return runTask(async function () {
      if (onProjectPage()) return;
      var dlg = topDialog();
      if (dlg) { var x = byText(/close|إغلاق|×/i, dlg); if (x) { tap(x); await sleep(800); } }
      if (!onProjectPage()) history.back();
      if (!(await waitFor(onProjectPage, 8000))) throw 'not on the project page';
    });
  };

  R.sfState = function () { return { state: R._sf || '' }; };

  R.test = function () {
    var input = findInput();
    var btn = findSend(input);
    [input, btn].forEach(function (x, i) {
      if (!x) return;
      x.style.outline = '3px solid ' + (i ? '#FF4D8D' : '#00E5A0');
      setTimeout(function () { x.style.outline = ''; }, 2500);
    });
    function desc(e) {
      if (!e) return '-';
      var t = e.tagName.toLowerCase();
      var l = (e.getAttribute('aria-label') || e.getAttribute('placeholder') || hintOf(e) || e.textContent || '').trim();
      return t + ' «' + l.slice(0, 40) + '»';
    }
    return { input: !!input, send: !!btn, media: mediaList().length, busy: busy(), inputDesc: desc(input), sendDesc: desc(btn) };
  };
})();
