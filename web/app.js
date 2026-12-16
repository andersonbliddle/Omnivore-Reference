document.addEventListener('DOMContentLoaded', () => {
  const status = document.getElementById('status');
  document.body.dataset.shared = typeof OmnivoreFilters === 'object' ? 'loaded' : 'missing';
  const loginForm = document.getElementById('login');
  const loginPassword = document.getElementById('login-password');
  const loginError = document.getElementById('login-error');
  const appEl = document.getElementById('app');

  function checkHealth() {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data) => {
        status.textContent = data.ok === true ? '' : 'Server error';
      })
      .catch(() => {
        status.textContent = 'Server unreachable';
      });
  }

  const browserBackdrop = document.getElementById('browser-backdrop');
  const breadcrumb = document.getElementById('breadcrumb');
  const foldersEl = document.getElementById('folders');
  const upBtn = document.getElementById('browser-up');
  const addBtn = document.getElementById('browser-add');
  const closeBtn = document.getElementById('browser-close');
  const countEl = document.getElementById('selected-count');
  const browserStatus = document.getElementById('browser-status');

  const selected = new Set();
  let currentPath = '';
  let adding = false;

  const ERROR_WORDS = {
    NO_IMAGES: 'no images',
    EXISTS: 'already added',
    ENOENT: 'not found',
    NOT_DIRECTORY: 'not found',
  };

  async function getJson(url, options) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      appEl.hidden = true;
      loginForm.hidden = false;
      throw new Error('Not logged in');
    }
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const grid = document.getElementById('grid');
  const timerInput = document.getElementById('timer-duration');
  const lengthInput = document.getElementById('session-length');
  const sessionMessage = document.getElementById('session-message');
  const sessionEl = document.getElementById('session');
  const sessionImage = document.getElementById('session-image');
  const countdownEl = document.getElementById('countdown');
  const counterEl = document.getElementById('session-counter');
  const pauseBtn = document.getElementById('pause-resume');
  const fullscreenBtn = document.getElementById('fullscreen');
  const iconSizeBtns = document.querySelectorAll('.icon-size-btn');

  function patchJson(url, body) {
    return getJson(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function postJson(url, body) {
    return getJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function sendJson(method, url, body) {
    const options = { method };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    return getJson(url, options);
  }

  const confirmEl = document.getElementById('confirm-dialog');
  const confirmMessage = document.getElementById('confirm-message');
  const confirmOk = document.getElementById('confirm-ok');
  const confirmCancel = document.getElementById('confirm-cancel');

  function confirmDialog(message, okLabel, danger) {
    return new Promise((resolve) => {
      confirmMessage.textContent = message;
      confirmOk.textContent = okLabel;
      confirmOk.classList.toggle('danger', !!danger);
      confirmEl.hidden = false;
      confirmCancel.focus();
      function finish(result) {
        confirmEl.hidden = true;
        confirmOk.removeEventListener('click', onOk);
        confirmCancel.removeEventListener('click', onCancel);
        document.removeEventListener('keydown', onKey, true);
        resolve(result);
      }
      function onOk() { finish(true); }
      function onCancel() { finish(false); }
      function onKey(e) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          finish(false);
        }
      }
      confirmOk.addEventListener('click', onOk);
      confirmCancel.addEventListener('click', onCancel);
      document.addEventListener('keydown', onKey, true);
    });
  }

  let collectionList = [];
  const includeTags = new Set();
  const excludeTags = new Set();
  let textFilter = '';
  let useRegex = false;
  const textInput = document.getElementById('text-filter');
  const regexBtn = document.getElementById('regex-toggle');
  const tagFiltersEl = document.getElementById('tag-filters');
  const clearBtn = document.getElementById('clear-filters');
  const massAddBtn = document.getElementById('mass-add-tag');
  const massRemoveBtn = document.getElementById('mass-remove-tag');
  const tagMenu = document.getElementById('tag-menu');
  const tagMenuTitle = document.getElementById('tag-menu-title');
  const tagMenuTags = document.getElementById('tag-menu-tags');
  const tagMenuInput = document.getElementById('tag-menu-input');
  const tagMenuError = document.getElementById('tag-menu-error');
  const massTag = document.getElementById('mass-tag');
  const massTagTitle = document.getElementById('mass-tag-title');
  const massTagInput = document.getElementById('mass-tag-input');
  const massTagCreate = document.getElementById('mass-tag-create');
  const massTagTags = document.getElementById('mass-tag-tags');
  const massTagError = document.getElementById('mass-tag-error');
  let tagMenuId = null;
  let reorderMode = false;
  const reorderBtn = document.getElementById('reorder');
  const rescanAllBtn = document.getElementById('rescan-all');
  const deleteBtn = document.getElementById('delete-selected');
  const tagMenuRescan = document.getElementById('tag-menu-rescan');
  let massMode = null;
  const librarySelection = new Set();
  const selectionBar = document.getElementById('selection-bar');
  const libraryToolbar = document.getElementById('library-toolbar');
  const selCount = document.getElementById('sel-count');
  const reorderHint = document.getElementById('reorder-hint');
  const rescanSelectedBtn = document.getElementById('rescan-selected');

  function selectedIds() {
    return collectionList.filter((c) => librarySelection.has(c.id)).map((c) => c.id);
  }

  function isLibrary() {
    return document.body.dataset.mode === 'library';
  }

  function renderSelectionBar() {
    const n = selectedIds().length;
    const show = isLibrary() && !reorderMode && n > 0;
    selectionBar.hidden = !show;
    libraryToolbar.hidden = show;
    selCount.textContent = `${n} selected`;
    reorderHint.hidden = !reorderMode;
  }

  document.getElementById('clear-selection').addEventListener('click', () => {
    librarySelection.clear();
    renderCollections();
  });

  function filtered() {
    return OmnivoreFilters.filterCollections(collectionList, { textFilter, useRegex, includeTags, excludeTags });
  }

  function filtersActive() {
    return textFilter !== '' || includeTags.size > 0 || excludeTags.size > 0;
  }

  function updateMassButtons() {
    updateSetButtons();
    renderSummary();
  }

  function renderSummary() {
    const sum = OmnivoreSession.selectionSummary(collectionList, Number(timerInput.value), Number(lengthInput.value));
    document.getElementById('summary-main').textContent =
      `${sum.collections} collections · ${sum.images.toLocaleString()} images`;
    document.getElementById('summary-sub').textContent =
      `${lengthInput.value} images × ${OmnivoreSession.formatTime(Number(timerInput.value))} ≈ ${sum.minutes} min`;
  }

  function syncQuickButtons() {
    document.querySelectorAll('[data-timer]').forEach((b) =>
      b.classList.toggle('active', b.dataset.timer === String(timerInput.value)));
    document.querySelectorAll('[data-session]').forEach((b) =>
      b.classList.toggle('active', b.dataset.session === String(lengthInput.value)));
  }

  function afterInputChange() {
    syncQuickButtons();
    renderSummary();
  }

  function renderTagFilters() {
    const all = [...OmnivoreFilters.collectTags(collectionList)].sort();
    for (const t of [...includeTags]) if (!all.includes(t)) includeTags.delete(t);
    for (const t of [...excludeTags]) if (!all.includes(t)) excludeTags.delete(t);
    tagFiltersEl.replaceChildren();
    if (all.length === 0) {
      const span = document.createElement('span');
      span.className = 'filter-hint';
      span.textContent = 'No tags yet';
      tagFiltersEl.appendChild(span);
    }
    for (const t of all) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className =
        'filter-tag' + (includeTags.has(t) ? ' active' : '') + (excludeTags.has(t) ? ' excluded' : '');
      el.textContent = (includeTags.has(t) ? '+ ' : excludeTags.has(t) ? '− ' : '') + t;
      el.addEventListener('click', () => {
        const next = OmnivoreFilters.cycleTag([...includeTags], [...excludeTags], t);
        includeTags.clear();
        next.includeTags.forEach((x) => includeTags.add(x));
        excludeTags.clear();
        next.excludeTags.forEach((x) => excludeTags.add(x));
        refreshFilters();
      });
      tagFiltersEl.appendChild(el);
    }
    regexBtn.classList.toggle('active', useRegex);
  }

  function setReorderMode(on) {
    reorderMode = on;
    reorderBtn.textContent = on ? 'Done' : 'Reorder';
    reorderBtn.classList.toggle('active', on);
    grid.classList.toggle('active', on);
  }

  reorderBtn.addEventListener('click', () => {
    librarySelection.clear();
    setReorderMode(!reorderMode);
    renderCollections();
  });

  function refreshFilters() {
    if (filtersActive() && reorderMode) setReorderMode(false);
    reorderBtn.disabled = filtersActive();
    renderCollections();
    renderTagFilters();
  }

  textInput.addEventListener('input', () => {
    textFilter = textInput.value;
    refreshFilters();
  });
  textInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      textInput.value = '';
      textFilter = '';
      refreshFilters();
    }
  });
  regexBtn.addEventListener('click', () => {
    useRegex = !useRegex;
    refreshFilters();
    savePref({ useRegex });
  });
  clearBtn.addEventListener('click', () => {
    includeTags.clear();
    excludeTags.clear();
    textFilter = '';
    textInput.value = '';
    refreshFilters();
  });

  function closeTagMenu() {
    tagMenu.hidden = true;
    tagMenuId = null;
  }

  function renderTagMenu() {
    const c = collectionList.find((x) => x.id === tagMenuId);
    if (!c) {
      closeTagMenu();
      return;
    }
    tagMenuTitle.textContent = c.name;
    tagMenuTags.replaceChildren();
    for (const t of [...OmnivoreFilters.collectTags(collectionList)].sort()) {
      const chip = document.createElement('span');
      const has = c.tags.includes(t);
      chip.className = 'menu-chip' + (has ? ' on' : '');
      chip.textContent = t;
      chip.addEventListener('click', () => editTags([c.id], t, has ? 'remove' : 'add', tagMenuError));
      tagMenuTags.appendChild(chip);
    }
  }

  async function editTags(ids, tag, action, errorEl) {
    try {
      const { changed } = await postJson('/api/collections/tags', { ids, tag, action });
      await loadCollections();
      return changed;
    } catch (err) {
      errorEl.textContent = err.message;
      return null;
    }
  }

  function openTagMenu(c, x, y) {
    tagMenuId = c.id;
    tagMenuError.textContent = '';
    tagMenuInput.value = '';
    renderTagMenu();
    tagMenu.style.left = `${x}px`;
    tagMenu.style.top = `${y}px`;
    tagMenu.hidden = false;
  }

  async function addFromTagMenu() {
    const v = OmnivoreFilters.validateTagName(tagMenuInput.value);
    if (!v.ok) {
      tagMenuError.textContent = v.error;
      return;
    }
    tagMenuError.textContent = '';
    const changed = await editTags([tagMenuId], v.name, 'add', tagMenuError);
    if (changed !== null) tagMenuInput.value = '';
  }
  document.getElementById('tag-menu-add').addEventListener('click', addFromTagMenu);
  tagMenuInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addFromTagMenu();
  });
  document.getElementById('tag-menu-close').addEventListener('click', closeTagMenu);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!tagMenu.hidden) closeTagMenu();
    if (!massTag.hidden) massTag.hidden = true;
    if (!setMenu.hidden) setMenu.hidden = true;
  });
  document.addEventListener('mousedown', (e) => {
    if (!tagMenu.hidden && !tagMenu.contains(e.target)) closeTagMenu();
    if (!setMenu.hidden && !setMenu.contains(e.target) && e.target !== setMenuBtn) setMenu.hidden = true;
  });

  const setMenu = document.getElementById('set-menu');
  const setMenuBtn = document.getElementById('set-menu-btn');
  setMenuBtn.addEventListener('click', () => {
    setMenu.hidden = !setMenu.hidden;
  });
  setMenu.addEventListener('click', (e) => {
    if (e.target.closest('button')) setMenu.hidden = true;
  });

  // Modes
  function setMode(mode) {
    if (mode !== 'library') {
      if (reorderMode) setReorderMode(false);
      browserBackdrop.hidden = true;
      closeTagMenu();
      librarySelection.clear();
      massTag.hidden = true;
    }
    document.body.dataset.mode = mode;
    document.querySelectorAll('#mode-tabs a').forEach((a) => {
      const on = a.dataset.mode === mode;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    // Tiles differ per mode (✓ box and ⋯ only in Library), so rebuild them;
    // before the first load the list is empty and there is nothing to rebuild.
    if (collectionList.length > 0) renderCollections();
    else renderSelectionBar();
  }
  function modeFromHash() {
    setMode(location.hash === '#library' ? 'library' : 'practice');
  }
  window.addEventListener('hashchange', modeFromHash);

  function openMassTag(mode) {
    massMode = mode;
    const chosen = collectionList.filter((c) => librarySelection.has(c.id));
    massTagError.textContent = '';
    massTagInput.value = '';
    const add = mode === 'add';
    massTagTitle.textContent = add ? 'Add tag to selected' : 'Remove tag from selected';
    massTagInput.hidden = !add;
    massTagCreate.hidden = !add;
    const tags = add
      ? [...OmnivoreFilters.collectTags(collectionList)]
      : [...OmnivoreFilters.collectTags(chosen)];
    massTagTags.replaceChildren();
    for (const t of tags.sort()) {
      const chip = document.createElement('span');
      chip.className = 'menu-chip';
      chip.textContent = t;
      chip.addEventListener('click', () => applyMassTag(t));
      massTagTags.appendChild(chip);
    }
    massTag.hidden = false;
  }

  async function applyMassTag(tag) {
    const ids = selectedIds();
    const action = massMode;
    const changed = await editTags(ids, tag, action, massTagError);
    if (changed === null) return;
    massTag.hidden = true;
    status.textContent =
      action === 'add'
        ? `Added "${tag}" to ${changed} collection(s)`
        : `Removed "${tag}" from ${changed} collection(s)`;
  }

  massAddBtn.addEventListener('click', () => openMassTag('add'));
  massRemoveBtn.addEventListener('click', () => openMassTag('remove'));
  massTagCreate.addEventListener('click', () => {
    const v = OmnivoreFilters.validateTagName(massTagInput.value);
    if (!v.ok) {
      massTagError.textContent = v.error;
      return;
    }
    applyMassTag(v.name);
  });
  massTagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') massTagCreate.click();
  });
  document.getElementById('mass-tag-close').addEventListener('click', () => {
    massTag.hidden = true;
  });

  async function dropOn(fromId, toId) {
    const current = collectionList.map((c) => c.id);
    const next = OmnivoreOrder.moveId(current, fromId, toId);
    if (next.every((id, i) => id === current[i])) return;
    const byId = new Map(collectionList.map((c) => [c.id, c]));
    collectionList = next.map((id) => byId.get(id));
    renderCollections();
    try {
      await sendJson('PUT', '/api/collections/order', { ids: next });
    } catch (err) {
      status.textContent = `Failed to save order: ${err.message}`;
      await loadCollections();
    }
  }

  function renderCollections() {
    renderGrid();
    renderSelectionBar();
  }

  function renderGrid() {
    grid.replaceChildren();
    updateMassButtons();
    const visible = filtered();
    document.getElementById('shown-count').textContent = `showing ${visible.length} of ${collectionList.length}`;
    if (collectionList.length === 0) {
      const p = document.createElement('p');
      p.textContent = 'No collections yet';
      grid.appendChild(p);
      return;
    }
    if (visible.length === 0) {
      const p = document.createElement('p');
      p.textContent = 'No collections match the filters';
      grid.appendChild(p);
      return;
    }
    for (const c of visible) {
      const tile = document.createElement('div');
      const libTile = isLibrary() && !reorderMode;
      const isChecked = libTile && librarySelection.has(c.id);
      tile.className = 'tile' + (c.enabled ? ' active' : '') + (isChecked ? ' checked' : '');
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = `/api/collections/${c.id}/thumb`;
      img.alt = '';
      const name = document.createElement('div');
      name.className = 'tile-name';
      name.textContent = c.name;
      const count = document.createElement('div');
      count.className = 'tile-count';
      count.textContent = `${c.imageCount} images`;
      const tagsRow = document.createElement('div');
      tagsRow.className = 'tile-tags';
      for (const t of c.tags) {
        const chip = document.createElement('span');
        chip.className = 'tag-chip';
        chip.textContent = t;
        tagsRow.appendChild(chip);
      }
      tile.append(img, name, count, tagsRow);
      let check = null;
      if (libTile) {
        check = document.createElement('span');
        check.className = 'tile-check';
        check.setAttribute('aria-hidden', 'true');
        check.textContent = isChecked ? '✓' : '';
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'tile-more';
        more.setAttribute('aria-label', `More for ${c.name}`);
        more.textContent = '⋯';
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          const r = more.getBoundingClientRect();
          openTagMenu(c, r.left, r.bottom + 4);
        });
        tile.append(check, more);
      }
      if (reorderMode) {
        tile.draggable = true;
        tile.dataset.id = c.id;
        tile.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/plain', String(c.id));
          e.dataTransfer.effectAllowed = 'move';
          tile.classList.add('dragging');
        });
        tile.addEventListener('dragend', () => tile.classList.remove('dragging'));
        tile.addEventListener('dragover', (e) => e.preventDefault());
        tile.addEventListener('drop', (e) => {
          e.preventDefault();
          dropOn(Number(e.dataTransfer.getData('text/plain')), c.id);
        });
      }
      tile.addEventListener('click', async () => {
        if (reorderMode) return;
        if (isLibrary()) {
          const on = !librarySelection.has(c.id);
          if (on) librarySelection.add(c.id);
          else librarySelection.delete(c.id);
          tile.classList.toggle('checked', on);
          if (check) check.textContent = on ? '✓' : '';
          renderSelectionBar();
          return;
        }
        const next = !c.enabled;
        c.enabled = next;
        tile.classList.toggle('active', next);
        updateMassButtons();
        try {
          await patchJson(`/api/collections/${c.id}`, { enabled: next });
        } catch (err) {
          c.enabled = !next;
          tile.classList.toggle('active', !next);
          updateMassButtons();
          status.textContent = `Failed to update collection: ${err.message}`;
        }
      });
      grid.appendChild(tile);
    }
  }

  deleteBtn.addEventListener('click', async () => {
    const chosen = collectionList.filter((c) => librarySelection.has(c.id));
    const n = chosen.length;
    if (n === 0) return;
    const lines = chosen.slice(0, 10).map((c) => c.name);
    if (n > 10) lines.push(`…and ${n - 10} more`);
    const first = await confirmDialog(`Delete ${countText(n)}?\n\n${lines.join('\n')}`, 'Delete');
    if (!first) return;
    const second = await confirmDialog(
      `Permanently delete ${countText(n)}? Their tags and practice set memberships are removed. This cannot be undone.`,
      'Delete permanently',
      true
    );
    if (!second) return;
    try {
      await postJson('/api/collections/delete', { ids: chosen.map((c) => c.id) });
      librarySelection.clear();
      await loadCollections();
      await loadPracticeSets();
      status.textContent = `Deleted ${countText(n)}`;
    } catch (err) {
      status.textContent = `Delete failed: ${err.message}`;
    }
  });

  function rescanMessage(results, names) {
    const failed = results.filter((r) => r.error);
    let msg = `Rescanned ${countText(results.length)}`;
    if (failed.length > 0) {
      msg += `; failed: ${failed.map((r) => `${names.get(r.id) || r.id} (${r.error})`).join(', ')}`;
    }
    return msg;
  }

  rescanSelectedBtn.addEventListener('click', async () => {
    rescanSelectedBtn.disabled = true;
    status.textContent = 'Rescanning…';
    const names = new Map(collectionList.map((c) => [c.id, c.name]));
    const results = [];
    for (const id of selectedIds()) {
      try {
        const res = await postJson(`/api/collections/${id}/rescan`, {});
        results.push({ id, imageCount: res.imageCount });
      } catch (err) {
        results.push({ id, error: err.message });
      }
    }
    await loadCollections();
    status.textContent = rescanMessage(results, names);
    rescanSelectedBtn.disabled = false;
  });

  rescanAllBtn.addEventListener('click', async () => {
    rescanAllBtn.disabled = true;
    status.textContent = 'Rescanning…';
    try {
      const { results } = await postJson('/api/rescan', {});
      const names = new Map(collectionList.map((c) => [c.id, c.name]));
      await loadCollections();
      status.textContent = rescanMessage(results, names);
    } catch (err) {
      status.textContent = `Rescan failed: ${err.message}`;
    } finally {
      rescanAllBtn.disabled = false;
    }
  });

  tagMenuRescan.addEventListener('click', async () => {
    const id = tagMenuId;
    if (id === null) return;
    const c = collectionList.find((x) => x.id === id);
    tagMenuError.textContent = '';
    try {
      const res = await postJson(`/api/collections/${id}/rescan`, {});
      await loadCollections();
      status.textContent = `Rescanned "${c ? c.name : id}": ${res.imageCount} images`;
    } catch (err) {
      tagMenuError.textContent = err.message;
    }
  });

  async function loadCollections() {
    try {
      const { collections } = await getJson('/api/collections');
      collectionList = collections;
      for (const id of [...librarySelection]) {
        if (!collectionList.some((c) => c.id === id)) librarySelection.delete(id);
      }
      renderCollections();
      renderTagFilters();
      if (tagMenuId !== null && !tagMenu.hidden) renderTagMenu();
    } catch (err) {
      grid.replaceChildren();
      const p = document.createElement('p');
      p.textContent = `Failed to load collections: ${err.message}`;
      grid.appendChild(p);
    }
  }

  async function setAllEnabled(enabled, list = collectionList) {
    try {
      await postJson('/api/collections/enabled', {
        ids: list.map((c) => c.id),
        enabled,
      });
      await loadCollections();
    } catch (err) {
      status.textContent = `Failed to update collections: ${err.message}`;
    }
  }
  document.getElementById('select-shown').addEventListener('click', () => setAllEnabled(true, filtered()));
  document.getElementById('select-none').addEventListener('click', () => setAllEnabled(false));

  function savePref(patch) {
    return patchJson('/api/prefs', patch).catch((err) => {
      status.textContent = `Failed to save setting: ${err.message}`;
    });
  }

  function setIconSize(size) {
    grid.className = `size-${size}`;
    iconSizeBtns.forEach((b) => b.classList.toggle('active', b.dataset.size === size));
  }
  iconSizeBtns.forEach((b) =>
    b.addEventListener('click', () => {
      setIconSize(b.dataset.size);
      savePref({ iconSize: b.dataset.size });
    })
  );

  function clampInput(input) {
    const min = Number(input.min);
    const max = Number(input.max);
    let v = Math.round(Number(input.value));
    if (!Number.isFinite(v)) v = Number(input.defaultValue);
    v = Math.min(max, Math.max(min, v));
    input.value = v;
    return v;
  }
  timerInput.addEventListener('change', () => {
    savePref({ timerDuration: clampInput(timerInput) });
    afterInputChange();
  });
  lengthInput.addEventListener('change', () => {
    savePref({ sessionLength: clampInput(lengthInput) });
    afterInputChange();
  });
  timerInput.addEventListener('input', afterInputChange);
  lengthInput.addEventListener('input', afterInputChange);
  document.querySelectorAll('[data-timer]').forEach((b) =>
    b.addEventListener('click', () => {
      timerInput.value = b.dataset.timer;
      savePref({ timerDuration: clampInput(timerInput) });
      afterInputChange();
    })
  );
  document.querySelectorAll('[data-session]').forEach((b) =>
    b.addEventListener('click', () => {
      lengthInput.value = b.dataset.session;
      savePref({ sessionLength: clampInput(lengthInput) });
      afterInputChange();
    })
  );

  // Practice sets
  let practiceSets = [];
  let currentSetId = null;
  const setSelect = document.getElementById('practice-set-select');
  const saveSetBtn = document.getElementById('save-set');
  const updateSetBtn = document.getElementById('update-set');
  const deleteSetBtn = document.getElementById('delete-set');
  const saveDialog = document.getElementById('save-set-dialog');
  const saveCount = document.getElementById('save-set-count');
  const saveName = document.getElementById('save-set-name');
  const saveError = document.getElementById('save-set-error');
  const saveConfirm = document.getElementById('save-set-confirm');
  const saveCancel = document.getElementById('save-set-cancel');

  function enabledIds() {
    return collectionList.filter((c) => c.enabled).map((c) => c.id);
  }

  function countText(n) {
    return `${n} collection(s)`;
  }

  function currentSet() {
    return practiceSets.find((s) => s.id === currentSetId) || null;
  }

  function updateSetButtons() {
    const hasSel = collectionList.some((c) => c.enabled);
    saveSetBtn.disabled = !hasSel;
    updateSetBtn.disabled = !hasSel || currentSetId === null;
    deleteSetBtn.disabled = currentSetId === null;
  }

  function renderSetSelect() {
    setSelect.replaceChildren();
    const first = document.createElement('option');
    first.value = '';
    first.textContent = 'Select Practice Set...';
    setSelect.appendChild(first);
    for (const s of practiceSets) {
      const o = document.createElement('option');
      o.value = String(s.id);
      o.textContent = s.name;
      setSelect.appendChild(o);
    }
    setSelect.value = currentSetId === null ? '' : String(currentSetId);
    updateSetButtons();
  }

  async function loadPracticeSets() {
    try {
      const { practiceSets: list } = await getJson('/api/practice-sets');
      practiceSets = list;
      if (currentSetId !== null && !currentSet()) currentSetId = null;
    } catch (err) {
      status.textContent = `Practice set error: ${err.message}`;
    }
    renderSetSelect();
  }

  setSelect.addEventListener('change', async () => {
    if (setSelect.value === '') {
      currentSetId = null;
      updateSetButtons();
      savePref({ currentPracticeSet: null });
      return;
    }
    const id = Number(setSelect.value);
    try {
      const result = await sendJson('POST', `/api/practice-sets/${id}/load`, undefined);
      currentSetId = id;
      await loadCollections();
      status.textContent = `Loaded "${result.name}" (${countText(result.enabledCount)})`;
    } catch (err) {
      status.textContent = `Practice set error: ${err.message}`;
      setSelect.value = currentSetId === null ? '' : String(currentSetId);
    }
    updateSetButtons();
  });

  function closeSaveDialog() {
    saveDialog.hidden = true;
    document.removeEventListener('keydown', onSaveKey, true);
  }

  function onSaveKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeSaveDialog();
    }
  }

  saveSetBtn.addEventListener('click', () => {
    saveCount.textContent = `${countText(enabledIds().length)} selected`;
    saveName.value = '';
    saveError.textContent = '';
    saveDialog.hidden = false;
    document.addEventListener('keydown', onSaveKey, true);
    saveName.focus();
  });

  saveCancel.addEventListener('click', closeSaveDialog);

  async function doSaveSet() {
    const v = OmnivoreFilters.validatePracticeSetName(saveName.value);
    if (!v.ok) {
      saveError.textContent = v.error;
      return;
    }
    saveError.textContent = '';
    const ids = enabledIds();
    try {
      let result;
      try {
        result = await postJson('/api/practice-sets', { name: v.name, ids });
      } catch (err) {
        if (err.status !== 409) throw err;
        const ok = await confirmDialog(
          `A practice set named "${v.name}" already exists. Overwrite it?`,
          'Overwrite'
        );
        if (!ok) return;
        result = await postJson('/api/practice-sets', { name: v.name, ids, overwrite: true });
      }
      closeSaveDialog();
      currentSetId = result.id;
      savePref({ currentPracticeSet: result.id });
      await loadPracticeSets();
      status.textContent = `Saved "${result.name}" with ${countText(result.collectionCount)}`;
    } catch (err) {
      closeSaveDialog();
      status.textContent = `Practice set error: ${err.message}`;
    }
  }

  saveConfirm.addEventListener('click', doSaveSet);
  saveName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doSaveSet();
    }
  });

  updateSetBtn.addEventListener('click', async () => {
    const set = currentSet();
    if (!set) return;
    const ids = enabledIds();
    const ok = await confirmDialog(
      `Update practice set "${set.name}" with current selection (${countText(ids.length)})?`,
      'Update'
    );
    if (!ok) return;
    try {
      const result = await sendJson('PUT', `/api/practice-sets/${set.id}`, { ids });
      await loadPracticeSets();
      status.textContent = `Updated "${result.name}" with ${countText(result.collectionCount)}`;
    } catch (err) {
      status.textContent = `Practice set error: ${err.message}`;
    }
  });

  deleteSetBtn.addEventListener('click', async () => {
    const set = currentSet();
    if (!set) return;
    const ok = await confirmDialog(
      `Delete practice set "${set.name}"? This cannot be undone.`,
      'Delete',
      true
    );
    if (!ok) return;
    try {
      await sendJson('DELETE', `/api/practice-sets/${set.id}`);
      currentSetId = null;
      await loadPracticeSets();
      status.textContent = `Deleted practice set "${set.name}"`;
    } catch (err) {
      status.textContent = `Practice set error: ${err.message}`;
    }
  });

  async function loadPrefs() {
    try {
      const { prefs } = await getJson('/api/prefs');
      timerInput.value = prefs.timerDuration;
      lengthInput.value = prefs.sessionLength;
      setIconSize(prefs.iconSize);
      useRegex = prefs.useRegex === true;
      regexBtn.classList.toggle('active', useRegex);
      currentSetId = prefs.currentPracticeSet ?? null;
      syncQuickButtons();
    } catch (err) {
      status.textContent = `Failed to load settings: ${err.message}`;
    }
  }

  // Session
  let sessionImages = [];
  let sessionIndex = 0;
  let remaining = 0;
  let paused = false;
  let sessionTimer = null;
  let timerDuration = 60;
  let view = OmnivoreZoom.resetView();
  let drag = null;

  function applyView() {
    sessionImage.style.transform = OmnivoreZoom.transformFor(view);
  }

  function centreOffset(e) {
    const r = sessionEl.getBoundingClientRect();
    return [e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)];
  }

  function renderCountdown() {
    countdownEl.textContent = OmnivoreSession.formatTime(remaining);
    countdownEl.className = OmnivoreSession.timerLevel(remaining);
  }

  function showImage() {
    const img = sessionImages[sessionIndex];
    sessionImage.src = `/api/images/${img.id}`;
    sessionImage.alt = img.name;
    counterEl.textContent = `${sessionIndex + 1} / ${sessionImages.length}`;
    const upcoming = sessionImages[sessionIndex + 1];
    if (upcoming) new Image().src = `/api/images/${upcoming.id}`;
    remaining = timerDuration;
    renderCountdown();
  }

  function endSession() {
    clearInterval(sessionTimer);
    sessionTimer = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    sessionEl.hidden = true;
    sessionImage.removeAttribute('src');
    drag = null;
    sessionImage.classList.remove('dragging');
    appEl.hidden = false;
  }

  function nextImage() {
    if (sessionIndex + 1 >= sessionImages.length) {
      endSession();
      return;
    }
    sessionIndex++;
    showImage();
  }

  function prevImage() {
    if (sessionIndex === 0) return;
    sessionIndex--;
    showImage();
  }

  function tick() {
    if (paused) return;
    remaining--;
    if (remaining <= 0) {
      nextImage();
      return;
    }
    renderCountdown();
  }

  document.getElementById('start-session').addEventListener('click', async () => {
    sessionMessage.textContent = '';
    try {
      const count = clampInput(lengthInput);
      timerDuration = clampInput(timerInput);
      const { images } = await postJson('/api/session', { count });
      if (images.length === 0) {
        sessionMessage.textContent = 'Select at least one collection.';
        return;
      }
      sessionImages = images;
      sessionIndex = 0;
      paused = false;
      pauseBtn.textContent = 'Pause';
      appEl.hidden = true;
      sessionEl.hidden = false;
      view = OmnivoreZoom.resetView();
      applyView();
      showImage();
      clearInterval(sessionTimer);
      sessionTimer = setInterval(tick, 1000);
    } catch (err) {
      sessionMessage.textContent = `Failed to start: ${err.message}`;
    }
  });

  document.getElementById('prev-image').addEventListener('click', prevImage);
  document.getElementById('next-image').addEventListener('click', nextImage);
  document.getElementById('end-session').addEventListener('click', endSession);
  pauseBtn.addEventListener('click', () => {
    paused = !paused;
    pauseBtn.textContent = paused ? 'Resume' : 'Pause';
  });
  if (!document.fullscreenEnabled) fullscreenBtn.hidden = true;
  fullscreenBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  });

  sessionImage.addEventListener('wheel', (e) => {
    e.preventDefault();
    view = OmnivoreZoom.wheelZoom(view, e.deltaY, ...centreOffset(e));
    applyView();
  }, { passive: false });
  sessionImage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    sessionImage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    sessionImage.classList.add('dragging');
  });
  sessionImage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    view = OmnivoreZoom.panBy(view, e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX;
    drag.y = e.clientY;
    applyView();
  });
  function endDrag(e) {
    if (drag && e.pointerId === drag.id) {
      drag = null;
      sessionImage.classList.remove('dragging');
    }
  }
  sessionImage.addEventListener('pointerup', endDrag);
  sessionImage.addEventListener('pointercancel', endDrag);
  sessionImage.addEventListener('dblclick', () => {
    view = OmnivoreZoom.resetView();
    applyView();
  });

  function updateSelection() {
    countEl.textContent = `${selected.size} selected`;
    addBtn.disabled = adding || selected.size === 0;
  }

  function renderBreadcrumb(relPath) {
    breadcrumb.replaceChildren();
    const root = document.createElement('a');
    root.textContent = 'Library';
    root.addEventListener('click', () => openFolder(''));
    breadcrumb.appendChild(root);
    const segments = relPath === '' ? [] : relPath.split('/');
    segments.forEach((seg, i) => {
      const sep = document.createElement('span');
      sep.className = 'sep';
      sep.textContent = '/';
      breadcrumb.appendChild(sep);
      const a = document.createElement('a');
      a.textContent = seg;
      const target = segments.slice(0, i + 1).join('/');
      a.addEventListener('click', () => openFolder(target));
      breadcrumb.appendChild(a);
    });
  }

  async function openFolder(relPath) {
    browserStatus.textContent = '';
    try {
      const data = await getJson('/api/library?path=' + encodeURIComponent(relPath));
      currentPath = data.path;
      renderBreadcrumb(data.path);
      upBtn.disabled = data.parent === null;
      upBtn.onclick = () => {
        if (data.parent !== null) openFolder(data.parent);
      };
      foldersEl.replaceChildren();
      if (data.folders.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'No subfolders';
        foldersEl.appendChild(li);
      }
      for (const f of data.folders) {
        const li = document.createElement('li');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        if (f.added) {
          cb.disabled = true;
        } else {
          cb.checked = selected.has(f.path);
          cb.addEventListener('change', () => {
            if (cb.checked) selected.add(f.path);
            else selected.delete(f.path);
            updateSelection();
          });
        }
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = f.name;
        name.addEventListener('click', () => openFolder(f.path));
        li.append(cb, name);
        if (f.added) {
          const tag = document.createElement('span');
          tag.className = 'added';
          tag.textContent = 'added';
          li.appendChild(tag);
        }
        foldersEl.appendChild(li);
      }
      updateSelection();
    } catch (err) {
      browserStatus.textContent = `Failed to load folder: ${err.message}`;
    }
  }

  function summarize(results) {
    const ok = results.filter((r) => !r.error);
    const skipped = results
      .filter((r) => r.error)
      .map((r) => `${r.path} (${ERROR_WORDS[r.error] || r.error})`);
    let text = `Added ${ok.length}.`;
    if (skipped.length) text += ` Skipped: ${skipped.join(', ')}`;
    return text;
  }

  addBtn.addEventListener('click', async () => {
    if (adding || selected.size === 0) return;
    adding = true;
    addBtn.disabled = true;
    addBtn.textContent = 'Adding…';
    try {
      const { results } = await getJson('/api/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: [...selected] }),
      });
      selected.clear();
      await openFolder(currentPath);
      browserStatus.textContent = summarize(results);
      await loadCollections();
    } catch (err) {
      browserStatus.textContent = `Failed to add: ${err.message}`;
    } finally {
      adding = false;
      addBtn.textContent = 'Add selected';
      updateSelection();
    }
  });

  document.getElementById('add-folders').addEventListener('click', () => {
    browserBackdrop.hidden = false;
    openFolder(currentPath);
  });
  closeBtn.addEventListener('click', () => {
    browserBackdrop.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !adding && !browserBackdrop.hidden) browserBackdrop.hidden = true;
  });
  browserBackdrop.addEventListener('mousedown', (e) => {
    if (e.target === browserBackdrop) browserBackdrop.hidden = true;
  });

  function startApp() {
    loginForm.hidden = true;
    appEl.hidden = false;
    checkHealth();
    modeFromHash();
    reorderBtn.disabled = filtersActive();
    loadPrefs().then(loadPracticeSets).then(loadCollections);
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.textContent = '';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: loginPassword.value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        loginError.textContent = data.error || `HTTP ${res.status}`;
        return;
      }
      loginPassword.value = '';
      startApp();
    } catch {
      loginError.textContent = 'Server unreachable';
    }
  });

  document.getElementById('logout').addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  });

  fetch('/api/session')
    .then((res) => res.json())
    .then((data) => {
      if (data.authenticated) startApp();
      else loginForm.hidden = false;
    })
    .catch(() => {
      status.textContent = 'Server unreachable';
      appEl.hidden = false;
    });
});
