// Google sign-in for an installed app: system browser + loopback redirect + PKCE.
// The refresh token lives in the OS credential store; access tokens only in memory.
import { getSetting, setSetting } from "../data/settings";
import { CLIENT_ID, CLIENT_SECRET, GoogleError, SCOPES, httpFetch, invoke, type Feature } from "./http";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REFRESH_KEY = "google_refresh_token";

let access: { token: string; expires: number } | null = null;
let refreshing: Promise<string> | null = null;

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomString = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function tokenRequest(body: Record<string, string>) {
  let res: Response;
  try {
    res = await httpFetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...body }).toString(),
    });
  } catch (e) {
    throw new GoogleError(0, `Can't reach Google (${e})`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new GoogleError(res.status, json.error_description || json.error || res.statusText, json.error);
  return json as { access_token: string; expires_in: number; refresh_token?: string; scope?: string };
}

/** Opens Google sign-in in the browser and waits for the user to finish. */
export async function signIn(): Promise<void> {
  const port = await invoke<number>("oauth_listen");
  const redirectUri = `http://127.0.0.1:${port}`;
  const verifier = randomString(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const state = randomString(16);
  const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: Object.values(SCOPES).join(" "),
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    access_type: "offline",
    prompt: "consent",
  });
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);

  const query = new URLSearchParams(await invoke<string>("oauth_wait"));
  if (query.get("state") !== state) throw new Error("Sign-in response did not match; please try again.");
  if (query.get("error")) throw new Error(query.get("error") === "access_denied" ? "Sign-in was cancelled." : query.get("error")!);

  const t = await tokenRequest({
    grant_type: "authorization_code",
    code: query.get("code") ?? "",
    code_verifier: verifier,
    redirect_uri: redirectUri,
  });
  if (!t.refresh_token) throw new Error("Google did not return a refresh token; please try again.");
  await invoke("secret_set", { key: REFRESH_KEY, value: t.refresh_token });
  access = { token: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
  await setSetting("google_scopes", t.scope ?? "");
  await setSetting("google_status", "ok");
}

export const cancelSignIn = () => invoke("oauth_cancel").catch(() => {});

export async function accessToken(): Promise<string> {
  if (access && access.expires > Date.now()) return access.token;
  refreshing ??= (async () => {
    try {
      const refresh = await invoke<string | null>("secret_get", { key: REFRESH_KEY });
      if (!refresh) throw new GoogleError(401, "Not connected to Google", "not_connected");
      try {
        const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
        access = { token: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
        if (t.scope) await setSetting("google_scopes", t.scope);
        return access.token;
      } catch (e) {
        // Access was revoked in the Google account, or the token expired: the user must reconnect.
        if (e instanceof GoogleError && e.reason === "invalid_grant") await setSetting("google_status", "reconnect");
        throw e;
      }
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Forget the current access token (after a 401). */
export const dropAccessToken = () => {
  access = null;
};

export async function signOut(): Promise<void> {
  const refresh = await invoke<string | null>("secret_get", { key: REFRESH_KEY }).catch(() => null);
  if (refresh)
    await httpFetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST" }).catch(() => {});
  await invoke("secret_delete", { key: REFRESH_KEY });
  access = null;
  await setSetting("google_status", "");
  await setSetting("google_email", "");
  await setSetting("google_scopes", "");
}

/** Which features the user granted (Google lets people untick individual permissions). */
export async function grantedFeatures(): Promise<Record<Feature, boolean>> {
  const granted = (await getSetting("google_scopes")).split(" ");
  return Object.fromEntries(
    Object.entries(SCOPES).map(([k, scope]) => [k, granted.includes(scope)]),
  ) as Record<Feature, boolean>;
}
