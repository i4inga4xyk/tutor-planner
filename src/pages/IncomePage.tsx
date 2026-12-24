import { useState } from "react";
import { addMonths, endOfMonth, endOfQuarter, endOfYear, format, startOfMonth, startOfQuarter, startOfYear } from "date-fns";
import { receiptLine } from "../domain/receipt";
import { listPayments, setReceiptSent } from "../data/payments";
import { getSetting } from "../data/settings";
import { saveTextFile, toCsv } from "../lib/files";
import { money } from "../lib/money";
import { fmtDate, toDate } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { Icon } from "../ui/Icon";
import { Chips, copyText, Dot, Seg, toast } from "../ui/kit";
import { navigate } from "../ui/nav";

type Period = "month" | "quarter" | "year";
type Filter = "all" | "cash" | "card" | "pending";

const bounds = (p: Period, d: Date) =>
  p === "month" ? [startOfMonth(d), endOfMonth(d)] : p === "quarter" ? [startOfQuarter(d), endOfQuarter(d)] : [startOfYear(d), endOfYear(d)];
const step = { month: 1, quarter: 3, year: 12 };
const label = (p: Period, d: Date) =>
  p === "month" ? format(d, "MMMM yyyy") : p === "quarter" ? `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}` : String(d.getFullYear());

