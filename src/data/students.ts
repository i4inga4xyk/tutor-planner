import { getDb } from "../lib/db";
import { nowIso } from "../lib/time";
import type { Group, GroupWithMembers, Student } from "./types";

export const STUDENT_COLORS = [
  "#3b82f6", "#f97316", "#10b981", "#8b5cf6", "#ec4899", "#d4a106",
  "#0ea5b7", "#ef4444", "#6366f1", "#84cc16", "#a16207", "#64748b",
];

/** Light tint of a student color for lesson backgrounds. */
export function tint(hex: string, amount = 0.16): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(255 - (255 - c) * amount);
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

export const initials = (name: string): string =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export async function listStudents(opts: { archived?: boolean } = {}): Promise<Student[]> {
  const db = await getDb();
  return db.select<Student>(
    "SELECT * FROM students WHERE archived = ? ORDER BY display_name COLLATE NOCASE",
    [opts.archived ? 1 : 0],
  );
}

export async function getStudent(id: number): Promise<Student | null> {
  const db = await getDb();
  const [s] = await db.select<Student>("SELECT * FROM students WHERE id = ?", [id]);
  return s ?? null;
}

export type StudentInput = Omit<Student, "id" | "created_at" | "archived"> & { id?: number };

export async function saveStudent(s: StudentInput): Promise<number> {
  const db = await getDb();
  const vals = [
    s.display_name.trim(), s.full_name.trim(), s.color, s.price_cents, s.duration_min,
    s.pay_method, s.due_after, s.meet_link.trim(), s.contact.trim(), s.about,
  ];
  if (s.id) {
    await db.execute(
      `UPDATE students SET display_name=?, full_name=?, color=?, price_cents=?, duration_min=?,
       pay_method=?, due_after=?, meet_link=?, contact=?, about=? WHERE id=?`,
      [...vals, s.id],
    );
    // Name/link changes show up in Google Calendar events.
    await db.execute(
      "UPDATE lessons SET dirty=1, updated_at=? WHERE student_id=? AND status IN ('scheduled','given','no_show')",
      [nowIso(), s.id],
    );
    return s.id;
  }
  const r = await db.execute(
    `INSERT INTO students (display_name, full_name, color, price_cents, duration_min, pay_method,
     due_after, meet_link, contact, about, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [...vals, nowIso()],
  );
  return r.lastInsertId;
}

export async function setStudentArchived(id: number, archived: boolean): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE students SET archived=? WHERE id=?", [archived ? 1 : 0, id]);
}

// ---------- groups ----------

export async function listGroups(opts: { archived?: boolean } = {}): Promise<GroupWithMembers[]> {
  const db = await getDb();
  const groups = await db.select<Group>(
    "SELECT * FROM groups WHERE archived = ? ORDER BY name COLLATE NOCASE",
    [opts.archived ? 1 : 0],
  );
  const members = await db.select<Student & { group_id: number }>(
    `SELECT s.*, gm.group_id FROM group_members gm JOIN students s ON s.id = gm.student_id
     ORDER BY s.display_name COLLATE NOCASE`,
  );
  return groups.map((g) => ({ ...g, members: members.filter((m) => m.group_id === g.id) }));
}

export async function getGroup(id: number): Promise<GroupWithMembers | null> {
  const all = [...(await listGroups()), ...(await listGroups({ archived: true }))];
  return all.find((g) => g.id === id) ?? null;
}

export type GroupInput = Omit<Group, "id" | "created_at" | "archived"> & { id?: number; memberIds: number[] };

export async function saveGroup(g: GroupInput): Promise<number> {
  const db = await getDb();
  let id = g.id;
  const vals = [g.name.trim(), g.color, g.price_cents, g.duration_min, g.meet_link.trim()];
  if (id) {
    await db.execute(
      "UPDATE groups SET name=?, color=?, price_cents=?, duration_min=?, meet_link=? WHERE id=?",
      [...vals, id],
    );
    await db.execute("DELETE FROM group_members WHERE group_id=?", [id]);
    await db.execute(
      "UPDATE lessons SET dirty=1, updated_at=? WHERE group_id=? AND status IN ('scheduled','given','no_show')",
      [nowIso(), id],
    );
  } else {
    const r = await db.execute(
      "INSERT INTO groups (name, color, price_cents, duration_min, meet_link, created_at) VALUES (?,?,?,?,?,?)",
      [...vals, nowIso()],
    );
    id = r.lastInsertId;
  }
  for (const sid of g.memberIds)
    await db.execute("INSERT INTO group_members (group_id, student_id) VALUES (?,?)", [id, sid]);
  return id;
}

export async function setGroupArchived(id: number, archived: boolean): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE groups SET archived=? WHERE id=?", [archived ? 1 : 0, id]);
}
