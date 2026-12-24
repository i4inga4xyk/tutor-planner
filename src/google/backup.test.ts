import { describe, expect, it } from "vitest";
import initSqlJs from "sql.js";
import { migrate, wrapSqlJs } from "../lib/db";
import { MIGRATIONS } from "../lib/schema";
import { prepareRestore } from "./backup";

async function makeDb(setup?: (d: import("sql.js").Database) => void) {
  const SQL = await initSqlJs();
  const d = new SQL.Database();
  await migrate(wrapSqlJs(d));
  setup?.(d);
  return { SQL, bytes: d.export() };
}

describe("restore", () => {
  it("accepts a backup and clears the Google sync position", async () => {
    const { SQL, bytes } = await makeDb((d) => {
      d.run("INSERT INTO settings VALUES ('gcal_sync_token', 'abc'), ('receipt_template', 'x {name}')");
    });
    bytes[18] = 2; // as if written in WAL mode, like the live database
    bytes[19] = 2;
    const out = new SQL.Database(prepareRestore(SQL, bytes));
    const rows = out.exec("SELECT key, value FROM settings ORDER BY key")[0].values;
    expect(rows).toEqual([["receipt_template", "x {name}"]]);
  });

  it("rejects files that aren't Tutor Planner backups", async () => {
    const SQL = await initSqlJs();
    expect(() => prepareRestore(SQL, new TextEncoder().encode("hello, this is not a database at all"))).toThrow(/not a Tutor Planner backup/);
    const other = new SQL.Database();
    other.run("CREATE TABLE t (x)");
    expect(() => prepareRestore(SQL, other.export())).toThrow(/not a Tutor Planner backup/);
  });

  it("rejects backups from a newer app version", async () => {
    const { SQL, bytes } = await makeDb((d) => d.run(`PRAGMA user_version = ${MIGRATIONS.length + 1}`));
    expect(() => prepareRestore(SQL, bytes)).toThrow(/newer version/);
  });
});
