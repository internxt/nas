'use strict';

const POLL_INTERVAL_MS = 2000;
const STATUS_LABELS = {
  syncing: 'Sincronizando',
  paused: 'En pausa',
  error: 'Error',
};

const $ = (id) => document.getElementById(id);
let pollTimer;
let dialogPath = '';
let dialogParent = null;

// Relative URLs on purpose: on Synology this page is served under DSM's proxy path.
async function api(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error?.message ?? `Error HTTP ${response.status}`);
    error.code = data.error?.code;
    throw error;
  }
  return data;
}

function show(element, visible) {
  element.hidden = !visible;
}

function showError(element, error) {
  element.textContent = error ? error.message ?? String(error) : '';
  show(element, Boolean(error));
}

function formatTime(iso) {
  return new Date(iso).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
}

function render(state) {
  show($('loading'), false);
  const loggedIn = Boolean(state.account);
  show($('login-view'), !loggedIn);
  show($('app-view'), loggedIn);
  show($('account'), loggedIn);
  if (!loggedIn) {
    stopPolling();
    return;
  }
  startPolling();
  $('account-email').textContent = state.account.email;

  const hasFolder = Boolean(state.settings.localRootPath);
  const pill = $('status-pill');
  pill.textContent = STATUS_LABELS[state.status] ?? (state.running ? 'Al día' : 'Detenida');
  pill.dataset.status = state.running ? state.status : 'stopped';

  const { processedItems, totalItems } = state.progress;
  const syncing = state.status === 'syncing' && totalItems > 0;
  show($('progress'), syncing);
  $('progress-bar').style.width = syncing ? `${Math.round((processedItems / totalItems) * 100)}%` : '0';
  $('status-detail').textContent = syncing
    ? `${processedItems} de ${totalItems} cambios aplicados`
    : !hasFolder
      ? 'Elige una carpeta del NAS para empezar.'
      : state.running
        ? 'La sincronización está activa y revisa cambios automáticamente.'
        : 'La sincronización está detenida.';

  showError(
    $('sync-error'),
    state.lastError ? new Error(`${formatTime(state.lastError.at)}: ${state.lastError.message}`) : null,
  );

  show($('start'), !state.running);
  $('start').disabled = !hasFolder;
  show($('stop'), state.running);
  show($('pause'), state.running && state.status !== 'paused');
  show($('resume'), state.running && state.status === 'paused');

  $('folder-path').textContent = hasFolder ? state.settings.localRootPath : 'Ninguna carpeta seleccionada';

  for (const input of document.querySelectorAll('input[name="syncMode"]')) {
    input.checked = input.value === state.settings.syncMode;
  }

  const list = $('activity');
  list.replaceChildren(
    ...state.recent.map((item) => {
      const li = document.createElement('li');
      const direction = document.createElement('span');
      direction.className = 'direction';
      direction.textContent = item.direction === 'upload' ? 'Subido' : 'Descargado';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item.path;
      const time = document.createElement('time');
      time.textContent = formatTime(item.at);
      li.append(direction, name, time);
      return li;
    }),
  );
  show($('activity-empty'), state.recent.length === 0);
}

async function refresh() {
  try {
    render(await api('GET', 'api/state'));
  } catch (error) {
    console.error(error);
  }
}

function startPolling() {
  if (!pollTimer) pollTimer = setInterval(refresh, POLL_INTERVAL_MS);
}

function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = undefined;
}

async function runAction(button, request) {
  button.disabled = true;
  try {
    render(await request());
  } catch (error) {
    showError($('sync-error'), error);
  } finally {
    button.disabled = false;
  }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('login-submit');
  const fields = Object.fromEntries(new FormData(form));
  showError($('login-error'), null);
  submit.disabled = true;
  try {
    const state = await api('POST', 'api/login', fields);
    form.reset();
    show($('tfa-field'), false);
    render(state);
  } catch (error) {
    if (error.code === 'two-factor-required') {
      show($('tfa-field'), true);
      form.elements.twoFactorCode.focus();
    }
    showError($('login-error'), error);
  } finally {
    submit.disabled = false;
  }
});

$('logout').addEventListener('click', (event) => {
  if (!confirm('¿Cerrar sesión? La sincronización se detendrá en este NAS.')) return;
  runAction(event.currentTarget, () => api('POST', 'api/logout'));
});

$('start').addEventListener('click', (event) => runAction(event.currentTarget, () => api('POST', 'api/sync/start')));
$('stop').addEventListener('click', (event) => runAction(event.currentTarget, () => api('POST', 'api/sync/stop')));
$('pause').addEventListener('click', (event) => runAction(event.currentTarget, () => api('POST', 'api/sync/pause')));
$('resume').addEventListener('click', (event) => runAction(event.currentTarget, () => api('POST', 'api/sync/resume')));

$('modes').addEventListener('change', (event) => {
  runAction(event.target, () => api('PUT', 'api/settings', { syncMode: event.target.value }));
});

async function loadFolder(folderPath) {
  showError($('dialog-error'), null);
  try {
    const listing = await api('GET', `api/folders?path=${encodeURIComponent(folderPath)}`);
    dialogPath = listing.path;
    dialogParent = listing.parent;
    $('dialog-path').textContent = listing.path || 'Volúmenes del NAS';
    $('dialog-up').disabled = listing.parent === null;
    $('dialog-select').disabled = !listing.path;
    $('folder-list').replaceChildren(
      ...listing.folders.map((folder) => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = folder.name;
        button.addEventListener('click', () => loadFolder(folder.path));
        li.append(button);
        return li;
      }),
    );
    if (listing.folders.length === 0) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = 'No hay subcarpetas.';
      $('folder-list').append(li);
    }
  } catch (error) {
    showError($('dialog-error'), error);
  }
}

$('choose-folder').addEventListener('click', async () => {
  $('folder-dialog').showModal();
  const current = $('folder-path').textContent;
  await loadFolder(current.startsWith('/') ? current : '');
});

$('dialog-up').addEventListener('click', () => {
  if (dialogParent !== null) loadFolder(dialogParent);
});

$('dialog-select').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    render(await api('PUT', 'api/settings', { localRootPath: dialogPath }));
    $('folder-dialog').close();
  } catch (error) {
    showError($('dialog-error'), error);
  } finally {
    button.disabled = false;
  }
});

refresh();
