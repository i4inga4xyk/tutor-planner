import { MIGRATIONS } from "./schema";

export type Param = string | number | null;

export interface Db {
  select<T>(sql: string, params?: Param[]): Promise<T[]>;
  execute(sql: string, params?: Param[]): Promise<{ lastInsertId: number; rowsAffected: number }>;
}

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let current: Promise<Db> | null = null;

/** The app-wide database. Inside Tauri it is the real SQLite file; in a plain browser
 *  (`pnpm dev` preview) it is an in-memory sql.js database persisted to localStorage. */
export function getDb(): Promise<Db> {
  if (!current) current = openDefault();
  return current;
}

/** Tests inject their own database. */
export function setDb(db: Db): void {
  current = Promise.resolve(db);
}

async function openDefault(): Promise<Db> {
  if (isTauri()) {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const raw = await Database.load("sqlite:tutor-planner.db");
    const db: Db = {
      select: (sql, params = []) => raw.select(sql, params),
      execute: async (sql, params = []) => {
        const r = await raw.execute(sql, params);
        return { lastInsertId: Number(r.lastInsertId ?? 0), rowsAffected: r.rowsAffected };
      },
    };
    await migrate(db);
    return db;
  }
  const { openBrowserDb } = await import("./db.browser");
  return openBrowserDb();
}

export async function migrate(db: Db): Promise<void> {
  const [{ user_version }] = await db.select<{ user_version: number }>("PRAGMA user_version");
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    for (const stmt of MIGRATIONS[v]) await db.execute(stmt);
    await db.execute(`PRAGMA user_version = ${v + 1}`);
  }
}

/** Wraps a sql.js Database (browser preview and unit tests) in the Db interface. */
export function wrapSqlJs(
  sqlDb: import("sql.js").Database,
  onWrite?: () => void,
): Db {
  return {
    async select<T>(sql: string, params: Param[] = []) {
      const stmt = sqlDb.prepare(sql);
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      stmt.free();
      return rows;
    },
    async execute(sql: string, params: Param[] = []) {
      sqlDb.run(sql, params);
      const [[id]] = sqlDb.exec("SELECT last_insert_rowid()")[0]?.values ?? [[0]];
      const rowsAffected = sqlDb.getRowsModified();
      onWrite?.();
      return { lastInsertId: Number(id), rowsAffected };
    },
  };
}
