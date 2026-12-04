import { LanguageCode } from '../domain/types';
import { generateStaticPdfBlob, handleStaticApiRequest } from './staticFallback';

const SESSION_TOKEN_KEY = 'sz_session_token';
// Static demo fallback is strictly opt-in via build flag so production never fabricates financial data on backend errors.
const ALLOW_STATIC_DEMO =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ENABLE_STATIC_DEMO === 'true';

let staticFallbackActive = false;

export function getSessionToken(): string | null {
  try {
    return sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSessionToken(token: string | null | undefined): void {
  try {
    if (token) {
      sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

let firebaseIdToken: string | null = null;

export function getFirebaseIdToken(): string | null {
  return firebaseIdToken;
}

export function setFirebaseIdToken(token: string | null | undefined): void {
  firebaseIdToken = token || null;
}

export function clearFirebaseIdToken(): void {
  firebaseIdToken = null;
}

export function clearSessionToken(): void {
  setSessionToken(null);
}

function getGuestSessionId(): string {
  const key = 'sz_guest_session_id';
  try {
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = `g_${Math.random().toString(36).slice(2, 12)}`;
      sessionStorage.setItem(key, id);
    }
    return id;
  } catch {
    return 'g_default';
  }
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function isBackendOnlyCommunityRoute(path: string): boolean {
  return (
    path.startsWith('/api/v1/volunteers') ||
    path.startsWith('/api/v1/blood') ||
    path.startsWith('/api/v1/notifications') ||
    path.startsWith('/api/v1/admin/reports') ||
    path.startsWith('/api/v1/admin/analytics') ||
    path.startsWith('/api/v1/admin/users') ||
    path.startsWith('/api/v1/admin/reconciliation') ||
    path.startsWith('/api/v1/admin/system') ||
    path.startsWith('/api/v1/public/verify') ||
    path.startsWith('/api/v1/public/transparency') ||
    path.startsWith('/api/v1/cloud') ||
    path.startsWith('/api/v1/auth/google')
  );
}

function runStaticApi<T>(path: string, options: RequestInit): T {
  if (!ALLOW_STATIC_DEMO || isBackendOnlyCommunityRoute(path)) {
    throw new ApiError(
      'SERVICE_UNAVAILABLE',
      'The Manobshetu server is temporarily unavailable. Please check your connection and try again.',
      503,
    );
  }
  try {
    return handleStaticApiRequest<T>(path, options, getSessionToken(), getGuestSessionId());
  } catch (err) {
    const e = err as { isStaticApiError?: boolean; code?: string; message?: string; status?: number };
    if (e?.isStaticApiError) {
      if (e.status === 401) {
        clearSessionToken();
      }
      throw new ApiError(e.code || 'REQUEST_FAILED', e.message || 'Request failed', e.status || 400);
    }
    throw err;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if (staticFallbackActive && ALLOW_STATIC_DEMO) {
    return runStaticApi<T>(path, options);
  }

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('x-guest-session', getGuestSessionId());
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const isCloudRoute = path.startsWith('/api/v1/cloud');
  const token = isCloudRoute ? getFirebaseIdToken() : getSessionToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch {
    if (!ALLOW_STATIC_DEMO || isBackendOnlyCommunityRoute(path)) {
      throw new ApiError(
        'SERVICE_UNAVAILABLE',
        'Unable to reach the Manobshetu server. Please verify your connection and try again.',
        503,
      );
    }
    staticFallbackActive = true;
    return runStaticApi<T>(path, options);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    if (!ALLOW_STATIC_DEMO || isBackendOnlyCommunityRoute(path)) {
      throw new ApiError(
        'SERVICE_UNAVAILABLE',
        'The server returned an unexpected response. Please try again in a moment.',
        res.status || 503,
      );
    }
    staticFallbackActive = true;
    return runStaticApi<T>(path, options);
  }

  if (!res.ok) {
    if (res.status === 401) {
      if (isCloudRoute) {
        clearFirebaseIdToken();
      } else {
        clearSessionToken();
      }
    }
    let code = 'REQUEST_FAILED';
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) {
        code = data.error.code || code;
        message = data.error.message || message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new ApiError(code, message, res.status);
  }

  return (await res.json()) as T;
}

export async function downloadAuthenticatedPdf(path: string, filename: string): Promise<void> {
  let blob: Blob;
  const backendOnly = isBackendOnlyCommunityRoute(path);

  if (staticFallbackActive && ALLOW_STATIC_DEMO && !backendOnly) {
    blob = generateStaticPdfBlob(path, getSessionToken());
  } else {
    const headers = new Headers();
    const token = getSessionToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    let res: Response | null = null;
    try {
      res = await fetch(path, {
        headers,
        credentials: 'include',
      });
    } catch {
      res = null;
    }

    const contentType = (res?.headers.get('content-type') || '').toLowerCase();
    if (!res || !contentType.includes('application/pdf')) {
      if (res && contentType.includes('application/json') && !res.ok) {
        let msg = 'Unable to download PDF.';
        try {
          const data = await res.json();
          if (data?.error?.message) msg = data.error.message;
        } catch {
          // ignore
        }
        throw new ApiError('DOWNLOAD_FAILED', msg, res.status);
      }
      if (!ALLOW_STATIC_DEMO || backendOnly) {
        throw new ApiError(
          'DOWNLOAD_FAILED',
          'Unable to generate the PDF document from the server right now. Please try again.',
          res?.status || 503,
        );
      }
      staticFallbackActive = true;
      blob = generateStaticPdfBlob(path, getSessionToken());
    } else {
      if (!res.ok) {
        throw new ApiError('DOWNLOAD_FAILED', 'Unable to download PDF.', res.status);
      }
      blob = await res.blob();
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadAuthenticatedCsv(path: string, filename: string): Promise<void> {
  const headers = new Headers();
  const token = getSessionToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(path, { headers, credentials: 'include' });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok || !contentType.includes('text/csv')) {
    let msg = 'Unable to export CSV report.';
    if (contentType.includes('application/json')) {
      try {
        const data = await res.json();
        if (data?.error?.message) msg = data.error.message;
      } catch {
        // ignore
      }
    }
    throw new ApiError('EXPORT_FAILED', msg, res.status || 500);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function persistLanguagePreference(language: LanguageCode): Promise<void> {
  try {
    localStorage.setItem('sz_lang', language);
    await apiRequest('/api/v1/auth/language', {
      method: 'PUT',
      body: JSON.stringify({ language }),
    });
  } catch {
    // Guest local preference already preserved
  }
}
