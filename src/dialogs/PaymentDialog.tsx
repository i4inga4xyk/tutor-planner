import { useState } from "react";
import { coverage } from "../domain/billing";
import { receiptLine } from "../domain/receipt";
import { accountOf, addPayment } from "../data/payments";
import { getSetting } from "../data/settings";
import { getStudent } from "../data/students";
import type { PayMethod } from "../data/types";
import { dollars, money, parseMoney } from "../lib/money";
import { fmtDate, today } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { Icon } from "../ui/Icon";
import { CopyButton, DialogHead, Dot, Modal, Seg, toast } from "../ui/kit";
import { openDialog } from "../ui/nav";

export const openPayment = (studentId: number) =>
  openDialog((close) => <PaymentDialog studentId={studentId} close={close} />);

function PaymentDialog({ studentId, close }: { studentId: number; close: () => void }) {
  const data = useData(async () => {
    const s = await getStudent(studentId);
    if (!s) return null;
    return { s, acc: await accountOf(s), template: await getSetting("receipt_template") };
  }, [studentId]);
  const [amount, setAmount] = useState<string | null>(null);
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState<PayMethod | null>(null);
  const [sent, setSent] = useState(false);

  if (!data) return null;
  const { s, acc, template } = data;
  const amountStr = amount ?? (acc.balance.owedCents ? dollars(acc.balance.owedCents) : "");
  const cents = parseMoney(amountStr);
  const m = method ?? s.pay_method;
  const covers = cents ? coverage(acc.balance.unpaid, cents) : [];
  const fully = covers.filter((c) => c.full).length;
  const leftover = cents ? Math.max(0, cents - acc.balance.owedCents) : 0;
  const line = receiptLine(template, s.full_name, date || today());

  const save = async () => {
    if (!cents || !date) return;
    await mutate(() => addPayment({ studentId, amountCents: cents, paidOn: date, method: m, receiptSent: sent }));
    toast(sent ? "Payment saved" : "Payment saved · receipt pending");
    close();
  };

  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title={<><Icon name="dollar" size={17} />Record payment</>} />
      <div className="dlg-sub"><Dot color={s.color} /> {s.display_name} · {acc.balance.unpaid.length} unpaid lessons · owes {money(acc.balance.owedCents)}</div>
      <div className="row">
        <div className="field"><label>Amount</label>
          <input className="money" autoFocus value={amountStr} onChange={(e) => setAmount(e.target.value)} placeholder="$" /></div>
        <div className="field"><label>Date received</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      <div className="field"><label>How was it paid?</label>
        <Seg value={m} options={[["cash", "Cash"], ["card", "Card / bank transfer"]]} onChange={setMethod} /></div>
      <div className="field"><label>This pays for</label>
        {covers.length === 0 ? <div className="empty">{acc.balance.unpaid.length ? "Enter an amount." : "No unpaid lessons. This will count as paid in advance."}</div> : (
          <div className="note" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "4px 10px", background: "var(--surface)", border: "1px solid var(--line)" }}>
            {covers.map(({ charge, full }) => (
              <span key={charge.lessonId} className="small" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <Icon name={full ? "check" : "clock"} size={12} />{fmtDate(charge.start).replace(/, \d{4}$/, "")}{full ? "" : " (part)"}
              </span>
            ))}
          </div>
        )}
        <span className="hint">
          {fully} lesson{fully === 1 ? "" : "s"} fully paid. Oldest unpaid lessons are paid first.
          {leftover > 0 && ` ${money(leftover)} will count towards future lessons.`}
        </span>
      </div>
      <div className="hr" />
      <div className="field"><label>Receipt line</label>
        <div className="row" style={{ alignItems: "center" }}>
          <span className="linkbox" style={{ color: "var(--ink)", background: "var(--surface-2)" }}>{line}</span>
          <span style={{ flex: "none" }}><CopyButton text={line} message="Receipt line copied" /></span>
        </div>
        {!s.full_name && <span className="hint">No full name on {s.display_name}'s page, so the line has no name.</span>}
      </div>
      <label className="check"><input type="checkbox" checked={sent} onChange={(e) => setSent(e.target.checked)} />Receipt already sent to student</label>
      {!sent && <div className="small muted">The payment will show as “Receipt pending” until you mark it sent.</div>}
      <div className="dlg-foot">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn pri" onClick={save} disabled={!cents || !date}>Save payment</button>
      </div>
    </Modal>
  );
}
