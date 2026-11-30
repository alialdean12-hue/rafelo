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
      'You are a film director writing a short story for an AI video generator (Meta Vibes) that makes ~5 second clips.',
      'The user writes in Arabic or English. Write a complete story with a clear beginning, problem, climax and ending,',
      'split into exactly ' + r.scenes + ' scenes. Each scene becomes ONE short video clip that continues from the previous one.',
      '', 'User idea: ' + r.idea,
      'Main characters (may be empty — invent fitting ones): ' + r.characters,
      'Setting (may be empty — invent one): ' + r.setting,
      'Mood: ' + r.mood, 'Visual style: ' + r.style, 'Format: ' + aspectWords(r.aspect), '',
      'First design a fixed look, then the scenes.',
      '"style": one English line with the visual style and format words.',
      '"characters": every recurring character, "name" in Latin letters only (e.g. Lulu, Sami), with a precise English',
      '  "look" of 20-40 words (species/age, face, hair or fur colour, eye colour, exact clothes and colours, one distinctive item).',
      'Rules for every scene "action": English, 25-55 words: one simple action, where, the camera shot and the lighting.',
      '  Refer to characters by NAME only (their look is added automatically). No on-screen text, no logos, no real famous people.',
      'Rules for "summary": one short Arabic sentence telling the user what happens in that scene.', '',
      'Reply with JSON only: {"title":"Arabic title","style":"...","characters":[{"name":"...","look":"..."}],"scenes":[{"summary":"...","action":"..."}]}'
    ].join('\n');
  }

  function bible(style, chars) {
    var b = '';
    if (style) b += style.trim().replace(/\.+$/, '') + '. ';
    if (chars.length) b += 'Characters (must look exactly the same in every scene): ' + chars.join('; ') + '. ';
    return b + 'Keep the same faces, hair, clothes, colours and art style as described. No text, no subtitles.';
  }

  function parse(answer) {
    var a = answer.indexOf('{'), b = answer.lastIndexOf('}');
    var o = JSON.parse(answer.slice(a, b + 1));
    var scenes = (o.scenes || []).map(function (s) {
      return { summary: s.summary || '', prompt: String(s.action || s.prompt || '').replace(/\s+/g, ' ').trim() };
    }).filter(function (s) { return s.prompt; });
    if (!scenes.length) throw new Error('empty story');
    var chars = (o.characters || []).map(function (c) { return ((c.name || '') + ': ' + (c.look || '')).trim(); })
      .filter(function (x) { return x.length > 2; });
    return { title: o.title || 'قصتي', scenes: scenes, bible: bible(o.style || '', chars) };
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
    var chars = r.characters.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    if (!chars.length) chars = ['a young hero with a distinctive outfit'];
    return {
      title: (r.idea || 'قصتي').slice(0, 40),
      bible: bible(r.style + ', ' + aspectWords(r.aspect) + ', ' + r.mood + ' mood, cinematic lighting', chars),
      scenes: picked.map(function (b, i) {
        return { summary: (i + 1) + '. ' + b[0], prompt: 'Story: ' + r.idea + '. Scene ' + (i + 1) + ' of ' + n + ': ' + b[1] + '. Setting: ' + (r.setting || 'a place that fits the story') + '.' };
      })
    };
  }

  return { STYLES: STYLES, MOODS: MOODS, free: free, gemini: gemini, template: template, instruction: instruction };
})();
