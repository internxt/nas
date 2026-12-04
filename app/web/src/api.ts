const ERROR_MESSAGES: Record<string, string> = {
  'invalid-credentials': 'Correo, contraseña o código de verificación incorrectos.',
  'plan-not-allowed': 'Tu plan de Internxt no incluye el acceso desde esta aplicación.',
  unknown: 'No se pudo conectar con Internxt. Inténtalo de nuevo.',
  'not-logged-in': 'Inicia sesión en tu cuenta de Internxt.',
  'invalid-local-root-path': 'Elige una carpeta que exista en un volumen del NAS.',
  'folder-not-found': 'Esa carpeta no existe o está fuera de los volúmenes del NAS.',
  'folder-not-writable':
    'La app no tiene permiso de lectura y escritura en esa carpeta. En Synology, dáselo en Panel de control > Carpeta compartida > Editar > Permisos > Usuario interno del sistema > InternxtSync.',
};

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
    throw new ApiError(
      (code && ERROR_MESSAGES[code]) ?? data.error?.message ?? `Error HTTP ${response.status}`,
      code,
    );
  }
  return data as T;
}
