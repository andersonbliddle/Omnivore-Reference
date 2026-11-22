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
        status.textContent = data.ok === true ? 'Server OK' : 'Server error';
      })
      .catch(() => {
        status.textContent = 'Server unreachable';
      });
  }

  const browser = document.getElementById('browser');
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
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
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

  let collectionList = [];

  function renderCollections() {
    grid.replaceChildren();
    if (collectionList.length === 0) {
      const p = document.createElement('p');
      p.textContent = 'No collections yet';
      grid.appendChild(p);
      return;
    }
    for (const c of collectionList) {
      const tile = document.createElement('div');
      tile.className = 'tile' + (c.enabled ? ' active' : '');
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
      tile.append(img, name, count);
      tile.addEventListener('click', async () => {
        const next = !c.enabled;
        c.enabled = next;
        tile.classList.toggle('active', next);
        try {
          await patchJson(`/api/collections/${c.id}`, { enabled: next });
        } catch (err) {
          c.enabled = !next;
          tile.classList.toggle('active', !next);
          status.textContent = `Failed to update collection: ${err.message}`;
        }
      });
      grid.appendChild(tile);
    }
  }

  async function loadCollections() {
    try {
      const { collections } = await getJson('/api/collections');
      collectionList = collections;
      renderCollections();
    } catch (err) {
      grid.replaceChildren();
      const p = document.createElement('p');
      p.textContent = `Failed to load collections: ${err.message}`;
      grid.appendChild(p);
    }
  }

  async function setAllEnabled(enabled) {
    try {
      await postJson('/api/collections/enabled', {
        ids: collectionList.map((c) => c.id),
        enabled,
      });
      await loadCollections();
    } catch (err) {
      status.textContent = `Failed to update collections: ${err.message}`;
    }
  }
  document.getElementById('select-all').addEventListener('click', () => setAllEnabled(true));
  document.getElementById('deselect-all').addEventListener('click', () => setAllEnabled(false));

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
  timerInput.addEventListener('change', () => savePref({ timerDuration: clampInput(timerInput) }));
  lengthInput.addEventListener('change', () => savePref({ sessionLength: clampInput(lengthInput) }));
  document.querySelectorAll('[data-timer]').forEach((b) =>
    b.addEventListener('click', () => {
      timerInput.value = b.dataset.timer;
      savePref({ timerDuration: clampInput(timerInput) });
    })
  );
  document.querySelectorAll('[data-session]').forEach((b) =>
    b.addEventListener('click', () => {
      lengthInput.value = b.dataset.session;
      savePref({ sessionLength: clampInput(lengthInput) });
    })
  );

  async function loadPrefs() {
    try {
      const { prefs } = await getJson('/api/prefs');
      timerInput.value = prefs.timerDuration;
      lengthInput.value = prefs.sessionLength;
      setIconSize(prefs.iconSize);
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
    browser.hidden = false;
    openFolder(currentPath);
  });
  closeBtn.addEventListener('click', () => {
    browser.hidden = true;
  });

  function startApp() {
    loginForm.hidden = true;
    appEl.hidden = false;
    checkHealth();
    loadPrefs().then(loadCollections);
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
