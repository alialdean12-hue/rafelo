// SawStory side panel: prompts, queue, settings, log.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var MATCHES = chrome.runtime.getManifest().content_scripts[0].matches;

  function toast(t) {
    var el = $('toast'); el.textContent = t; el.style.display = 'block';
    clearTimeout(toast._t); toast._t = setTimeout(function () { el.style.display = 'none'; }, 2500);
  }

  // ---------------------------------------------------------------- tabs
  document.querySelectorAll('.tab').forEach(function (b) {
    b.onclick = function () {
      document.querySelectorAll('.tab').forEach(function (x) { x.classList.toggle('on', x === b); });
      document.querySelectorAll('.page').forEach(function (p) { p.classList.toggle('on', p.id === b.dataset.p); });
    };
  });

  // ---------------------------------------------------------------- settings fields
  var NUM = ['perPrompt', 'delayMin', 'delayMax', 'retries', 'timeoutSec', 'stableSec'];
  var TXT = ['folder', 'aspect', 'geminiKey'];
  var BOOL = ['chain', 'autoDownload'];
  async function loadSettings() {
    var s = await SS.settings();
    NUM.concat(TXT).forEach(function (k) { $(k).value = s[k]; });
    BOOL.forEach(function (k) { $(k).checked = !!s[k]; });
  }
  function bindSettings() {
    NUM.forEach(function (k) { $(k).addEventListener('change', function () { var o = {}; o[k] = Math.max(0, parseInt($(k).value, 10) || 0); SS.saveSettings(o); }); });
    TXT.forEach(function (k) { $(k).addEventListener('change', function () { var o = {}; o[k] = $(k).value.trim(); SS.saveSettings(o); }); });
    BOOL.forEach(function (k) { $(k).addEventListener('change', function () { var o = {}; o[k] = $(k).checked; SS.saveSettings(o); }); });
  }

  // ---------------------------------------------------------------- prompts draft
  function updateCount() { $('count').textContent = SS.parsePrompts($('prompts').value).length + ' أوامر'; }
  $('prompts').addEventListener('input', function () { updateCount(); SS.set({ draft: $('prompts').value }); renderQueue(); });
  $('clearPrompts').onclick = function () { if (confirm('مسح كل الأوامر؟')) { $('prompts').value = ''; SS.set({ draft: '' }); updateCount(); renderQueue(); } };
  $('importTxt').onclick = function () { $('file').click(); };
  $('file').onchange = function () {
    var f = $('file').files[0]; if (!f) return;
    var r = new FileReader();
    r.onload = function () {
      var cur = $('prompts').value.trim();
      $('prompts').value = cur ? cur + '\n\n' + r.result : r.result;
      SS.set({ draft: $('prompts').value }); updateCount(); renderQueue(); toast('تم الاستيراد');
    };
    r.readAsText(f);
    $('file').value = '';
  };

  // ---------------------------------------------------------------- vibes tab
  function vibesTab() {
    return new Promise(function (res) {
      chrome.tabs.query({ url: MATCHES }, function (tabs) {
        tabs = tabs || [];
        tabs.sort(function (a, b) { return (b.active ? 1 : 0) - (a.active ? 1 : 0) || (b.lastAccessed || 0) - (a.lastAccessed || 0); });
        res(tabs[0] || null);
      });
    });
  }
  function send(tab, msg) {
    return new Promise(function (res) {
      chrome.tabs.sendMessage(tab.id, msg, function (r) { void chrome.runtime.lastError; res(r || null); });
    });
  }
  async function refreshStatus() {
    var el = $('pageStatus');
    var tab = await vibesTab();
    if (!tab) {
      el.className = 'status warn';
      el.innerHTML = '⚠️ افتح vibes.ai في تبويب، ثم افتح مشروعًا. <button class="btn" id="goVibes" style="margin-top:8px">🌐 افتح vibes.ai</button>';
      $('goVibes').onclick = function () { chrome.tabs.create({ url: 'https://vibes.ai/' }); };
      return null;
    }
    var r = await send(tab, { cmd: 'ping' });
    if (!r) { el.className = 'status warn'; el.textContent = '⚠️ أعد تحميل صفحة vibes.ai مرة واحدة حتى تعمل الإضافة فيها.'; return null; }
    if (!r.project) { el.className = 'status warn'; el.textContent = '⚠️ افتح صفحة مشروع (فيها مربع «صِف فيديو...»).'; return tab; }
    el.className = 'status ok'; el.textContent = r.running ? '▶ يعمل الآن على صفحة المشروع' : '✅ صفحة المشروع جاهزة';
    return tab;
  }

  // ---------------------------------------------------------------- queue
  var STATUS = { pending: 'بالانتظار', running: 'يعمل…', done: 'تم ✔', failed: 'فشل' };
  async function renderQueue() {
    var j = (await SS.get('job')).job;
    var ul = $('queue'); ul.innerHTML = '';
    var items = (j && j.items && j.items.length) ? j.items : SS.parsePrompts($('prompts').value).map(function (t) { return { text: t, status: 'pending' }; });
    items.forEach(function (it, i) {
      var li = document.createElement('li');
      li.innerHTML = '<span class="n">' + (i + 1) + '</span><span class="t"></span><span class="badge ' + it.status + '">' + (STATUS[it.status] || it.status) + '</span>';
      var tt = li.querySelector('.t'); tt.textContent = it.text; tt.dir = 'auto';
      ul.appendChild(li);
    });
    var done = items.filter(function (x) { return x.status === 'done'; }).length;
    $('qsum').textContent = items.length ? '(' + done + '/' + items.length + ')' : '';
    var running = !!(j && j.running);
    $('run').disabled = running && !j.paused;
    $('run').textContent = running && j.paused ? '▶ متابعة' : '▶ تشغيل';
    $('pause').disabled = !running || j.paused;
    $('stop').disabled = !running;
  }

  $('run').onclick = async function () {
    var tab = await refreshStatus();
    if (!tab) { toast('افتح صفحة مشروع في vibes.ai أولًا'); return; }
    var j = (await SS.get('job')).job;
    if (j && j.running && j.paused) { j.paused = false; await SS.set({ job: j }); await send(tab, { cmd: 'start' }); return; }
    var prompts = SS.parsePrompts($('prompts').value);
    if (!prompts.length) { toast('اكتب أوامر أولًا'); return; }
    var same = j && j.items && j.items.length === prompts.length && j.items.every(function (it, i) { return it.text === prompts[i]; });
    var unfinished = same && j.index < j.items.length;
    if (unfinished && !confirm('توقّف العمل عند الأمر ' + (j.index + 1) + '. هل تتابع من هناك؟\n(إلغاء = البدء من الأول)')) unfinished = false;
    if (!unfinished) j = { items: prompts.map(function (t) { return { text: t, status: 'pending' }; }), index: 0, lastVideo: null };
    j.running = true; j.paused = false;
    await SS.set({ job: j });
    var r = await send(tab, { cmd: 'start' });
    if (!r) toast('لم تستجب صفحة vibes.ai — أعد تحميلها');
  };
  $('pause').onclick = async function () {
    var j = (await SS.get('job')).job; if (!j) return;
    j.paused = true; await SS.set({ job: j }); SS.log('⏸ إيقاف مؤقت');
  };
  $('stop').onclick = async function () {
    var j = (await SS.get('job')).job; if (!j) return;
    j.running = false; j.paused = false; await SS.set({ job: j });
    var tab = await vibesTab(); if (tab) send(tab, { cmd: 'stop' });
  };

  // ---------------------------------------------------------------- log & report
  async function renderLog() {
    var l = (await SS.get('log')).log || [];
    var box = $('logBox');
    box.textContent = l.length ? l.join('\n') : 'لا يوجد شيء بعد.';
    box.scrollTop = box.scrollHeight;
  }
  $('clearLog').onclick = async function () { await SS.set({ log: [] }); renderLog(); };
  $('copyReport').onclick = async function () {
    var s = await SS.settings();
    var safe = Object.assign({}, s, { geminiKey: s.geminiKey ? '(set)' : '' });
    var j = (await SS.get('job')).job;
    var tab = await vibesTab();
    var page = tab ? await send(tab, { cmd: 'report' }) : null;
    var l = (await SS.get('log')).log || [];
    var text = 'SawStory ' + chrome.runtime.getManifest().version + ' report\n# SETTINGS\n' + JSON.stringify(safe) +
      '\n# QUEUE\n' + (j ? j.items.map(function (x, i) { return (i + 1) + ' ' + x.status + ' ' + x.text.slice(0, 60); }).join('\n') + '\nindex=' + j.index + ' running=' + j.running : 'none') +
      '\n# PAGE\n' + (page ? page.text : (tab ? 'no answer from page' : 'no vibes tab')) +
      '\n# LOG\n' + l.slice(-120).join('\n');
    try { await navigator.clipboard.writeText(text); toast('✅ نُسخ التقرير — الصقه في المحادثة'); }
    catch (e) { $('logBox').textContent = text; toast('انسخ النص من مربع السجل'); }
  };

  $('openStudio').onclick = function () { chrome.tabs.create({ url: chrome.runtime.getURL('studio.html') }); };

  // ---------------------------------------------------------------- live updates
  chrome.storage.onChanged.addListener(function (ch) {
    if (ch.job) renderQueue();
    if (ch.log) renderLog();
    if (ch.draft && ch.draft.newValue !== $('prompts').value) { $('prompts').value = ch.draft.newValue || ''; updateCount(); renderQueue(); }
    if (ch.settings) loadSettings();
  });

  (async function init() {
    await loadSettings();
    bindSettings();
    $('prompts').value = (await SS.get('draft')).draft || '';
    updateCount();
    renderQueue();
    renderLog();
    refreshStatus();
    setInterval(refreshStatus, 5000);
  })();
})();
