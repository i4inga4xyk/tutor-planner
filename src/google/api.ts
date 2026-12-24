import { accessToken, dropAccessToken } from "./auth";
import { GoogleError, httpFetch } from "./http";

export interface GOptions {
  method?: string;
  query?: Record<string, string | number | boolean | undefined>;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  raw?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Authorized request to a Google API: JSON in/out, token refresh, backoff on rate limits. */
export async function gfetch<T = unknown>(url: string, o: GOptions = {}): Promise<T> {
  const q = Object.entries(o.query ?? {}).filter(([, v]) => v !== undefined && v !== "");
  const full = q.length ? `${url}?${new URLSearchParams(q.map(([k, v]) => [k, String(v)]))}` : url;
  for (let attempt = 0; ; attempt++) {
    const headers: Record<string, string> = { Authorization: `Bearer ${await accessToken()}`, ...o.headers };
    if (o.json !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await httpFetch(full, {
        method: o.method ?? "GET",
        headers,
        body: o.json !== undefined ? JSON.stringify(o.json) : o.body,
      });
    } catch (e) {
      throw new GoogleError(0, `Can't reach Google (${e})`);
    }
    if (res.ok) {
      if (o.raw) return res as T;
      return (res.status === 204 ? null : await res.json().catch(() => null)) as T;
    }
    const err = await res.json().catch(() => ({}));
    const reason: string = err?.error?.errors?.[0]?.reason ?? err?.error?.status ?? "";
    const message: string = err?.error?.message ?? res.statusText;
    if (res.status === 401 && attempt === 0) {
      dropAccessToken();
      continue;
    }
    const limited = res.status === 429 || (res.status === 403 && /rateLimit|userRateLimit/i.test(reason)) || res.status >= 500;
    if (limited && attempt < 5) {
      await sleep(500 * 2 ** attempt + Math.random() * 300);
      continue;
    }
    throw new GoogleError(res.status, message, reason);
  }
}
