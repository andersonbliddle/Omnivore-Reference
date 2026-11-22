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

  const collectionsEl = document.getElementById('collections');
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

  async function loadCollections() {
    try {
      const { collections } = await getJson('/api/collections');
      collectionsEl.replaceChildren();
      if (collections.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'No collections yet';
        collectionsEl.appendChild(li);
        return;
      }
      for (const c of collections) {
        const li = document.createElement('li');
        li.textContent = `${c.name} — ${c.imageCount} images`;
        collectionsEl.appendChild(li);
      }
    } catch (err) {
      collectionsEl.replaceChildren();
      const li = document.createElement('li');
      li.textContent = `Failed to load collections: ${err.message}`;
      collectionsEl.appendChild(li);
    }
  }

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
    loadCollections();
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
