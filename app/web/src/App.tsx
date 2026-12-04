import { Loader } from '@internxt/ui';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, BLOCKING_ERRORS, api, loadDsmToken } from './api';
import LoginView from './components/login/LoginView';
import SyncView from './components/sync/SyncView';
import { applyDsmLanguage } from './i18n';
import { AppState } from './types';

const POLL_INTERVAL_MS = 2000;

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [blockingMessage, setBlockingMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await api<AppState>('GET', 'api/state'));
    } catch (error) {
      if (error instanceof ApiError && error.code && BLOCKING_ERRORS.includes(error.code)) {
        setBlockingMessage(error.message);
      } else {
        console.error(error);
      }
    }
  }, []);

  useEffect(() => {
    Promise.all([loadDsmToken(), applyDsmLanguage()]).then(refresh);
  }, [refresh]);

  const loggedIn = Boolean(state?.account);
  useEffect(() => {
    if (!loggedIn || blockingMessage) return;
    const timer = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [loggedIn, blockingMessage, refresh]);

  if (blockingMessage) {
    return <p className="flex h-full items-center justify-center p-8 text-center text-gray-60">{blockingMessage}</p>;
  }
  if (!state) return <Loader classNameContainer="flex h-full items-center justify-center" />;
  if (!state.account) return <LoginView onLoggedIn={setState} />;
  return <SyncView state={state} onState={setState} />;
}
