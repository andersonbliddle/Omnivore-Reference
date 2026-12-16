(function (root, factory) { const api = factory(); if (typeof module === 'object' && module.exports) { module.exports = api; } else { root.OmnivoreZoom = api; } })(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MIN_ZOOM = 0.1;
  const MAX_ZOOM = 5;
  const WHEEL_STEP = 0.1;

  function resetView() {
    return { zoom: 1, x: 0, y: 0 };
  }

  function clampZoom(z) {
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
  }

  function zoomAt(view, newZoom, ox, oy) {
    const z = clampZoom(newZoom);
    const r = z / view.zoom;
    return { zoom: z, x: view.x * r - ox * (r - 1), y: view.y * r - oy * (r - 1) };
  }

  function wheelZoom(view, deltaY, ox, oy) {
    if (deltaY === 0) return view;
    return zoomAt(view, view.zoom + (deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP), ox, oy);
  }

  function panBy(view, dx, dy) {
    return { zoom: view.zoom, x: view.x + dx, y: view.y + dy };
  }

  function transformFor(view) {
    return `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
  }

  return { MIN_ZOOM, MAX_ZOOM, WHEEL_STEP, resetView, clampZoom, zoomAt, wheelZoom, panBy, transformFor };
});
