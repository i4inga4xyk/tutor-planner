// Browser-only preview database (used by `pnpm dev` outside Tauri). Never used in the real app.
import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { migrate, setDb, wrapSqlJs, type Db } from "./db";

const KEY = "tutor-planner-preview-db";

export async function openBrowserDb(): Promise<Db> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const saved = localStorage.getItem(KEY);
  const raw = saved
    ? new SQL.Database(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)))
    : new SQL.Database();

  let timer: number | undefined;
  const persist = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const bytes = raw.export();
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      localStorage.setItem(KEY, btoa(bin));
    }, 300);
  };

  const db = wrapSqlJs(raw, persist);
  await migrate(db);
  setDb(db); // repositories call getDb(); make it resolve before seeding
  if (!saved) {
    const { seedSampleData } = await import("../data/seed");
    await seedSampleData(db);
  }
  return db;
}

export function resetBrowserDb(): void {
  localStorage.removeItem(KEY);
  location.reload();
}
