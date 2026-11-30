// SawStory background worker: opens the panel and performs downloads for the page engine.
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === 'download') {
    // Files go to Downloads/SawStory/<folder>/<name>.mp4
    chrome.downloads.download(
      { url: msg.url, filename: msg.filename, conflictAction: 'uniquify', saveAs: false },
      (id) => {
        const err = chrome.runtime.lastError;
        reply(err || !id ? { ok: false, error: err ? err.message : 'no id' } : { ok: true, id });
      }
    );
    return true;
  }
  if (msg && msg.type === 'openStudio') {
    chrome.tabs.create({ url: chrome.runtime.getURL('studio.html') });
    reply({ ok: true });
    return false;
  }
  return false;
});
