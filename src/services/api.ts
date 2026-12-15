const SESSION_HEADER_STORAGE_KEY = 'aos_session_token';
let inMemoryAppSessionToken: string | null = null;

export function setAppSessionToken(token: string | null): void {
  inMemoryAppSessionToken = token;
  try {
    if (token) {
      window.sessionStorage.setItem(SESSION_HEADER_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(SESSION_HEADER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction errors in sandboxed iframes
  }
}

export function getAppSessionToken(): string | null {
  if (inMemoryAppSessionToken) return inMemoryAppSessionToken;
  try {
    const stored = window.sessionStorage.getItem(SESSION_HEADER_STORAGE_KEY);
    if (stored) {
      inMemoryAppSessionToken = stored;
      return stored;
    }
  } catch {
    // Ignore storage restriction errors
  }
  return null;
}

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const sessionToken = getAppSessionToken();
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 25_000);
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'include',
      signal: controller.signal,
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(sessionToken ? { 'X-Session-Token': sessionToken } : {}),
        ...(init?.headers || {}),
      },
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new ApiError('Request timed out. Please try again.', 504);
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    if (res.status === 401 && path === '/api/auth/me') {
      setAppSessionToken(null);
    }
    throw new ApiError(json?.error || `Request failed (${res.status})`, res.status, json);
  }
  return json as T;
}

export const api = {
  get: <T>(path: string, headers?: Record<string, string>) => request<T>(path, headers ? { headers } : undefined),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, {
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(headers ? { headers } : {}),
    }),
  put: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, {
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(headers ? { headers } : {}),
    }),
  patch: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, {
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(headers ? { headers } : {}),
    }),
};

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const escape = (cell: string | number | null | undefined) => {
    const str = cell === null || cell === undefined ? '' : String(cell);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
