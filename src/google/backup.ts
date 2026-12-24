// Backups: a consistent copy of the database (VACUUM INTO) is kept locally (last 10, works offline)
// and uploaded to Google Drive → "Tutor Planner backups" (last 30). Restoring writes the chosen
// backup next to the database and restarts; Rust swaps it in before the database is opened.
import { format } from "date-fns";
import type { SqlJsStatic } from "sql.js";
import { getDb } from "../lib/db";
import { MIGRATIONS } from "../lib/schema";
import { getSetting, setSetting } from "../data/settings";
import { gfetch } from "./api";
import { grantedFeatures } from "./auth";
import { GoogleError, googleAvailable, invoke } from "./http";

const KEEP_LOCAL = 10;
const KEEP_DRIVE = 30;
const FOLDER_NAME = "Tutor Planner backups";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const FILE_RE = /^tutor-planner_.*\.db$/;

export interface DriveBackup {
  id: string;
  name: string;
  createdTime: string;
  size?: string;
}

async function fs() {
  return import("@tauri-apps/plugin-fs");
}

export async function localBackupDir(): Promise<string> {
  const { appConfigDir, join } = await import("@tauri-apps/api/path");
  return join(await appConfigDir(), "backups");
}

/** Writes a consistent copy of the database to the local backups folder. */
async function snapshot(): Promise<{ path: string; name: string }> {
  const { mkdir, exists, remove, readDir } = await fs();
  const { join } = await import("@tauri-apps/api/path");
  const dir = await localBackupDir();
  await mkdir(dir, { recursive: true });
  const name = `tutor-planner_${format(new Date(), "yyyy-MM-dd_HH-mm-ss")}.db`;
  const path = await join(dir, name);
  if (await exists(path)) await remove(path);
  await (await getDb()).execute("VACUUM INTO ?", [path]);
  const old = (await readDir(dir)).filter((f) => f.isFile && FILE_RE.test(f.name)).map((f) => f.name).sort();
  for (const f of old.slice(0, -KEEP_LOCAL)) await remove(await join(dir, f)).catch(() => {});
  return { path, name };
}

async function driveReady(): Promise<boolean> {
  return googleAvailable() && (await getSetting("google_status")) === "ok" && (await grantedFeatures()).drive;
}

async function folderId(): Promise<string> {
  let id = await getSetting("drive_folder_id");
  if (id) {
    try {
      const f = await gfetch<{ trashed?: boolean }>(`${DRIVE}/${id}`, { query: { fields: "id,trashed" } });
      if (!f.trashed) return id;
    } catch (e) {
      if (!(e instanceof GoogleError && e.status === 404)) throw e;
    }
  }
  // With drive.file the app only sees folders it created itself (also from an earlier install).
  const found = await gfetch<{ files: { id: string }[] }>(DRIVE, {
    query: {
      q: `name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
      fields: "files(id)",
    },
  });
  id = found.files[0]?.id ?? (await gfetch<{ id: string }>(DRIVE, {
    method: "POST",
    json: { name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" },
  })).id;
  await setSetting("drive_folder_id", id);
  return id;
}

export async function listDriveBackups(): Promise<DriveBackup[]> {
  const folder = await folderId();
  const r = await gfetch<{ files: DriveBackup[] }>(DRIVE, {
    query: {
      q: `'${folder}' in parents and trashed=false`,
      orderBy: "createdTime desc",
      fields: "files(id,name,createdTime,size)",
      pageSize: 100,
    },
  });
  return r.files;
}

async function upload(name: string, bytes: Uint8Array): Promise<void> {
  const folder = await folderId();
  // Simple multipart upload (fine up to 5 MB; years of lessons are well under 1 MB).
  const boundary = `tp${Math.random().toString(36).slice(2)}`;
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, parents: [folder], mimeType: "application/x-sqlite3" }) +
      `\r\n--${boundary}\r\nContent-Type: application/x-sqlite3\r\n\r\n`,
  );
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  await gfetch("https://www.googleapis.com/upload/drive/v3/files", {
    method: "POST",
    query: { uploadType: "multipart", fields: "id" },
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: body as unknown as BodyInit,
  });
  const all = await listDriveBackups();
  for (const f of all.slice(KEEP_DRIVE)) await gfetch(`${DRIVE}/${f.id}`, { method: "DELETE" }).catch(() => {});
}

export interface BackupResult {
  local: string;
  uploaded: boolean;
  uploadError?: string;
}

export async function backupNow(): Promise<BackupResult> {
  const { path, name } = await snapshot();
  const now = new Date().toISOString();
  await setSetting("last_backup", now);
  if (!(await driveReady())) return { local: path, uploaded: false };
  try {
    const { readFile } = await fs();
    await upload(name, await readFile(path));
    await setSetting("last_backup_drive", now);
    return { local: path, uploaded: true };
  } catch (e) {
    return { local: path, uploaded: false, uploadError: (e as Error).message };
  }
}

const DAY_MS = 20 * 60 * 60 * 1000;
const older = (iso: string) => !iso || Date.now() - Date.parse(iso) > DAY_MS;

/** Daily backup: a local copy, and a Drive copy whenever Drive is reachable. */
export async function autoBackup(): Promise<void> {
  const needLocal = older(await getSetting("last_backup"));
  const needDrive = (await driveReady()) && older(await getSetting("last_backup_drive"));
  if (needLocal || needDrive) await backupNow();
}

// ---------- restore ----------

/**
 * Checks that the file is a Tutor Planner database and prepares it for restoring:
 * clears the Google sync position so the next sync re-reads the calendar from scratch.
 */
export function prepareRestore(SQL: SqlJsStatic, bytes: Uint8Array): Uint8Array {
  const magic = new TextDecoder().decode(bytes.slice(0, 15));
  if (magic !== "SQLite format 3") throw new Error("This file is not a Tutor Planner backup.");
  const copy = bytes.slice();
  copy[18] = 1; // WAL → rollback journal, so it opens as a single self-contained file
  copy[19] = 1;
  const d = new SQL.Database(copy);
  try {
    const tables = new Set(d.exec("SELECT name FROM sqlite_master WHERE type='table'")[0]?.values.flat() as string[]);
    if (!["students", "lessons", "payments", "settings"].every((t) => tables.has(t)))
      throw new Error("This file is not a Tutor Planner backup.");
    const version = Number(d.exec("PRAGMA user_version")[0].values[0][0]);
    if (version > MIGRATIONS.length) throw new Error("This backup was made by a newer version of the app. Please update the app first.");
    d.run("DELETE FROM settings WHERE key IN ('gcal_sync_token', 'gcal_unmatched')");
    return d.export();
  } finally {
    d.close();
  }
}

async function stageAndRestart(bytes: Uint8Array): Promise<void> {
  const { default: initSqlJs } = await import("sql.js");
  const { default: wasmUrl } = await import("sql.js/dist/sql-wasm.wasm?url");
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const ready = prepareRestore(SQL, bytes);
  await snapshot(); // the current data is kept as a local backup too
  const { writeFile } = await fs();
  const { appConfigDir, join } = await import("@tauri-apps/api/path");
  await writeFile(await join(await appConfigDir(), "tutor-planner.restore.db"), ready);
  await invoke("restart_app");
}

export async function restoreFromDrive(id: string): Promise<void> {
  const res = await gfetch<Response>(`${DRIVE}/${id}`, { query: { alt: "media" }, raw: true });
  await stageAndRestart(new Uint8Array(await res.arrayBuffer()));
}

export async function restoreFromFile(path: string): Promise<void> {
  const { readFile } = await fs();
  await stageAndRestart(await readFile(path));
}
