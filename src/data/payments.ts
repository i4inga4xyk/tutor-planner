import { getDb } from "../lib/db";
import { nowIso } from "../lib/time";
import { balance, isPaymentDue, lessonsPerPayment, type Balance, type Charge } from "../domain/billing";
import type { Payment, PaymentView, PayMethod, Student } from "./types";

const PVIEW = `SELECT p.*, s.display_name, s.full_name, s.color FROM payments p JOIN students s ON s.id = p.student_id`;

export async function listPayments(from: string, to: string): Promise<PaymentView[]> {
  const db = await getDb();
  return db.select<PaymentView>(`${PVIEW} WHERE p.paid_on >= ? AND p.paid_on <= ? ORDER BY p.paid_on DESC, p.id DESC`, [from, to]);
}

export async function paymentsOf(studentId: number): Promise<Payment[]> {
  const db = await getDb();
  return db.select<Payment>("SELECT * FROM payments WHERE student_id=? ORDER BY paid_on DESC, id DESC", [studentId]);
}

export async function pendingReceipts(): Promise<PaymentView[]> {
  const db = await getDb();
  return db.select<PaymentView>(`${PVIEW} WHERE p.receipt_sent = 0 ORDER BY p.paid_on, p.id`);
}

export interface NewPayment {
  studentId: number;
  amountCents: number;
  paidOn: string;
  method: PayMethod;
  receiptSent: boolean;
  note?: string;
}

export async function addPayment(p: NewPayment): Promise<number> {
  const db = await getDb();
  const r = await db.execute(
    "INSERT INTO payments (student_id, amount_cents, paid_on, method, receipt_sent, note, created_at) VALUES (?,?,?,?,?,?,?)",
    [p.studentId, p.amountCents, p.paidOn, p.method, p.receiptSent ? 1 : 0, p.note ?? "", nowIso()],
  );
  return r.lastInsertId;
}

export async function setReceiptSent(id: number, sent: boolean): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE payments SET receipt_sent=? WHERE id=?", [sent ? 1 : 0, id]);
}

export async function deletePayment(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM payments WHERE id=?", [id]);
}

// ---------- accounts (what each student owes) ----------

async function charges(studentId?: number): Promise<(Charge & { studentId: number })[]> {
  const db = await getDb();
  const rows = await db.select<{ student_id: number; lesson_id: number; start: string; price_cents: number }>(
    `SELECT a.student_id, a.lesson_id, l.start, a.price_cents FROM attendees a
     JOIN lessons l ON l.id = a.lesson_id
     WHERE l.status = 'given' AND a.present = 1 ${studentId ? "AND a.student_id = ?" : ""}`,
    studentId ? [studentId] : [],
  );
  return rows.map((r) => ({ studentId: r.student_id, lessonId: r.lesson_id, start: r.start, priceCents: r.price_cents }));
}

export interface Account {
  balance: Balance;
  lastPaidOn: string | null;
  due: boolean;
}

export async function accounts(students: Student[]): Promise<Map<number, Account>> {
  const db = await getDb();
  const all = await charges();
  const paid = await db.select<{ student_id: number; total: number; last: string }>(
    "SELECT student_id, SUM(amount_cents) AS total, MAX(paid_on) AS last FROM payments GROUP BY student_id",
  );
  const out = new Map<number, Account>();
  for (const s of students) {
    const p = paid.find((x) => x.student_id === s.id);
    const b = balance(all.filter((c) => c.studentId === s.id), p?.total ?? 0);
    out.set(s.id, { balance: b, lastPaidOn: p?.last ?? null, due: isPaymentDue(b.unpaid.length, s.due_after) });
  }
  return out;
}

export interface StudentAccount extends Account {
  payments: Payment[];
  /** paymentId → lessons that payment finished paying for */
  perPayment: Map<number, Charge[]>;
}

export async function accountOf(student: Student): Promise<StudentAccount> {
  const cs = await charges(student.id);
  const payments = await paymentsOf(student.id);
  const total = payments.reduce((s, p) => s + p.amount_cents, 0);
  const b = balance(cs, total);
  return {
    balance: b,
    lastPaidOn: payments[0]?.paid_on ?? null,
    due: isPaymentDue(b.unpaid.length, student.due_after),
    payments,
    perPayment: lessonsPerPayment(cs, payments.map((p) => ({ id: p.id, paidOn: p.paid_on, amountCents: p.amount_cents }))),
  };
}
