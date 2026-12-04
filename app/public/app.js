'use strict';

const POLL_INTERVAL_MS = 2000;
const STATUS_LABELS = {
  syncing: 'Sincronizando',
  paused: 'En pausa',
  error: 'Error',
};

const BLOCKING_ERRORS = ['dsm-session-required', 'dsm-admin-required', 'app-not-running'];
const ERROR_MESSAGES = {
  'invalid-credentials': 'Correo, contraseña o código de verificación incorrectos.',
  'plan-not-allowed': 'Tu plan de Internxt no incluye el acceso desde esta aplicación.',
  unknown: 'No se pudo conectar con Internxt. Inténtalo de nuevo.',
  'not-logged-in': 'Inicia sesión en tu cuenta de Internxt.',
  'invalid-local-root-path': 'Elige una carpeta que exista en un volumen del NAS.',
  'folder-not-found': 'Esa carpeta no existe o está fuera de los volúmenes del NAS.',
  'folder-not-writable':
    'La app no tiene permiso de lectura y escritura en esa carpeta. En Synology, dáselo en Panel de control > Carpeta compartida > Editar > Permisos > Usuario interno del sistema > InternxtSync.',
};

const $ = (id) => document.getElementById(id);
let pollTimer;
let dialogPath = '';
let dialogParent = null;
let dsmToken = null;

// On Synology the API is behind DSM's session check, which needs the session's SynoToken.
// Elsewhere this endpoint doesn't exist and no token is sent.
async function loadDsmToken() {
  try {
    const response = await fetch('/webman/login.cgi', { credentials: 'same-origin' });
    dsmToken = (await response.json()).SynoToken ?? null;
  } catch {
    dsmToken = null;
  }
}

// Relative URLs on purpose: on Synology this page is served under DSM's proxy path.
async function api(method, url, body) {
  const headers = method === 'GET' ? {} : { 'Content-Type': 'application/json' };
  if (dsmToken) headers['X-SYNO-TOKEN'] = dsmToken;
  const response = await fetch(url, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(ERROR_MESSAGES[data.error?.code] ?? data.error?.message ?? `Error HTTP ${response.status}`);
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

function showBlockingMessage(message) {
  stopPolling();
  show($('login-view'), false);
  show($('app-view'), false);
  show($('account'), false);
  $('loading').textContent = message;
  show($('loading'), true);
}

async function refresh() {
  try {
    render(await api('GET', 'api/state'));
  } catch (error) {
    if (BLOCKING_ERRORS.includes(error.code)) return showBlockingMessage(error.message);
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

function showLoginError(error) {
  $('login-error-text').textContent = error ? error.message : '';
  show($('login-error'), Boolean(error));
  $('login-form').classList.toggle('has-error', Boolean(error));
}

$('password-toggle').addEventListener('click', (event) => {
  const toggle = event.currentTarget;
  const input = $('login-password');
  const showing = input.type === 'password';
  input.type = showing ? 'text' : 'password';
  toggle.classList.toggle('showing', showing);
  toggle.setAttribute('aria-label', showing ? 'Ocultar contraseña' : 'Mostrar contraseña');
});

$('login-email').addEventListener('input', () => show($('tfa-field'), false));

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('login-submit');
  const fields = Object.fromEntries(new FormData(form));
  submit.disabled = true;
  submit.textContent = 'Descifrando...';
  try {
    const state = await api('POST', 'api/login', fields);
    form.reset();
    show($('tfa-field'), false);
    showLoginError(null);
    render(state);
  } catch (error) {
    if (error.code === 'two-factor-required') {
      show($('tfa-field'), true);
      form.elements.twoFactorCode.focus();
      showLoginError(null);
    } else {
      showLoginError(error);
    }
  } finally {
    submit.disabled = false;
    submit.textContent = 'Iniciar sesión';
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

loadDsmToken().then(refresh);
