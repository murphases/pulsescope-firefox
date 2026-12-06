/* global browser */
document.querySelector('#openDashboard').addEventListener('click', async () => {
  await browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') });
  window.close();
});

(async () => {
  try {
    const data = await browser.runtime.sendMessage({ action: 'getLocalData' });
    document.querySelector('#statVideos').textContent = String(data?.items?.length || 0);
    document.querySelector('#statX').textContent = String(data?.xPosts?.length || 0);
    document.querySelector('#statSounds').textContent = String(data?.tiktokSounds?.length || 0);
  } catch {
    // ignore
  }
})();
