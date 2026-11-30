// SawStory shared helpers (loaded by the page engine, the side panel and the studio).
/* exported SS */
var SS = (function () {
  var DEFAULTS = {
    aspect: '9:16',        // written at the start of each prompt, the way vibes.ai reads it ('' = none)
    delayMin: 5,           // random wait between prompts (seconds)
    delayMax: 15,
    perPrompt: 1,          // how many of the (usually 4) videos to download per prompt
    folder: 'SawStory',    // Downloads/SawStory/<folder>/
    retries: 2,            // re-send only when the site did not take the prompt
    timeoutSec: 480,       // max wait for a result
    stableSec: 8,          // videos must stop changing for this long
    chain: false,          // connected film: each scene continues the previous video (Manual extend)
    autoDownload: true,
    geminiKey: '',
    geminiModel: 'gemini-flash-latest'
  };

  function get(keys) { return new Promise(function (r) { chrome.storage.local.get(keys, r); }); }
  function set(obj) { return new Promise(function (r) { chrome.storage.local.set(obj, r); }); }

  async function settings() {
    var o = await get('settings');
    return Object.assign({}, DEFAULTS, o.settings || {});
  }
  async function saveSettings(patch) {
    var s = await settings();
    await set({ settings: Object.assign(s, patch) });
    return s;
  }

  /** Prompts separated by an empty line (several lines per prompt allowed); otherwise one per line. */
  function parsePrompts(text) {
    var t = (text || '').replace(/\r/g, '').trim();
    if (!t) return [];
    var parts = /\n\s*\n/.test(t) ? t.split(/\n\s*\n/) : t.split('\n');
    return parts.map(function (p) { return p.replace(/\s+/g, ' ').trim(); })
      .filter(function (p) { return p && p.charAt(0) !== '#'; });
  }

  function slug(s) {
    return (s || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'scene';
  }
  function safeFolder(s) {
    return (s || '').replace(/[\\/:*?"<>|\n\r\t.]+/g, ' ').trim().slice(0, 60) || 'SawStory';
  }

  async function log(msg) {
    var o = await get('log');
    var arr = o.log || [];
    var t = new Date();
    var hh = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) + ':' + ('0' + t.getSeconds()).slice(-2);
    arr.push(hh + '  ' + msg);
    if (arr.length > 400) arr = arr.slice(-400);
    await set({ log: arr });
  }

  return { DEFAULTS: DEFAULTS, get: get, set: set, settings: settings, saveSettings: saveSettings,
    parsePrompts: parsePrompts, slug: slug, safeFolder: safeFolder, log: log };
})();
