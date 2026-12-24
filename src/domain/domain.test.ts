import { describe, expect, it } from "vitest";
import { balance, coverage, isPaymentDue, lessonsPerPayment, type Charge } from "./billing";
import { firstOnOrAfter, occurrences } from "./schedule";
import { receiptLine, DEFAULT_RECEIPT_TEMPLATE } from "./receipt";
import { parsePhoneTitle, parseTime, type NameCandidate } from "./phoneTitle";

const ch = (lessonId: number, start: string, priceCents = 4000): Charge => ({ lessonId, start, priceCents });

describe("billing", () => {
  const charges = [ch(3, "2027-01-11T16:30"), ch(1, "2026-12-07T16:30"), ch(2, "2026-12-10T11:00")];

  it("applies payments to the oldest lessons first", () => {
    const b = balance(charges, 4000);
    expect(b.paid.map((c) => c.lessonId)).toEqual([1]);
    expect(b.unpaid.map((c) => c.lessonId)).toEqual([2, 3]);
    expect(b.owedCents).toBe(8000);
    expect(b.creditCents).toBe(0);
  });

  it("tracks partial payments and credit", () => {
    const partial = balance(charges, 6000);
    expect(partial.unpaid[0]).toMatchObject({ lessonId: 2, coveredCents: 2000 });
    expect(partial.owedCents).toBe(6000);
    const over = balance(charges, 13000);
    expect(over.unpaid).toEqual([]);
    expect(over.creditCents).toBe(1000);
  });

  it("works out which lessons a new payment pays for", () => {
    const { unpaid } = balance(charges, 2000);
    const cov = coverage(unpaid, 6000);
    expect(cov.map((c) => [c.charge.lessonId, c.full])).toEqual([[1, true], [2, true]]);
    expect(coverage(unpaid, 3000).map((c) => c.full)).toEqual([true, false]);
  });

  it("attributes lessons to each payment in date order", () => {
    const map = lessonsPerPayment(charges, [
      { id: 10, paidOn: "2027-01-20", amountCents: 6000 },
      { id: 9, paidOn: "2026-12-31", amountCents: 6000 },
    ]);
    expect(map.get(9)!.map((c) => c.lessonId)).toEqual([1]);
    expect(map.get(10)!.map((c) => c.lessonId)).toEqual([2, 3]);
  });

  it("flags payment due at the student's threshold", () => {
    expect(isPaymentDue(5, 6)).toBe(false);
    expect(isPaymentDue(6, 6)).toBe(true);
    expect(isPaymentDue(10, 0)).toBe(false);
  });
});

describe("schedule", () => {
  it("finds the first weekday on or after a date", () => {
    expect(firstOnOrAfter("2027-01-14", 1)).toBe("2027-01-18"); // Thu → next Mon
    expect(firstOnOrAfter("2027-01-18", 1)).toBe("2027-01-18");
  });

  it("expands weekly and bi-weekly rules within a range", () => {
    const weekly = { weekday: 1, startDate: "2027-01-04", everyWeeks: 1, endDate: null };
    expect(occurrences(weekly, "2027-01-10", "2027-01-31")).toEqual(["2027-01-11", "2027-01-18", "2027-01-25"]);
    const biweekly = { ...weekly, everyWeeks: 2, endDate: "2027-02-01" };
    expect(occurrences(biweekly, "2027-01-05", "2027-03-01")).toEqual(["2027-01-18", "2027-02-01"]);
  });

  it("crosses a DST change without drifting", () => {
    const rule = { weekday: 7, startDate: "2027-03-07", everyWeeks: 1, endDate: null };
    expect(occurrences(rule, "2027-03-01", "2027-03-21")).toEqual(["2027-03-07", "2027-03-14", "2027-03-21"]);
  });
});

describe("receipt line", () => {
  it("uses the payment month and the full name", () => {
    expect(receiptLine(DEFAULT_RECEIPT_TEMPLATE, "Liam Michael Chen", "2027-01-14")).toBe(
      "по английскому языку за январь 2027 Liam Michael Chen",
    );
  });
  it("drops the name cleanly when there is none", () => {
    expect(receiptLine(DEFAULT_RECEIPT_TEMPLATE, "  ", "2026-12-02")).toBe("по английскому языку за декабрь 2026");
  });
});

describe("phone titles", () => {
  const people: NameCandidate[] = [
    { kind: "student", id: 1, name: "Emma Wilson" },
    { kind: "student", id: 2, name: "Emma" },
    { kind: "student", id: 3, name: "Liam Chen" },
    { kind: "group", id: 1, name: "Weekend group" },
  ];

  it("parses times in common phone formats", () => {
    expect(parseTime("Emma 10am").time).toBe("10:00");
    expect(parseTime("Emma 5:30 pm").time).toBe("17:30");
    expect(parseTime("Emma 12pm").time).toBe("12:00");
    expect(parseTime("Emma 4").time).toBe("16:00");
    expect(parseTime("Emma 17:30").time).toBe("17:30");
    expect(parseTime("Emma").time).toBeNull();
  });

  it("matches students by display name", () => {
    expect(parsePhoneTitle("Emma 10am", people).match?.id).toBe(2); // exact beats first-name
    expect(parsePhoneTitle("liam 4pm", people).match).toMatchObject({ kind: "student", id: 3 });
    expect(parsePhoneTitle("Liam Chen 4pm", people).match?.id).toBe(3);
    expect(parsePhoneTitle("Weekend group 11am", people).match).toMatchObject({ kind: "group" });
    expect(parsePhoneTitle("Dentist 1pm", people).match).toBeNull();
  });
});
