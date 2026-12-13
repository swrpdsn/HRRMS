'use client';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const ACCESS_KEY = 'hrms.access';
const REFRESH_KEY = 'hrms.refresh';

export interface Session {
  email: string;
  employeeId: string | null;
  permissions: string[];
}

export const tokens = {
  access: () => (typeof window === 'undefined' ? null : sessionStorage.getItem(ACCESS_KEY)),
  refresh: () => (typeof window === 'undefined' ? null : localStorage.getItem(REFRESH_KEY)),
  set(access: string, refresh: string) {
    sessionStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
  },
  clear() {
    sessionStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** Field-level detail from the API: errors per field, missing documents. */
    readonly details: { errors?: Record<string, string>; missingDocs?: string[] } = {},
  ) {
    super(message);
  }
}

/** Calls an endpoint that needs no sign-in (the joining form). */
export async function publicApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = Array.isArray(body.message) ? body.message.join(' ') : body.message;
    throw new ApiError(message ?? 'Request failed.', res.status, body.code, {
      errors: body.errors,
      missingDocs: body.missingDocs,
    });
  }
  return body as T;
}

let refreshing: Promise<boolean> | null = null;

async function renew(): Promise<boolean> {
  const refreshToken = tokens.refresh();
  if (!refreshToken) return false;

  refreshing ??= (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      tokens.set(data.accessToken, data.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();

  return refreshing;
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const access = tokens.access();
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(access ? { Authorization: `Bearer ${access}` } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (res.status === 401 && retry && (await renew())) {
    return api<T>(path, init, false);
  }

  if (res.status === 204) return undefined as T;

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = Array.isArray(body.message) ? body.message.join(' ') : body.message;
    throw new ApiError(message ?? 'Request failed.', res.status, body.code, {
      errors: body.errors,
      missingDocs: body.missingDocs,
    });
  }
  return body as T;
}

export async function signIn(tenantSlug: string, email: string, password: string): Promise<Session> {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantSlug, email, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(body.message ?? 'Could not sign in.', res.status, body.code);
  }
  tokens.set(body.accessToken, body.refreshToken);
  return body.user as Session;
}

export async function signOut(): Promise<void> {
  const refreshToken = tokens.refresh();
  if (refreshToken) {
    await fetch(`${BASE}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }
  tokens.clear();
}
