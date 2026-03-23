chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get('tokens', (data) => {
    if (!data.tokens) chrome.storage.local.set({ tokens: {} });
  });
});
