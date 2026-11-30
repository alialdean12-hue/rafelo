// SawStory Studio: write a story, edit scenes, save projects, send scenes to the queue.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var current = null;

  function toast(t) {
    var el = $('toast'); el.textContent = t; el.style.display = 'block';
    clearTimeout(toast._t); toast._t = setTimeout(function () { el.style.display = 'none'; }, 3000);
  }
  function fill(sel, list) {
    list.forEach(function (x, i) { var o = document.createElement('option'); o.value = i; o.textContent = x[0]; sel.appendChild(o); });
  }
  fill($('style'), Story.STYLES);
  fill($('mood'), Story.MOODS);
  for (var n = 3; n <= 12; n++) { var o = document.createElement('option'); o.value = n; o.textContent = n + ' مشاهد'; $('scenes').appendChild(o); }
  $('scenes').value = 3;

  var FORM = ['idea', 'characters', 'setting', 'style', 'mood', 'scenes', 'aspect'];
  function form() {
    return {
      idea: $('idea').value.trim(),
      characters: $('characters').value.trim(),
      setting: $('setting').value.trim(),
      style: Story.STYLES[$('style').value][1],
      mood: Story.MOODS[$('mood').value][1],
      scenes: parseInt($('scenes').value, 10),
      aspect: $('aspect').value
    };
  }
  function saveForm() { var o = {}; FORM.forEach(function (k) { o[k] = $(k).value; }); SS.set({ studioForm: o }); }
  FORM.forEach(function (k) { $(k).addEventListener('change', saveForm); });

  function upgrade(story) {
    // Projects saved by version 1.0 kept one combined "bible" text.
    if (!story.characters) { story.characters = []; story.style = story.style || story.bible || ''; }
    story.scenes.forEach(function (sc) { if (!sc.cast) sc.cast = []; });
    return story;
  }
  function charsText(list) { return list.map(function (c) { return c.name + ': ' + c.look; }).join('\n'); }
  function parseChars(text) {
    return text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      var i = l.indexOf(':');
      return i > 0 ? { name: l.slice(0, i).trim(), look: l.slice(i + 1).trim() } : { name: l, look: '' };
    });
  }

  function show(story) {
    current = upgrade(story);
    $('result').style.display = 'block';
    $('title').textContent = '🎬 ' + current.title;
    $('styleLine').value = current.style || '';
    $('chars').value = charsText(current.characters);
    var list = $('sceneList'); list.innerHTML = '';
    current.scenes.forEach(function (s, i) {
      var d = document.createElement('div'); d.className = 'scene';
      d.innerHTML = '<b></b><label>👥 من يظهر في هذا المشهد (أسماء مفصولة بفاصلة)</label><input class="cast ltr"><label>🎬 الحدث</label><textarea></textarea>';
      d.querySelector('b').textContent = '🎬 المشهد ' + (i + 1) + ': ' + String(s.summary || '').replace(/^\d+\.\s*/, '');
      d.querySelector('.cast').value = (s.cast || []).join(', ');
      d.querySelector('textarea').value = s.prompt;
      list.appendChild(d);
    });
    $('result').scrollIntoView({ behavior: 'smooth' });
    toast('✅ كُتبت القصة: ' + current.scenes.length + ' مشاهد');
  }
  function collect() {
    if (!current) return null;
    var boxes = document.querySelectorAll('#sceneList .scene');
    current.scenes.forEach(function (s, i) {
      var b = boxes[i]; if (!b) return;
      s.prompt = b.querySelector('textarea').value.replace(/\s+/g, ' ').trim() || s.prompt;
      s.cast = b.querySelector('.cast').value.split(/[,،]/).map(function (x) { return x.trim(); }).filter(Boolean);
    });
    current.style = $('styleLine').value.replace(/\s+/g, ' ').trim();
    current.characters = parseChars($('chars').value);
    return current;
  }

  async function write(useAi) {
    var r = form();
    if (!r.idea) { toast('اكتب فكرة القصة أولًا'); return; }
    if (!useAi) { show(Story.template(r)); return; }
    $('spin').style.display = 'block';
    $('writeAi').disabled = $('writeTpl').disabled = true;
    var s = await SS.settings();
    var geminiErr = null;
    try {
      var story;
      if (s.geminiKey) {
        try { story = await Story.gemini(r, s.geminiKey, s.geminiModel); }
        catch (e) { geminiErr = e.message; story = await Story.free(r); }
      } else story = await Story.free(r);
      show(story);
      if (geminiErr) toast('مفتاح Gemini لم يعمل، فاستخدمتُ الكاتب المجاني: ' + geminiErr.slice(0, 80));
    } catch (e) {
      if (confirm('تعذّرت الكتابة بالذكاء الاصطناعي:\n' + [geminiErr, e.message].filter(Boolean).join('\n') + '\n\nاستخدم القالب الجاهز؟')) show(Story.template(r));
    } finally {
      $('spin').style.display = 'none';
      $('writeAi').disabled = $('writeTpl').disabled = false;
    }
  }
  $('writeAi').onclick = function () { write(true); };
  $('writeTpl').onclick = function () { write(false); };

  $('sendQueue').onclick = async function () {
    var st = collect(); if (!st) return;
    var draft = Story.compose(st, $('chain').checked).join('\n\n');
    var old = (await SS.get('draft')).draft;
    if (old && old.trim() && !confirm('سيتم استبدال الأوامر الحالية في قائمة SawStory بمشاهد هذه القصة. هل تتابع؟')) return;
    await SS.set({ draft: draft, job: null });
    await SS.saveSettings({ chain: $('chain').checked, aspect: $('aspect').value, folder: SS.safeFolder(st.title) });
    toast('✅ أُرسلت ' + st.scenes.length + ' مشاهد. افتح vibes.ai واضغط ▶ تشغيل من لوحة SawStory');
  };

  // ---------------------------------------------------------------- projects
  async function projects() { return (await SS.get('projects')).projects || []; }
  async function renderProjects() {
    var ps = await projects();
    var box = $('projects');
    if (!ps.length) { box.textContent = 'لا توجد مشاريع محفوظة.'; return; }
    box.innerHTML = '';
    ps.forEach(function (p, i) {
      var row = document.createElement('div'); row.className = 'row'; row.style.marginBottom = '6px';
      var open = document.createElement('button'); open.className = 'btn'; open.textContent = '📂 ' + p.story.title + ' (' + p.story.scenes.length + ')';
      var del = document.createElement('button'); del.className = 'btn'; del.textContent = '🗑'; del.style.flex = '0 0 56px';
      open.onclick = function () {
        Object.keys(p.form || {}).forEach(function (k) { if ($(k)) $(k).value = p.form[k]; });
        show(p.story);
      };
      del.onclick = async function () {
        if (!confirm('حذف «' + p.story.title + '»؟')) return;
        var all = await projects(); all.splice(i, 1); await SS.set({ projects: all }); renderProjects();
      };
      row.appendChild(open); row.appendChild(del); box.appendChild(row);
    });
  }
  $('saveProject').onclick = async function () {
    var st = collect(); if (!st) return;
    var f = {}; FORM.forEach(function (k) { f[k] = $(k).value; });
    var all = await projects();
    var idx = all.findIndex(function (p) { return p.story.title === st.title; });
    var entry = { story: JSON.parse(JSON.stringify(st)), form: f, saved: Date.now() };
    if (idx >= 0) all[idx] = entry; else all.unshift(entry);
    await SS.set({ projects: all.slice(0, 50) });
    renderProjects();
    toast('💾 حُفظ المشروع');
  };

  (async function init() {
    var f = (await SS.get('studioForm')).studioForm;
    if (f) FORM.forEach(function (k) { if (f[k] != null) $(k).value = f[k]; });
    renderProjects();
  })();
})();
