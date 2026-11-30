// SawStory story writer: free AI (no key), Gemini (user's key), or an offline template.
/* exported Story */
var Story = (function () {
  var STYLES = [
    ['كرتون ثلاثي الأبعاد (أفلام الأطفال)', 'high quality 3D animated family movie style, cute expressive characters'],
    ['ألوان مائية (قصص الأطفال)', "soft watercolor children's book illustration style"],
    ['أنمي ياباني', 'Japanese anime style, vibrant colours, detailed backgrounds'],
    ['واقعي سينمائي', 'photorealistic cinematic film, 35mm, shallow depth of field'],
    ['رسوم ثنائية الأبعاد ملونة', 'colourful 2D hand-drawn cartoon style'],
    ['صلصال (ستوب موشن)', 'claymation stop-motion style, handmade miniature sets'],
    ['خيال ملحمي', 'epic fantasy concept art style, dramatic sky, magical light']
  ];
  var MOODS = [['مغامرة', 'adventurous'], ['غامض', 'mysterious'], ['مؤثر', 'emotional and heartwarming'],
    ['مضحك', 'funny and lighthearted'], ['ملحمي', 'epic'], ['هادئ', 'calm and peaceful'], ['مخيف قليلًا', 'slightly spooky']];

  function aspectWords(a) { return a === '16:9' ? 'horizontal 16:9 widescreen' : a === '1:1' ? 'square 1:1' : 'vertical 9:16'; }

  function instruction(r) {
    return [
      'You are a film director writing a short story for an AI video generator (Meta Vibes). Each clip is only ~5 seconds,',
      'and in a connected film every clip continues exactly where the previous one ended.',
      'The user writes in Arabic or English. Write a complete story with a clear beginning, problem, climax and ending,',
      'split into exactly ' + r.scenes + ' scenes (one clip each).',
      '', 'User idea: ' + r.idea,
      'Main characters (may be empty — invent fitting ones): ' + r.characters,
      'Setting (may be empty — invent one): ' + r.setting,
      'Mood: ' + r.mood, 'Visual style: ' + r.style, 'Format: ' + aspectWords(r.aspect), '',
      'Return:',
      '"style": one English line: visual style, format and the overall lighting/weather look of the film.',
      '"characters": every recurring character: "name" in Latin letters only (e.g. Lulu, Sami) and a precise English "look"',
      '  of 20-35 words (species/age, face, hair or fur colour, eye colour, exact clothes with colours, one distinctive item).',
      '"scenes": for each scene:',
      '  "cast": the names of ONLY the characters visible in this clip (a character who has not arrived yet must NOT be listed),',
      '  "action": English, 20-40 words, ONE simple action that fits in 5 seconds and starts where the previous clip ended;',
      '    name the camera shot and the lighting; write weather strongly and visibly (e.g. "heavy visible rain streaks");',
      '    refer to characters by NAME only (their look is added automatically); no on-screen text, logos or real people.',
      '  "summary": one short Arabic sentence telling the user what happens.',
      '', 'Reply with JSON only:',
      '{"title":"Arabic title","style":"...","characters":[{"name":"...","look":"..."}],"scenes":[{"cast":["..."],"action":"...","summary":"..."}]}'
    ].join('\n');
  }

  function clean(t) { return String(t || '').replace(/\s+/g, ' ').trim().replace(/[.;,\s]+$/, ''); }

  /**
   * Builds the final prompt of every scene.
   * - Only the characters in the scene's cast are described (nobody "appears" too early).
   * - In a connected film the previous clip already carries the look, so a character is fully described
   *   only the first time they appear; afterwards just their name is used.
   */
  function compose(story, chain) {
    var looks = {};
    (story.characters || []).forEach(function (c) { if (c.name) looks[c.name.toLowerCase()] = clean(c.look); });
    var seen = {};
    var style = clean(story.style);
    return story.scenes.map(function (sc, i) {
      var cast = (sc.cast && sc.cast.length ? sc.cast : (story.characters || []).map(function (c) { return c.name; }))
        .filter(function (n) { return looks[String(n).toLowerCase()] !== undefined; });
      var desc = [];
      cast.forEach(function (n) {
        var k = String(n).toLowerCase();
        if (!chain || !seen[k] || i === 0) desc.push(n + ': ' + looks[k]);
        seen[k] = true;
      });
      var parts = [clean(sc.prompt) + '.'];
      if (desc.length) parts.push((chain && i > 0 ? 'New in this shot — ' : 'Characters — ') + desc.join('; ') + '.');
      if (chain && i > 0) parts.push('Continue seamlessly from the previous shot: same characters, outfits, place and lighting.');
      if (style) parts.push(style + '.');
      parts.push('Keep faces, clothes and colours exactly consistent. No text, no subtitles.');
      return parts.join(' ');
    });
  }

  function parse(answer) {
    var a = answer.indexOf('{'), b = answer.lastIndexOf('}');
    var o = JSON.parse(answer.slice(a, b + 1));
    var scenes = (o.scenes || []).map(function (s) {
      return { summary: s.summary || '', prompt: clean(s.action || s.prompt), cast: Array.isArray(s.cast) ? s.cast.map(String) : [] };
    }).filter(function (s) { return s.prompt; });
    if (!scenes.length) throw new Error('empty story');
    var chars = (o.characters || []).filter(function (c) { return c && c.name; })
      .map(function (c) { return { name: String(c.name).trim(), look: clean(c.look) }; });
    return { title: o.title || 'قصتي', style: clean(o.style), characters: chars, scenes: scenes };
  }

  async function free(r) {
    var res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openai', messages: [{ role: 'user', content: instruction(r) }], response_format: { type: 'json_object' } })
    });
    if (!res.ok) throw new Error('AI ' + res.status);
    var j = await res.json();
    return parse(j.choices[0].message.content);
  }

  async function gemini(r, key, model) {
    var models = [model || 'gemini-flash-latest', 'gemini-2.5-flash'].filter(function (x, i, a) { return a.indexOf(x) === i; });
    var last;
    for (var m = 0; m < models.length; m++) {
      for (var fast = 1; fast >= 0; fast--) {
        var gen = { responseMimeType: 'application/json', temperature: 0.9 };
        if (fast) gen.thinkingConfig = { thinkingBudget: 0 };
        var res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(models[m]) + ':generateContent', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key.trim() },
          body: JSON.stringify({ contents: [{ parts: [{ text: instruction(r) }] }], generationConfig: gen })
        });
        var txt = await res.text();
        if (res.ok) return parse(JSON.parse(txt).candidates[0].content.parts[0].text);
        var msg = txt.slice(0, 160);
        try { msg = JSON.parse(txt).error.message; } catch (e) {}
        last = new Error('Gemini ' + res.status + ': ' + msg);
        if (res.status === 401 || res.status === 403 || res.status === 429) throw last;
      }
    }
    throw last || new Error('Gemini');
  }

  var BEATS = [
    ['لقطة افتتاحية للمكان', 'Opening establishing wide shot of the setting, slow camera push-in, calm atmosphere'],
    ['تعريف بالبطل', 'Introduce the main character in their everyday life, medium shot'],
    ['البطل وهدفه', 'The main character looks into the distance dreaming about their goal, close-up on the face'],
    ['ظهور المشكلة', 'Something unexpected goes wrong, the main character looks shocked, dramatic lighting change'],
    ['بداية الرحلة', 'The main character decides to act and sets off, tracking shot from behind'],
    ['أول عقبة', 'The main character faces a difficult obstacle and struggles, dynamic camera'],
    ['ظهور مساعدة', 'A friendly helper appears and offers help, warm light, two-shot'],
    ['أصعب لحظة', 'The darkest moment: the main character almost gives up, moody low light, slow motion'],
    ['الذروة', 'Climax: the main character bravely confronts the problem, epic wide shot'],
    ['الانتصار', 'Victory: the problem is solved, the main character celebrates, bright golden light'],
    ['العودة والاحتفال', 'The main character returns home and celebrates with friends'],
    ['المشهد الختامي', 'Final shot: the main character watches the sunset, camera slowly pulls back, peaceful ending']
  ];
  function template(r) {
    var n = Math.max(3, Math.min(BEATS.length, r.scenes));
    var picked = [];
    for (var i = 0; i < n; i++) picked.push(BEATS[Math.round(i * (BEATS.length - 1) / (n - 1))]);
    var chars = r.characters.split('\n').map(function (x) { return x.trim(); }).filter(Boolean).map(function (line, k) {
      var m = line.split(/[:：]/);
      return m.length > 1 ? { name: m[0].trim(), look: clean(m.slice(1).join(':')) } : { name: 'Hero' + (k ? k + 1 : ''), look: clean(line) };
    });
    if (!chars.length) chars = [{ name: 'Hero', look: 'a young hero with a distinctive, colourful outfit' }];
    var names = chars.map(function (c) { return c.name; });
    return {
      title: (r.idea || 'قصتي').slice(0, 40),
      style: r.style + ', ' + aspectWords(r.aspect) + ', ' + r.mood + ' mood, cinematic lighting',
      characters: chars,
      scenes: picked.map(function (b, i) {
        return { summary: (i + 1) + '. ' + b[0], cast: names,
          prompt: 'Story: ' + r.idea + '. Scene ' + (i + 1) + ' of ' + n + ': ' + b[1] + '. Setting: ' + (r.setting || 'a place that fits the story') };
      })
    };
  }

  return { STYLES: STYLES, MOODS: MOODS, free: free, gemini: gemini, template: template, instruction: instruction, compose: compose, parse: parse };
})();
