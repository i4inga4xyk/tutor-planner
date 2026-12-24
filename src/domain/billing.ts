// Students pay after a bunch of lessons. We never store "which payment paid which lesson":
// payments are applied to given lessons oldest-first (FIFO). That keeps edits (changing a
// price, deleting a payment, un-marking a lesson) consistent automatically.

export interface Charge {
  lessonId: number;
  start: string;
  priceCents: number;
}

export interface UnpaidCharge extends Charge {
  /** Part of the price already covered by earlier payments (partial payment). */
  coveredCents: number;
}

export interface Balance {
  paid: Charge[];
  unpaid: UnpaidCharge[];
  /** Still owed for given lessons. */
  owedCents: number;
  /** Paid in advance beyond all given lessons. */
  creditCents: number;
}

const byStart = (a: Charge, b: Charge) =>
  a.start < b.start ? -1 : a.start > b.start ? 1 : a.lessonId - b.lessonId;

export function balance(charges: Charge[], totalPaidCents: number): Balance {
  let remaining = totalPaidCents;
  const paid: Charge[] = [];
  const unpaid: UnpaidCharge[] = [];
  for (const c of [...charges].sort(byStart)) {
    if (remaining >= c.priceCents) {
      paid.push(c);
      remaining -= c.priceCents;
    } else {
      unpaid.push({ ...c, coveredCents: remaining });
      remaining = 0;
    }
  }
  const owedCents = unpaid.reduce((s, u) => s + u.priceCents - u.coveredCents, 0);
  return { paid, unpaid, owedCents, creditCents: remaining };
}

export interface Coverage {
  charge: UnpaidCharge;
  /** true = this payment finishes paying for the lesson */
  full: boolean;
}

/** Which currently-unpaid lessons a new payment of `amountCents` would pay for. */
export function coverage(unpaid: UnpaidCharge[], amountCents: number): Coverage[] {
  let remaining = amountCents;
  const out: Coverage[] = [];
  for (const u of unpaid) {
    if (remaining <= 0) break;
    const need = u.priceCents - u.coveredCents;
    out.push({ charge: u, full: remaining >= need });
    remaining -= need;
  }
  return out;
}

export interface PaymentLite {
  id: number;
  paidOn: string;
  createdAt?: string;
  amountCents: number;
}

/** For each payment, the lessons it finished paying for (FIFO over payments in date order). */
export function lessonsPerPayment(charges: Charge[], payments: PaymentLite[]): Map<number, Charge[]> {
  const sorted = [...charges].sort(byStart);
  const pays = [...payments].sort((a, b) =>
    a.paidOn !== b.paidOn ? (a.paidOn < b.paidOn ? -1 : 1) : a.id - b.id,
  );
  const result = new Map<number, Charge[]>();
  let i = 0;
  let carry = 0; // money already applied to sorted[i]
  for (const p of pays) {
    const finished: Charge[] = [];
    let money = p.amountCents;
    while (i < sorted.length && money > 0) {
      const need = sorted[i].priceCents - carry;
      if (money >= need) {
        money -= need;
        finished.push(sorted[i]);
        i++;
        carry = 0;
      } else {
        carry += money;
        money = 0;
      }
    }
    result.set(p.id, finished);
  }
  return result;
}

export const isPaymentDue = (unpaidCount: number, dueAfter: number): boolean =>
  dueAfter > 0 && unpaidCount >= dueAfter;
