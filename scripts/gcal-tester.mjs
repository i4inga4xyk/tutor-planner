#!/usr/bin/env node
// Developer tool: acts as "the phone" for live sync testing. Creates, moves, renames and deletes
// events in your Google calendars, and shows what the locally running app stored.
//
//   node scripts/gcal-tester.mjs login                 one-time Google sign-in (calendar access only)
//   node scripts/gcal-tester.mjs cals                  list calendars
//   node scripts/gcal-tester.mjs events <cal> [days]   list events (cal: lessons | primary | <id>)
//   node scripts/gcal-tester.mjs create <cal> "<title>" <YYYY-MM-DDTHH:mm | YYYY-MM-DD> [minutes]
//   node scripts/gcal-tester.mjs move <cal> <eventId> <YYYY-MM-DDTHH:mm> [minutes]
//   node scripts/gcal-tester.mjs rename <cal> <eventId> "<title>"
//   node scripts/gcal-tester.mjs delete <cal> <eventId>
//   node scripts/gcal-tester.mjs busy <YYYY-MM-DD> [days]  free/busy of the calendars the app checks
//   node scripts/gcal-tester.mjs db                    lessons + sync settings in the app's database
//
// The token is stored in .dev/gcal-tester.json (gitignored). Revoke any time at
// https://myaccount.google.com/permissions ("Tutor Planner").
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const TOKEN_FILE = join(ROOT, ".dev/gcal-tester.json");
const DB = process.platform === "darwin"
  ? join(homedir(), "Library/Application Support/com.tutorplanner.app/tutor-planner.db")
  : join(process.env.APPDATA ?? "", "com.tutorplanner.app/tutor-planner.db");
const API = "https://www.googleapis.com/calendar/v3";

const env = Object.fromEntries(
  readFileSync(join(ROOT, ".env.local"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => l.split(/=(.*)/s).slice(0, 2)),
);
const CLIENT_ID = env.VITE_GOOGLE_CLIENT_ID, CLIENT_SECRET = env.VITE_GOOGLE_CLIENT_SECRET;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const b64url = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function login() {
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(12));
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: redirect, response_type: "code", access_type: "offline", prompt: "consent",
    scope: "https://www.googleapis.com/auth/calendar", code_challenge: challenge, code_challenge_method: "S256", state,
  });
  console.log("Opening the browser for Google sign-in…\n" + url);
  spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore", detached: true });
  const code = await new Promise((resolve, reject) => {
    server.on("request", (req, res) => {
      const q = new URL(req.url, redirect).searchParams;
      if (!q.get("code") && !q.get("error")) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": "text/html" }).end("<h2>Tester connected. You can close this tab.</h2>");
      server.close();
      if (q.get("state") !== state || q.get("error")) reject(new Error(q.get("error") ?? "state mismatch"));
      else resolve(q.get("code"));
    });
  });
  const t = await token({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect });
  mkdirSync(join(ROOT, ".dev"), { recursive: true });
  writeFileSync(TOKEN_FILE, JSON.stringify({ refresh_token: t.refresh_token }), { mode: 0o600 });
  console.log("Saved", TOKEN_FILE);
}

async function token(body) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...body }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(j));
  return j;
}

let access;
async function g(path, { method = "GET", json, query } = {}) {
  if (!access) {
    if (!existsSync(TOKEN_FILE)) throw new Error("Run `node scripts/gcal-tester.mjs login` first");
    access = (await token({ grant_type: "refresh_token", refresh_token: JSON.parse(readFileSync(TOKEN_FILE, "utf8")).refresh_token })).access_token;
  }
  const url = `${API}${path}${query ? "?" + new URLSearchParams(query) : ""}`;
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${access}`, ...(json ? { "Content-Type": "application/json" } : {}) }, body: json ? JSON.stringify(json) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const sql = (q) => execFileSync("sqlite3", ["-header", "-column", DB, q], { encoding: "utf8" });
const setting = (k) => execFileSync("sqlite3", [DB, `SELECT value FROM settings WHERE key='${k}'`], { encoding: "utf8" }).trim();
const cal = (c) => encodeURIComponent(c === "lessons" ? setting("gcal_calendar_id") : c);
const times = (start, minutes = 60) => {
  if (start.length === 10) {
    const next = new Date(`${start}T12:00`); next.setDate(next.getDate() + 1);
    return { start: { date: start }, end: { date: next.toISOString().slice(0, 10) } };
  }
  const end = new Date(new Date(start).getTime() + minutes * 60000);
  const local = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:00`;
  return { start: { dateTime: `${start}:00`, timeZone: tz }, end: { dateTime: local(end), timeZone: tz } };
};
const show = (e) => console.log([e.id, e.status, (e.start?.dateTime ?? e.start?.date ?? "").slice(0, 16), (e.end?.dateTime ?? e.end?.date ?? "").slice(11, 16), JSON.stringify(e.summary ?? ""), e.extendedProperties?.private?.lessonId ? `lesson#${e.extendedProperties.private.lessonId}` : ""].join("  "));

const [cmd, ...a] = process.argv.slice(2);
switch (cmd) {
  case "login": await login(); break;
  case "cals": for (const c of (await g("/users/me/calendarList")).items) console.log(c.id, "|", c.summary, c.primary ? "(primary)" : "", c.accessRole); break;
  case "events": {
    const from = new Date(); from.setDate(from.getDate() - 7);
    const to = new Date(); to.setDate(to.getDate() + Number(a[1] ?? 30));
    const r = await g(`/calendars/${cal(a[0])}/events`, { query: { timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", showDeleted: "true", maxResults: "250" } });
    r.items.forEach(show); break;
  }
  case "create": show(await g(`/calendars/${cal(a[0])}/events`, { method: "POST", json: { summary: a[1], ...times(a[2], Number(a[3] ?? 60)) } })); break;
  case "move": show(await g(`/calendars/${cal(a[0])}/events/${a[1]}`, { method: "PATCH", json: times(a[2], Number(a[3] ?? 60)) })); break;
  case "rename": show(await g(`/calendars/${cal(a[0])}/events/${a[1]}`, { method: "PATCH", json: { summary: a[2] } })); break;
  case "delete": await g(`/calendars/${cal(a[0])}/events/${a[1]}`, { method: "DELETE" }); console.log("deleted"); break;
  case "busy": {
    const from = new Date(`${a[0]}T00:00`); const to = new Date(from); to.setDate(to.getDate() + Number(a[1] ?? 7));
    const ids = JSON.parse(setting("gcal_busy_calendars") || "[]");
    console.log(JSON.stringify(await g("/freeBusy", { method: "POST", json: { timeMin: from.toISOString(), timeMax: to.toISOString(), items: ids.map((id) => ({ id })) } }), null, 1)); break;
  }
  case "db":
    console.log(sql("SELECT key, CASE WHEN key LIKE '%token%' THEN '(' || length(value) || ' chars)' ELSE substr(value, 1, 120) END AS value FROM settings WHERE key LIKE 'g%' OR key LIKE 'show%'"));
    console.log(sql("SELECT l.id, COALESCE(s.display_name, g.name) who, l.start, l.duration_min min, l.status, l.moved_from, l.cancel_reason, l.to_reschedule resched, substr(l.gcal_id,1,12) gcal, l.dirty, l.updated_at FROM lessons l LEFT JOIN students s ON s.id=l.student_id LEFT JOIN groups g ON g.id=l.group_id ORDER BY l.id DESC LIMIT 20"));
    break;
  default: console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 16).join("\n"));
}
