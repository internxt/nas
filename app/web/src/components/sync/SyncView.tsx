import { Button, RadioButton } from '@internxt/ui';
import { ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, translateError } from '../../api';
import { AppState, SyncMode } from '../../types';
import InternxtLogo from '../InternxtLogo';
import FolderDialog from './FolderDialog';

const STATUS_STYLES: Record<string, string> = {
  idle: 'bg-green/10 text-green',
  syncing: 'bg-green/10 text-green',
  paused: 'bg-orange/10 text-orange',
  error: 'bg-red/10 text-red',
  stopped: 'bg-gray-5 text-gray-60',
};

const SYNC_MODES: SyncMode[] = ['bidirectional', 'upload-only', 'download-only'];

function Section({ title, aside, children }: Readonly<{ title: string; aside?: ReactNode; children: ReactNode }>) {
  return (
    <section className="rounded-2xl border border-gray-10 bg-surface p-6 dark:bg-gray-1">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium text-gray-100">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export default function SyncView({ state, onState }: Readonly<{ state: AppState; onState: (state: AppState) => void }>) {
  const { t, i18n } = useTranslation();
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);

  const runAction = async (name: string, request: () => Promise<AppState>) => {
    setBusyAction(name);
    setActionError(null);
    try {
      onState(await request());
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const post = (url: string) => () => api<AppState>('POST', url);

  const logout = () => {
    if (!confirm(t('sync.logoutConfirm'))) return;
    runAction('logout', post('api/logout'));
  };

  const selectMode = (syncMode: SyncMode) => {
    if (syncMode === state.settings.syncMode || busyAction) return;
    runAction('mode', () => api<AppState>('PUT', 'api/settings', { syncMode }));
  };

  const { processedItems, totalItems } = state.progress;
  const hasFolder = Boolean(state.settings.localRootPath);
  const syncing = state.status === 'syncing' && totalItems > 0;
  const statusKey = state.running ? state.status : 'stopped';
  const labelKey = state.status === 'idle' && !state.running ? 'stopped' : state.status;
  const formatTime = (iso: string) =>
    new Date(iso).toLocaleString(i18n.resolvedLanguage, { dateStyle: 'short', timeStyle: 'short' });
  const syncError =
    actionError ??
    (state.lastError &&
      t('sync.status.lastError', {
        time: formatTime(state.lastError.at),
        message: translateError(state.lastError.code, state.lastError.message),
      }));

  let statusDetail = t('sync.status.stopped');
  if (syncing) statusDetail = t('sync.status.progress', { processed: processedItems, total: totalItems });
  else if (!hasFolder) statusDetail = t('sync.status.noFolder');
  else if (state.running) statusDetail = t('sync.status.running');

  return (
    <div className="min-h-full bg-gray-1 dark:bg-surface">
      <header className="flex items-center justify-between space-x-4 border-b border-gray-10 bg-surface px-6 py-4 dark:bg-gray-1">
        <div className="flex items-center space-x-3">
          <InternxtLogo className="h-auto w-24 text-gray-100" />
          <span className="font-medium text-gray-60">Sync</span>
        </div>
        <div className="flex min-w-0 items-center space-x-4">
          <span className="truncate text-gray-60">{state.account?.email}</span>
          <Button variant="secondary" size="medium" loading={busyAction === 'logout'} onClick={logout}>
            {t('sync.logout')}
          </Button>
        </div>
      </header>

      <main className="mx-auto flex max-w-3xl flex-col space-y-4 px-4 py-6">
        <Section
          title={t('sync.status.title')}
          aside={
            <span className={`rounded-full px-3 py-1 text-sm font-medium ${STATUS_STYLES[statusKey]}`}>
              {t(`sync.status.labels.${labelKey}`)}
            </span>
          }
        >
          {syncing && (
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-gray-5">
              <div
                className="h-full bg-primary transition-all duration-300"
                style={{ width: `${Math.round((processedItems / totalItems) * 100)}%` }}
              />
            </div>
          )}
          <p className="mt-3 text-gray-60">{statusDetail}</p>
          {syncError && (
            <p className="mt-3 rounded-lg bg-red/10 px-3 py-2 text-sm text-red" role="alert">
              {syncError}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {state.running ? (
              <>
                {state.status === 'paused' ? (
                  <Button variant="secondary" loading={busyAction === 'resume'} onClick={() => runAction('resume', post('api/sync/resume'))}>
                    {t('sync.status.resume')}
                  </Button>
                ) : (
                  <Button variant="secondary" loading={busyAction === 'pause'} onClick={() => runAction('pause', post('api/sync/pause'))}>
                    {t('sync.status.pause')}
                  </Button>
                )}
                <Button variant="secondary" loading={busyAction === 'stop'} onClick={() => runAction('stop', post('api/sync/stop'))}>
                  {t('sync.status.stop')}
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                disabled={!hasFolder}
                loading={busyAction === 'start'}
                onClick={() => runAction('start', post('api/sync/start'))}
              >
                {t('sync.status.start')}
              </Button>
            )}
          </div>
        </Section>

        <Section title={t('sync.folder.title')}>
          <p className="mt-1 text-gray-60">{t('sync.folder.description')}</p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <code className="flex-1 break-all rounded-lg bg-gray-5 px-3 py-2 text-sm text-gray-80">
              {state.settings.localRootPath || t('sync.folder.none')}
            </code>
            <Button variant="secondary" onClick={() => setFolderDialogOpen(true)}>
              {t('sync.folder.choose')}
            </Button>
          </div>
        </Section>

        <Section title={t('sync.modes.title')}>
          <div className="mt-4 flex flex-col space-y-2">
            {SYNC_MODES.map((mode) => {
              const selected = state.settings.syncMode === mode;
              return (
                <div
                  key={mode}
                  role="radio"
                  aria-checked={selected}
                  onClick={() => selectMode(mode)}
                  className={`flex cursor-pointer items-start space-x-3 rounded-xl border p-4 ${selected ? 'border-primary' : 'border-gray-10 hover:border-gray-20'}`}
                >
                  <div className="pt-0.5">
                    {/* The card handles the click, so the radio itself must not trigger a second request. */}
                    <RadioButton checked={selected} onClick={() => undefined} />
                  </div>
                  <div className="flex flex-col">
                    <span className="font-medium text-gray-100">{t(`sync.modes.${mode}.title`)}</span>
                    <span className="text-sm text-gray-60">{t(`sync.modes.${mode}.description`)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </Section>

        <Section title={t('sync.activity.title')}>
          {state.recent.length === 0 ? (
            <p className="mt-3 text-gray-50">{t('sync.activity.empty')}</p>
          ) : (
            <ul className="mt-3 flex flex-col space-y-2">
              {state.recent.map((item) => (
                <li key={`${item.at}-${item.path}`} className="grid grid-cols-[6.5rem_1fr_auto] items-baseline gap-3 text-sm">
                  <span className="text-gray-50">{t(`sync.activity.${item.direction}`)}</span>
                  <span className="break-all text-gray-80">{item.path}</span>
                  <time className="whitespace-nowrap text-xs text-gray-50">{formatTime(item.at)}</time>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </main>

      <FolderDialog
        isOpen={folderDialogOpen}
        initialPath={state.settings.localRootPath}
        onClose={() => setFolderDialogOpen(false)}
        onSelected={onState}
      />
    </div>
  );
}
