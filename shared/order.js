(function (root, factory) { const api = factory(); if (typeof module === 'object' && module.exports) { module.exports = api; } else { root.OmnivoreOrder = api; } })(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function moveId(ids, fromId, toId) {
    const from = ids.indexOf(fromId);
    const to = ids.indexOf(toId);
    if (from === -1 || to === -1 || from === to) return ids.slice();
    const out = ids.slice();
    out.splice(from, 1);
    out.splice(to, 0, fromId);
    return out;
  }
  return { moveId };
});
