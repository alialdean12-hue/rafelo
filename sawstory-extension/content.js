// SawStory engine: runs inside vibes.ai. It types prompts, waits for each result row,
// downloads the videos and (optionally) continues the film with Manual extend.
// The queue lives in chrome.storage, so it resumes if the page reloads.
(function () {
  if (window.__sawstory) return;
  window.__sawstory = true;

  // ------------------------------------------------------------------ DOM helpers
  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    var s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  }
  function area(e) { var r = e.getBoundingClientRect(); return r.width * r.height; }
  function label(b) {
    return ((b.getAttribute('aria-label') || '') + ' ' + (b.title || '') + ' ' + (b.textContent || '')).trim();
  }
  function enabled(b) { return !b.disabled && b.getAttribute('aria-disabled') !== 'true'; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function waitFor(fn, ms) {
    var t = Date.now();
    while (Date.now() - t < ms) { var v = fn(); if (v) return v; await sleep(250); }
    return null;
  }
  function norm(t) { return (t || '').replace(/\s+/g, ' ').trim().toLowerCase(); }

  function hintOf(el) {
    var h = (el.getAttribute('placeholder') || '') + ' ' + (el.getAttribute('aria-placeholder') || '') + ' ' +
      (el.getAttribute('data-placeholder') || '') + ' ' + (el.getAttribute('aria-label') || '');
    var p = el.parentElement;
    if (p && h.trim() === '') h += ' ' + (p.textContent || '').slice(0, 80);
    return h;
  }
  function editables() {
    var c = Array.prototype.filter.call(document.querySelectorAll(
      'textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]'), visible);
    return c.filter(function (e) { return !c.some(function (o) { return o !== e && o.contains(e); }); });
  }
  var RE_MAIN_HINT = /صِف|صف |describe a video|describe an image|describe a/i;
  var RE_EXTEND_HINT = /extend|تمديد/i;
  /** The main prompt box ("صِف فيديو..."), never the extend box. */
  function findInput() {
    var c = editables().filter(function (e) { return !RE_EXTEND_HINT.test(hintOf(e)); });
    var hinted = c.filter(function (e) { return RE_MAIN_HINT.test(hintOf(e)); });
    var pool = hinted.length ? hinted : c;
    pool.sort(function (a, b) { return area(b) - area(a); });
    return pool[0] || null;
  }
  function findExtendInput() {
    var c = editables();
    for (var i = 0; i < c.length; i++) if (RE_EXTEND_HINT.test(hintOf(c[i]))) return c[i];
    return null;
  }
  function isMenuish(b) {
    return b.getAttribute('role') === 'tab' || b.getAttribute('aria-haspopup') ||
      b.hasAttribute('aria-expanded') || b.closest('[role="tablist"]');
  }
  function boxButtons(input) {
    var box = input;
    for (var i = 0; i < 7 && box && box.parentElement; i++) {
      box = box.parentElement;
      var bs = Array.prototype.filter.call(box.querySelectorAll('button, [role="button"]'), visible);
      if (bs.length >= 1) return bs;
    }
    return [];
  }
  var RE_SEND = /^(إنشاء|create|generate|send|submit|إرسال)$/i;
  /** The send button inside the same box: labelled "إنشاء" on vibes.ai, else the icon-only arrow. */
  function findSend(input) {
    var local = boxButtons(input).filter(function (b) { return !isMenuish(b); });
    var lab = local.filter(function (b) { return RE_SEND.test((b.getAttribute('aria-label') || '').trim()); });
    if (lab.length) return lab[0];
    var icon = local.filter(function (b) { return (b.textContent || '').trim().length <= 1 && b.querySelector('svg, img'); });
    icon.sort(function (a, b) { return area(b) - area(a); });
    return icon[0] || null;
  }
  function textOf(el) { return el.isContentEditable ? (el.innerText || el.textContent || '') : (el.value || ''); }
  function has(el, text) { return norm(textOf(el)).indexOf(norm(text).slice(0, 15)) >= 0; }
  function setText(el, text) {
    el.focus();
    if (el.isContentEditable) {
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      var ok = document.execCommand('insertText', false, text);
      if (!ok || !has(el, text)) {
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
      }
    }
  }
  function pasteText(el, text) {
    try {
      el.focus();
      var dt = new DataTransfer();
      dt.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch (e) {}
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
  function topDialog() {
    var d = Array.prototype.filter.call(document.querySelectorAll('[role="dialog"], [aria-modal="true"]'), visible);
    return d[d.length - 1] || null;
  }
  function onProjectPage() { return !!findInput() && !findExtendInput(); }

  // ------------------------------------------------------------------ result rows
  // Each result is a row: up to 4 videos, the prompt text and a "نسخ الأمر" (copy prompt) button.
  var RE_COPY = /نسخ الأمر|copy prompt/i;
  var RE_FAILED = /couldn.?t generate|generation failed|generation timed out|تعذّر|تعذر|فشل/i;
  function copyButtons(root) {
    return Array.prototype.filter.call((root || document).querySelectorAll('button, [role="button"]'),
      function (b) { return RE_COPY.test(label(b)); });
  }
  function resultRows() {
    var rows = [];
    copyButtons().forEach(function (b) {
      var g = b;
      while (g.parentElement && g.parentElement !== document.body && copyButtons(g.parentElement).length === 1) g = g.parentElement;
      if (rows.indexOf(g) < 0) rows.push(g);
    });
    return rows; // newest first on vibes.ai
  }
  function rowVideos(g) {
    var out = [];
    g.querySelectorAll('video').forEach(function (v) {
      var src = v.currentSrc || v.src || ((v.querySelector('source') || {}).src || '');
      if (/^https?:/.test(src) && out.indexOf(src) < 0) out.push(src);
    });
    return out;
  }
  function rowsState(key) {
    var k = norm(key), rows = resultRows(), matched = 0;
    rows.forEach(function (g) { if (k && norm(g.textContent).indexOf(k) >= 0) matched++; });
    var top = rows[0];
    return {
      total: rows.length,
      matched: matched,
      topText: top ? norm(top.textContent).slice(0, 200) : '',
      topVideos: top ? rowVideos(top) : [],
      topFailed: top ? (RE_FAILED.test(norm(top.textContent)) && rowVideos(top).length === 0) : false
    };
  }

  // ------------------------------------------------------------------ state
  var running = false;
  var stopFlag = false;

  async function job() { return (await SS.get('job')).job || null; }
  async function saveJob(j) { await SS.set({ job: j }); }
  async function setItem(j, i, patch) { Object.assign(j.items[i], patch); await saveJob(j); }
  async function waitWhilePaused() {
    while (true) {
      var j = await job();
      if (!j || !j.running || stopFlag) throw new Error('stopped');
      if (!j.paused) return j;
      await sleep(800);
    }
  }
  async function checkStop() { var j = await job(); if (!j || !j.running || stopFlag) throw new Error('stopped'); }

  // ------------------------------------------------------------------ actions
  async function submit(text, cfg) {
    var input = findInput();
    if (!input) { await SS.log('⚠️ لم أجد مربع «صِف فيديو...» — افتح صفحة مشروع في vibes.ai'); return false; }
    input.scrollIntoView({ block: 'center' });
    input.click();
    setText(input, text);
    if (!has(input, text)) pasteText(input, text);
    if (!has(input, text)) { await SS.log('⚠️ لم أستطع كتابة الأمر في المربع'); return false; }
    await sleep(500);
    pressEnter(input);
    var gone = await waitFor(function () { var i = findInput(); return !i || !has(i, text); }, 4000);
    if (!gone) {
      var btn = findSend(input);
      if (btn && enabled(btn)) tap(btn);
      gone = await waitFor(function () { var i = findInput(); return !i || !has(i, text); }, 5000);
    }
    if (!gone) { await SS.log('⚠️ الأمر ما زال في المربع — الموقع لم يقبله'); return false; }
    return true;
  }

  async function backToProject() {
    if (onProjectPage()) return true;
    var d = topDialog();
    if (d) {
      var x = Array.prototype.filter.call(d.querySelectorAll('button, [role="button"]'), function (b) {
        return visible(b) && (/close|إغلاق/i.test(b.getAttribute('aria-label') || '') || /^\s*[×✕x]\s*$/i.test(b.textContent || ''));
      })[0];
      if (x) { tap(x); await sleep(800); }
    }
    if (onProjectPage()) return true;
    history.back();
    return !!(await waitFor(onProjectPage, 8000));
  }

  /** Waits for the new row (more rows matching key, or any new top row for extends) and its videos. */
  async function waitRow(key, before, cfg, anyNewTop) {
    var start = Date.now(), seen = false, known = [], lastChange = start;
    var wanted = Math.max(1, cfg.perPrompt);
    while (true) {
      await waitWhilePaused();
      await sleep(3000);
      var now = Date.now();
      var r = rowsState(key);
      var isNew = r.matched > before.matched || (anyNewTop && r.total > before.total && r.topText !== before.topText);
      if (isNew) {
        if (!seen) await SS.log('👀 ظهرت النتيجة، بانتظار اكتمال الفيديوهات…');
        seen = true;
        if (r.topFailed) { await SS.log('⚠️ الموقع لم يستطع توليد هذا المشهد'); return { failed: true }; }
        if (r.topVideos.join('|') !== known.join('|')) { known = r.topVideos; lastChange = now; }
        if (known.length >= 4 || (known.length >= wanted && now - lastChange >= cfg.stableSec * 1000)) return { videos: known };
      }
      // An extend can take long before its row shows; a normal prompt shows within ~3 minutes.
      if (!seen && !anyNewTop && now - start > 180000) return { notStarted: true };
      if (now - start > cfg.timeoutSec * 1000) {
        await SS.log('⏱ انتهت مهلة الانتظار');
        return known.length ? { videos: known } : { failed: true };
      }
    }
  }

  async function runPrompt(text, key, cfg) {
    for (var attempt = 0; attempt <= cfg.retries; attempt++) {
      await checkStop();
      if (attempt > 0) { await SS.log('🔁 إعادة المحاولة رقم ' + attempt); await sleep(5000); }
      await backToProject();
      var before = rowsState(key);
      if (!(await submit(text, cfg))) continue;
      await SS.log('📨 تم الإرسال، بانتظار النتيجة…');
      var res = await waitRow(key, before, cfg, false);
      if (res.notStarted) { await SS.log('⚠️ لم تظهر نتيجة لهذا الأمر — الموقع لم يستلمه'); continue; }
      return res.videos || null; // a row appeared: never send again
    }
    return null;
  }

  async function runExtend(fromVideo, text, key, cfg) {
    await backToProject();
    var before = rowsState(key);
    var v = null;
    document.querySelectorAll('video').forEach(function (x) {
      if (!v && (x.currentSrc === fromVideo || x.src === fromVideo)) v = x;
    });
    if (!v) { await SS.log('⚠️ لم أجد فيديو المشهد السابق في الصفحة'); return null; }
    await SS.log('🔗 فتح فيديو المشهد السابق ← تمديد يدوي…');
    v.scrollIntoView({ block: 'center' });
    await sleep(400);
    tap(v.closest('a, button, [role="button"]') || v.parentElement || v);
    // Tapping a video opens the extend box directly, or a video screen with "Manual extend".
    var RE_MANUAL = /manual extend|تمديد يدوي/i;
    var tappedManual = false;
    var found = await waitFor(function () {
      if (findExtendInput()) return true;
      if (!tappedManual) {
        var b = Array.prototype.filter.call(document.querySelectorAll('button, [role="button"]'), function (x) { return visible(x) && RE_MANUAL.test(label(x)); })[0];
        if (b) { tap(b); tappedManual = true; }
      }
      return false;
    }, 15000);
    var input = findExtendInput();
    if (!found || !input) { await SS.log('⚠️ لم تظهر نافذة التمديد'); await backToProject(); return null; }
    input.click();
    setText(input, text);
    if (!has(input, text)) pasteText(input, text);
    if (!has(input, text)) { await SS.log('⚠️ لم أستطع كتابة نص التمديد'); await backToProject(); return null; }
    await sleep(600);
    var send = boxButtons(input).filter(function (b) {
      return enabled(b) && !isMenuish(b) && (b.textContent || '').trim().length <= 1 && b.querySelector('svg, img') &&
        !/close|إغلاق/i.test(b.getAttribute('aria-label') || '');
    })[0];
    if (send) tap(send); else pressEnter(input);
    var ok = await waitFor(function () { var x = findExtendInput(); return !x || !has(x, text); }, 12000);
    if (!ok) { pressEnter(input); ok = await waitFor(function () { var x = findExtendInput(); return !x || !has(x, text); }, 6000); }
    if (!ok) { await SS.log('⚠️ الموقع لم يقبل نص التمديد'); await backToProject(); return null; }
    await sleep(1500);
    if (!(await backToProject())) { await SS.log('⚠️ لم أستطع الرجوع لصفحة المشروع'); return null; }
    await SS.log('📨 تم إرسال التمديد، بانتظار النتيجة…');
    var res = await waitRow(key, before, cfg, true);
    return res.videos || null;
  }

  async function download(url, index, name, k, cfg) {
    var file = 'SawStory/' + SS.safeFolder(cfg.folder) + '/' + ('00' + (index + 1)).slice(-3) + '_' + SS.slug(name) + '_' + k + '.mp4';
    var r = await new Promise(function (res) {
      try { chrome.runtime.sendMessage({ type: 'download', url: url, filename: file }, function (x) { res(x || { ok: false, error: chrome.runtime.lastError && chrome.runtime.lastError.message }); }); }
      catch (e) { res({ ok: false, error: String(e) }); }
    });
    await SS.log(r.ok ? '⬇️ ' + file : '⚠️ فشل التنزيل: ' + r.error);
    return r.ok ? file : null;
  }

  // ------------------------------------------------------------------ queue loop
  async function loop() {
    if (running) return;
    running = true;
    stopFlag = false;
    try {
      var cfg = await SS.settings();
      var j = await job();
      if (!j || !j.running) return;
      await SS.log('▶ بدء التشغيل (' + j.items.length + ' أوامر)');
      var previousVideo = j.lastVideo || null;
      for (var i = j.index; i < j.items.length; i++) {
        j = await waitWhilePaused();
        j.index = i;
        await setItem(j, i, { status: 'running' });
        var body = j.items[i].text;
        var text = cfg.aspect ? 'Create video with aspect ratio ' + cfg.aspect + ': ' + body : body;
        var key = body.replace(/\s+/g, ' ').trim().slice(0, 60);
        await SS.log('▶ [' + (i + 1) + '/' + j.items.length + '] ' + body.slice(0, 120));

        var videos = null;
        if (cfg.chain && previousVideo) {
          videos = await runExtend(previousVideo, body, key, cfg);
          if (!videos) await SS.log('⚠️ تعذّر التمديد، سأرسل المشهد كأمر عادي');
        }
        if (!videos) videos = await runPrompt(text, key, cfg);

        j = await job();
        if (videos && videos.length) {
          previousVideo = videos[0];
          var files = [];
          if (cfg.autoDownload) {
            var take = videos.slice(0, Math.max(1, cfg.perPrompt));
            for (var k = 0; k < take.length; k++) {
              var f = await download(take[k], i, body, k + 1, cfg);
              if (f) files.push(f);
            }
          }
          j.lastVideo = previousVideo;
          await setItem(j, i, { status: 'done', files: files, videos: videos.length });
        } else {
          await setItem(j, i, { status: 'failed' });
          await SS.log('❌ فشل الأمر ' + (i + 1));
        }
        j.index = i + 1;
        await saveJob(j);

        if (i < j.items.length - 1) {
          var lo = Math.min(cfg.delayMin, cfg.delayMax), hi = Math.max(cfg.delayMin, cfg.delayMax);
          var wait = lo + Math.floor(Math.random() * (hi - lo + 1));
          await SS.log('🕐 انتظار ' + wait + ' ث قبل الأمر التالي');
          for (var s = 0; s < wait; s++) { await waitWhilePaused(); await sleep(1000); }
        }
      }
      j = await job();
      j.running = false; j.paused = false;
      await saveJob(j);
      var done = j.items.filter(function (x) { return x.status === 'done'; }).length;
      await SS.log('🏁 انتهت القائمة: ✔ ' + done + '  ❌ ' + (j.items.length - done));
    } catch (e) {
      if (String(e && e.message) !== 'stopped') await SS.log('⚠️ خطأ: ' + (e && e.message));
      else await SS.log('⏹ تم الإيقاف');
      var jj = await job();
      if (jj && jj.items[jj.index] && jj.items[jj.index].status === 'running') { jj.items[jj.index].status = 'pending'; await saveJob(jj); }
    } finally {
      running = false;
    }
  }

  // ------------------------------------------------------------------ page report
  function report() {
    var out = ['URL ' + location.host + location.pathname, 'VIEW ' + innerWidth + 'x' + innerHeight];
    var input = findInput();
    function line(e) {
      var t = (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
      return e.tagName.toLowerCase() + ' aria="' + (e.getAttribute('aria-label') || '') + '"' + (e.disabled ? ' disabled' : '') + (t ? ' «' + t + '»' : '');
    }
    out.push('INPUT ' + (input ? line(input) : 'none'));
    var send = input && findSend(input);
    out.push('SEND ' + (send ? line(send) : 'none'));
    var ext = findExtendInput();
    out.push('EXTEND BOX ' + (ext ? line(ext) : 'none'));
    var rows = resultRows();
    out.push('ROWS ' + rows.length);
    rows.slice(0, 3).forEach(function (g, i) {
      out.push(' row' + i + ': videos=' + rowVideos(g).length + ' «' + norm(g.textContent).slice(0, 90) + '»');
    });
    var d = topDialog();
    if (d) out.push('DIALOG «' + norm(d.textContent).slice(0, 120) + '»');
    return out.join('\n');
  }

  // ------------------------------------------------------------------ messages
  chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
    if (!msg) return false;
    if (msg.cmd === 'ping') { reply({ ok: true, project: onProjectPage(), running: running }); return false; }
    if (msg.cmd === 'start') { loop(); reply({ ok: true }); return false; }
    if (msg.cmd === 'stop') { stopFlag = true; reply({ ok: true }); return false; }
    if (msg.cmd === 'report') { reply({ ok: true, text: report() }); return false; }
    return false;
  });

  // Resume after a page reload if a run was in progress.
  setTimeout(async function () {
    var j = await job();
    if (j && j.running && !j.paused) { await SS.log('↻ استئناف بعد إعادة تحميل الصفحة'); loop(); }
  }, 4000);
})();
