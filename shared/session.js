(function (root, factory) { const api = factory(); if (typeof module === 'object' && module.exports) { module.exports = api; } else { root.OmnivoreSession = api; } })(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function getEnabledImages(collections) {
    const all = [];
    collections.filter(c => c.enabled).forEach(c => all.push(...c.images));
    return all;
  }

  function shuffle(array, random = Math.random) {
    const shuffled = [...array];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  function pickSessionImages(images, count, random = Math.random) {
    return shuffle(images, random).slice(0, count);
  }

  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const m = Math.floor(s / 60);
    return m + ':' + String(s % 60).padStart(2, '0');
  }

  function timerLevel(seconds) {
    if (seconds <= 10) return 'danger';
    if (seconds <= 30) return 'warning';
    return '';
  }

  function selectionSummary(collections, timerSeconds, count) {
    const enabled = collections.filter(c => c.enabled === true);
    const images = enabled.reduce((sum, c) => sum + (c.imageCount || 0), 0);
    return { collections: enabled.length, images, minutes: Math.round(timerSeconds * count / 60) };
  }

  return { selectionSummary, getEnabledImages, shuffle, pickSessionImages, formatTime, timerLevel };
});