export function IncomePage() {
  const [period, setPeriod] = useState<Period>("year");
  const [anchor, setAnchor] = useState(new Date());
  const [filter, setFilter] = useState<Filter>("all");
  const [from, to] = bounds(period, anchor).map(toDate);
  const data = useData(async () => ({ payments: await listPayments(from, to), template: await getSetting("receipt_template") }), [from, to]);
  if (!data) return <div className="page" />;
  const { payments, template } = data;

  const sum = (f: (p: (typeof payments)[number]) => boolean) => payments.filter(f).reduce((s, p) => s + p.amount_cents, 0);
  const total = sum(() => true);
  const cash = sum((p) => p.method === "cash");
  const pending = payments.filter((p) => !p.receipt_sent);
  const shown = payments.filter((p) =>
    filter === "all" ? true : filter === "pending" ? !p.receipt_sent : p.method === filter);

  // Monthly breakdown inside the period.
  const months: { key: string; name: string; cash: number; card: number }[] = [];
  for (let m = startOfMonth(new Date(from)); toDate(m) <= to; m = addMonths(m, 1)) {
    const key = format(m, "yyyy-MM");
    const inM = payments.filter((p) => p.paid_on.startsWith(key));
    months.push({
      key, name: format(m, "MMMM"),
      cash: inM.filter((p) => p.method === "cash").reduce((s, p) => s + p.amount_cents, 0),
      card: inM.filter((p) => p.method === "card").reduce((s, p) => s + p.amount_cents, 0),
    });
  }

  const exportCsv = async () => {
    const rows: (string | number)[][] = [["Date", "Student", "Full name", "Method", "Amount (USD)", "Receipt sent", "Receipt line"]];
    for (const p of [...payments].reverse())
      rows.push([p.paid_on, p.display_name, p.full_name, p.method === "card" ? "Card / transfer" : "Cash",
        (p.amount_cents / 100).toFixed(2), p.receipt_sent ? "Yes" : "No", receiptLine(template, p.full_name, p.paid_on)]);
    rows.push([], ["Total", "", "", "", (total / 100).toFixed(2)], ["Cash", "", "", "", (cash / 100).toFixed(2)], ["Card / transfer", "", "", "", ((total - cash) / 100).toFixed(2)]);
    if (await saveTextFile(`income-${label(period, anchor).replace(/\s+/g, "-").toLowerCase()}.csv`, toCsv(rows))) toast("Exported");
  };

  return (
    <div className="page">
      <div className="toolbar">
        <h1>Income</h1>
        <span style={{ marginLeft: 10 }}><Seg value={period} onChange={setPeriod} options={[["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]]} /></span>
        <button className="btn icon" onClick={() => setAnchor(addMonths(anchor, -step[period]))} aria-label="Previous"><Icon name="left" size={15} /></button>
        <b style={{ minWidth: 110, textAlign: "center" }}>{label(period, anchor)}</b>
        <button className="btn icon" onClick={() => setAnchor(addMonths(anchor, step[period]))} aria-label="Next"><Icon name="right" size={15} /></button>
        <span className="grow" />
        <button className="btn pri" onClick={exportCsv} disabled={!payments.length}><Icon name="download" size={14} />Export to Excel</button>
      </div>
      <div className="scroll"><div className="content">
        <div className="kpis">
          <div className="kpi"><div className="k">Received</div><div className="v">{money(total)}</div><div className="d">{payments.length} payments</div></div>
          <div className="kpi"><div className="k"><Icon name="cash" size={12} /> Cash</div><div className="v">{money(cash)}</div>
            <div className="d">{total ? Math.round((cash / total) * 100) : 0}% of income</div></div>
          <div className="kpi"><div className="k"><Icon name="card" size={12} /> Card / transfer</div><div className="v">{money(total - cash)}</div>
            <div className="d">{total ? 100 - Math.round((cash / total) * 100) : 0}% of income</div></div>
          <div className="kpi"><div className="k">Receipts to send</div><div className={`v ${pending.length ? "warn" : ""}`}>{pending.length}</div>
            <div className="d">{pending.length ? `${money(pending.reduce((s, p) => s + p.amount_cents, 0))} in payments` : "All sent"}</div></div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: months.length > 1 ? "320px 1fr" : "1fr", gap: 14, alignItems: "start" }}>
          {months.length > 1 && (
            <div className="panel">
              <h4>By month</h4>
              <table className="t">
                <thead><tr><th>Month</th><th className="r">Cash</th><th className="r">Card</th><th className="r">Total</th></tr></thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.key}><td>{m.name}</td><td className="r">{money(m.cash)}</td><td className="r">{money(m.card)}</td><td className="r"><b>{money(m.cash + m.card)}</b></td></tr>
                  ))}
                  <tr className="total"><td>Total</td><td className="r">{money(cash)}</td><td className="r">{money(total - cash)}</td><td className="r">{money(total)}</td></tr>
                </tbody>
              </table>
            </div>
          )}
          <div className="panel">
            <h4>Payments<span className="grow" />
              <Chips value={filter} onChange={setFilter} options={[["all", "All"], ["cash", "Cash"], ["card", "Card"], ["pending", `Receipt pending · ${pending.length}`]]} /></h4>
            {shown.length === 0 ? <div className="empty">No payments here.</div> : (
              <table className="t">
                <thead><tr><th>Date</th><th>Student</th><th>Method</th><th className="r">Amount</th><th>Receipt</th><th /></tr></thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.id}>
                      <td>{fmtDate(p.paid_on)}</td>
                      <td><button className="linkish" style={{ color: "var(--ink)", display: "inline-flex", gap: 6, alignItems: "center" }}
                        onClick={() => navigate({ page: "student", id: p.student_id })}><Dot color={p.color} />{p.display_name}</button></td>
                      <td>{p.method === "card" ? "Card" : "Cash"}</td>
                      <td className="r">{money(p.amount_cents)}</td>
                      <td><button className={`badge btnish ${p.receipt_sent ? "ok" : "pending"}`} title="Click to change"
                        onClick={() => mutate(() => setReceiptSent(p.id, !p.receipt_sent))}>{p.receipt_sent ? "✓ Sent" : "Pending"}</button></td>
                      <td className="r"><button className="btn sm" onClick={() => copyText(receiptLine(template, p.full_name, p.paid_on), "Receipt line copied")}>
                        <Icon name="copy" size={12} />Receipt line</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        <div className="small muted">Income is counted by the date the money was received. Cancelled lessons are never charged.</div>
      </div></div>
    </div>
  );
}
