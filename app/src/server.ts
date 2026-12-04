import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import { LoginError, SyncEngine, SyncMode, SyncProgress, SyncedItem } from '@internxt/sync-core';
import { config } from './config';
import { FolderBrowser } from './folder-browser';
import { SettingsStore } from './settings-store';

// Only reachable from this machine. On Synology, DSM's own web server
// authenticates the admin and proxies to it.
const HOST = '127.0.0.1';
const RECENT_ITEMS = 20;
const SHUTDOWN_GRACE_MS = 10_000;
const SYNC_MODES: SyncMode[] = ['bidirectional', 'upload-only', 'download-only'];

SettingsStore.configure({ filePath: path.join(config.dataDir, 'settings.json') });
const initialSettings = SettingsStore.instance.read();

const engine = new SyncEngine({
  localRootPath: initialSettings.localRootPath,
  syncMode: initialSettings.syncMode,
  dataDir: config.dataDir,
  appCryptoSecret: config.appCryptoSecret,
  sdk: { driveApiUrl: config.driveApiUrl, networkUrl: config.networkUrl, appDetails: config.appDetails },
});

const activity = {
  progress: { processedItems: 0, totalItems: 0 } as SyncProgress,
  lastError: null as { code: string; message: string; at: string } | null,
  recent: [] as (SyncedItem & { at: string })[],
};

engine.on('progress', (progress) => {
  activity.progress = progress;
});
engine.on('item-synced', (item) => {
  activity.recent = [{ ...item, at: new Date().toISOString() }, ...activity.recent].slice(0, RECENT_ITEMS);
});
engine.on('error', (error) => {
  activity.lastError = { ...error, at: new Date().toISOString() };
  console.error(`[sync] ${error.code}: ${error.message}`);
});

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const LOGIN_ERROR_STATUS: Record<LoginError['code'], number> = {
  'invalid-credentials': 401,
  'plan-not-allowed': 402,
  unknown: 502,
};

const toLoginHttpError = (error: LoginError) => new HttpError(LOGIN_ERROR_STATUS[error.code], error.code, error.message);

const getState = async () => {
  const email = await engine.getAccountEmail();
  const settings = SettingsStore.instance.read();
  return {
    account: email ? { email } : null,
    settings: { localRootPath: settings.localRootPath, syncMode: settings.syncMode },
    running: settings.syncEnabled,
    status: engine.getStatus(),
    ...activity,
  };
};

const startSync = async () => {
  const result = await engine.start();
  if (!result.success && result.error.code !== 'already-running') {
    throw new HttpError(400, result.error.code, result.error.message);
  }
  SettingsStore.instance.update({ syncEnabled: true });
};

const stopSync = async () => {
  await engine.stop();
  SettingsStore.instance.update({ syncEnabled: false });
};

const app = express();
app.use(express.json());

// A cross-site form can't send application/json without a CORS preflight, which this server never allows.
app.use('/api', (req, _res, next) => {
  if (req.method !== 'GET' && !req.is('application/json')) {
    return next(new HttpError(415, 'json-required', 'Requests must be sent as application/json'));
  }
  next();
});

app.get('/api/state', async (_req, res) => {
  res.json(await getState());
});

app.post('/api/login', async (req, res) => {
  const { email, password, twoFactorCode } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    throw new HttpError(400, 'invalid-request', 'Email and password are required');
  }
  const code = typeof twoFactorCode === 'string' && twoFactorCode.trim() ? twoFactorCode.trim() : undefined;

  if (!code) {
    const needs2FA = await engine.is2FANeeded(email);
    if (!needs2FA.success) throw toLoginHttpError(needs2FA.error);
    if (needs2FA.data) throw new HttpError(409, 'two-factor-required', 'Enter your two-factor authentication code');
  }

  const result = await engine.login({ email, password, twoFactorCode: code });
  if (!result.success) throw toLoginHttpError(result.error);
  res.json(await getState());
});

app.post('/api/logout', async (_req, res) => {
  await engine.logout();
  SettingsStore.instance.update({ syncEnabled: false });
  res.json(await getState());
});

app.get('/api/folders', async (req, res) => {
  const requested = typeof req.query.path === 'string' ? req.query.path : '';
  const listing = await FolderBrowser.list(requested);
  if (!listing) throw new HttpError(404, 'folder-not-found', 'That folder does not exist or is outside the NAS volumes');
  res.json(listing);
});

app.put('/api/settings', async (req, res) => {
  const { localRootPath, syncMode } = req.body ?? {};

  if (syncMode !== undefined) {
    if (!SYNC_MODES.includes(syncMode)) throw new HttpError(400, 'invalid-sync-mode', 'Unknown sync mode');
    engine.setSyncMode(syncMode);
    SettingsStore.instance.update({ syncMode });
  }

  if (localRootPath !== undefined) {
    const folder = typeof localRootPath === 'string' ? await FolderBrowser.resolveAllowed(localRootPath) : undefined;
    if (!folder) throw new HttpError(400, 'invalid-local-root-path', 'Choose an existing folder on a NAS volume');
    if (!(await FolderBrowser.isWritable(folder))) {
      throw new HttpError(403, 'folder-not-writable', 'The app has no read and write permission on that folder');
    }

    const wasRunning = SettingsStore.instance.read().syncEnabled;
    await engine.stop();
    const result = await engine.setLocalRootPath(folder);
    if (!result.success) throw new HttpError(400, result.error.code, result.error.message);
    SettingsStore.instance.update({ localRootPath: folder });
    if (wasRunning) await startSync();
  }

  res.json(await getState());
});

app.post('/api/sync/start', async (_req, res) => {
  await startSync();
  res.json(await getState());
});

app.post('/api/sync/stop', async (_req, res) => {
  await stopSync();
  res.json(await getState());
});

app.post('/api/sync/pause', async (_req, res) => {
  engine.pause();
  res.json(await getState());
});

app.post('/api/sync/resume', async (_req, res) => {
  engine.resume();
  res.json(await getState());
});

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not-found', 'Unknown endpoint')));

app.use(express.static(config.publicDir));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  // Errors from express itself (e.g. a malformed JSON body) carry their own 4xx status.
  const status = (error as { status?: number }).status;
  if (status && status >= 400 && status < 500) {
    res.status(status).json({ error: { code: 'invalid-request', message: 'Malformed request' } });
    return;
  }
  console.error(error);
  res.status(500).json({ error: { code: 'internal', message: 'Unexpected server error' } });
});

const server = app.listen(config.port, HOST, async () => {
  console.log(`Internxt Sync UI listening on http://${HOST}:${config.port}`);
  const settings = SettingsStore.instance.read();
  if (settings.syncEnabled && (await engine.isLoggedIn())) {
    const result = await engine.start();
    if (!result.success) console.error(`[sync] could not resume sync: ${result.error.message}`);
  }
});

// DSM's stop sends SIGTERM. Give an in-flight transfer a moment to finish, the next start redoes anything cut off.
process.on('SIGTERM', async () => {
  server.close();
  await Promise.race([engine.stop(), new Promise((resolve) => setTimeout(resolve, SHUTDOWN_GRACE_MS))]);
  process.exit(0);
});
