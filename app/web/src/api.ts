import i18n from './i18n';
import en from './i18n/locales/en.json';

type ErrorCode = keyof typeof en.errors;

const isErrorCode = (code?: string): code is ErrorCode => code !== undefined && Object.hasOwn(en.errors, code);

// Server and engine codes without their own text fall back to the generic one.
export const translateError = (code?: string, detail?: string) =>
  i18n.t(`errors.${isErrorCode(code) ? code : 'unknown'}`, { detail });

export const BLOCKING_ERRORS = ['dsm-session-required', 'dsm-admin-required', 'app-not-running'];

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

let dsmToken: string | null = null;

// On Synology the API is behind DSM's session check, which needs the session's SynoToken.
// Elsewhere this endpoint doesn't exist and no token is sent.
export async function loadDsmToken(): Promise<void> {
  try {
    const response = await fetch('/webman/login.cgi', { credentials: 'same-origin' });
    dsmToken = (await response.json()).SynoToken ?? null;
  } catch {
    dsmToken = null;
  }
}

// Relative URLs on purpose: on Synology this page is served under DSM's proxy path.
export async function api<T>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = method === 'GET' ? {} : { 'Content-Type': 'application/json' };
  if (dsmToken) headers['X-SYNO-TOKEN'] = dsmToken;
  const response = await fetch(url, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code: string | undefined = data.error?.code;
    if (!isErrorCode(code)) console.error(`HTTP ${response.status}`, data.error ?? data);
    throw new ApiError(translateError(code), code);
  }
  return data as T;
}
