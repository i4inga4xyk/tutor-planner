import { receiptLine } from "../domain/receipt";
import { lessonsOfStudent, notesHistory } from "../data/lessons";
import { accountOf, deletePayment, setReceiptSent } from "../data/payments";
import { activeSeries } from "../data/series";
import { getSetting } from "../data/settings";
import { getStudent, setStudentArchived } from "../data/students";
import { money } from "../lib/money";
import { fmtDate, fmtDay, fmtTime, toLocal } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { openLesson } from "../dialogs/LessonDialog";
import { openNewLesson } from "../dialogs/NewLessonDialog";
import { openPayment } from "../dialogs/PaymentDialog";
import { describeSeries, openScheduleChange } from "../dialogs/ScheduleDialog";
import { openStudentForm } from "../dialogs/StudentForms";
import { Icon } from "../ui/Icon";
import { Avatar, copyText, CopyButton, Pips } from "../ui/kit";
import { navigate } from "../ui/nav";

export function StudentPage({ id }: { id: number }) {
  const data = useData(async () => {
    const s = await getStudent(id);
    if (!s) return null;
    const [acc, series, notes, lessons, template] = await Promise.all([
      accountOf(s), activeSeries({ studentId: id }), notesHistory(id), lessonsOfStudent(id), getSetting("receipt_template"),
    ]);
    return { s, acc, series, notes, lessons, template };
  }, [id]);
  if (data === undefined) return <div className="page" />;
  if (data === null) return <div className="page"><div className="content empty">Student not found.</div></div>;
  const { s, acc, series, notes, lessons, template } = data;
  const { unpaid, owedCents, creditCents } = acc.balance;
  const first = s.display_name.split(" ")[0];
  const now = toLocal(new Date());
  const year = String(new Date().getFullYear());
  const thisYear = lessons.filter((l) => l.start.startsWith(year));
  const next = lessons.find((l) => l.start > now && l.status === "scheduled");

  const reminder = unpaid.length
    ? `Hi ${first}! A quick reminder: ${unpaid.length} lesson${unpaid.length === 1 ? "" : "s"} from ${fmtDate(unpaid[0].start)} to ${fmtDate(unpaid[unpaid.length - 1].start)}, total ${money(owedCents)}. Thank you!`
    : "";

  return (
    <div className="page">
      <div className="toolbar" style={{ height: "auto", padding: "12px 16px", alignItems: "center" }}>
        <button className="btn ghost icon" onClick={() => navigate({ page: "students" })} aria-label="Back"><Icon name="back" /></button>
        <Avatar name={s.display_name} color={s.color} large />
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ fontSize: 19 }}>{s.display_name}</h1>
            {acc.due && <span className="badge due">Payment due</span>}
            {s.archived ? <span className="badge gr">Archived</span> : null}
          </div>
          <div className="small muted" style={{ marginTop: 2 }}>
            {s.full_name ? <>Full name: <b style={{ color: "var(--ink-2)" }}>{s.full_name}</b> · </> : null}
            {s.contact || "No contact"} · usually pays by <b style={{ color: "var(--ink-2)" }}>{s.pay_method}</b> · {money(s.price_cents)} / {s.duration_min} min
          </div>
        </div>
        <span className="grow" />
        <button className="btn" onClick={() => openStudentForm(s)}><Icon name="edit" size={14} />Edit</button>
        <button className="btn ghost" onClick={() => mutate(() => setStudentArchived(s.id, !s.archived))}>{s.archived ? "Restore" : "Archive"}</button>
      </div>

      <div className="scroll"><div className="content" style={{ display: "grid", gridTemplateColumns: "1.1fr 1fr", alignItems: "start" }}>
        <div className="stack">
          <div className="panel">
            <h4>Unpaid lessons
              <span className={`badge ${acc.due ? "due" : "gr"}`}>{unpaid.length} · {money(owedCents)}</span>
              <span className="grow" />
              <button className="btn pri sm" onClick={() => openPayment(s.id)}><Icon name="dollar" size={13} />Record payment</button>
            </h4>
            <div className="small muted"><Pips count={Math.min(unpaid.length, s.due_after)} max={s.due_after} due={acc.due} />
              Payment due after {s.due_after} lessons{creditCents ? ` · ${money(creditCents)} paid in advance` : ""}</div>
            {unpaid.length === 0 ? <div className="empty">All given lessons are paid. 🎉</div> : (
              <table className="t">
                <tbody>
                  {unpaid.map((u, i) => (
                    <tr key={u.lessonId} className="click" onClick={() => openLesson(u.lessonId)}>
                      <td className="muted" style={{ width: 24 }}>{i + 1}</td>
                      <td>{fmtDay(u.start)}</td>
                      <td className="muted">{fmtTime(u.start)}</td>
                      <td className="r">{u.coveredCents ? <span className="muted small">{money(u.coveredCents)} paid of </span> : null}{money(u.priceCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {reminder && <button className="btn block" onClick={() => copyText(reminder, "Reminder copied")}><Icon name="msg" size={14} />Copy payment reminder</button>}
          </div>

          <div className="panel">
            <h4>Lesson notes</h4>
            {notes.length === 0 ? <div className="empty">Notes you write after “Mark as given” appear here.</div> : (
              <div className="stack" style={{ gap: 10, maxHeight: 420, overflow: "auto" }}>
                {notes.map((n) => (
                  <div key={n.id} style={{ cursor: "pointer" }} onClick={() => openLesson(n.id)}>
                    <div className="lbl">{fmtDay(n.start)}{n.group_id ? ` · ${n.who}` : ""}</div>
                    {n.note_done && <div>{n.note_done}</div>}
                    {n.note_homework && <div className="muted">Homework: {n.note_homework}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="panel">
            <h4>Regular schedule<span className="grow" />
              <button className="btn sm" onClick={() => openNewLesson({ studentId: s.id, repeat: true })}><Icon name="plus" size={12} />Add</button></h4>
            {series.length === 0 ? <div className="empty">No regular lessons. Add one, or plan single lessons from the calendar.</div> : series.map((r) => (
              <div key={r.id} className="row" style={{ alignItems: "center" }}>
                <span><b>{describeSeries(r)}</b> <span className="muted">· {r.duration_min} min · {money(r.price_cents)}</span>
                  {r.end_date && <span className="muted small"> · until {fmtDate(r.end_date)}</span>}</span>
                <span style={{ flex: "none" }}><button className="btn sm" onClick={() => openScheduleChange(r, s.display_name)}>Change…</button></span>
              </div>
            ))}
            {next && <div className="small muted">Next lesson: {fmtDay(next.start)} at {fmtTime(next.start)}</div>}
          </div>

          <div className="panel">
            <h4>Google Meet</h4>
            {s.meet_link ? (
              <div className="row" style={{ alignItems: "center" }}>
                <span className="linkbox"><Icon name="video" size={14} />{s.meet_link.replace(/^https?:\/\//, "")}</span>
                <span style={{ flex: "none" }}><CopyButton text={s.meet_link} message="Meet link copied" /></span>
              </div>
            ) : <div className="empty">No permanent link yet. <button className="linkish" onClick={() => openStudentForm(s)}>Add it</button></div>}
          </div>

          <div className="panel">
            <h4>Payment history</h4>
            {acc.payments.length === 0 ? <div className="empty">No payments yet.</div> : (
              <table className="t">
                <thead><tr><th>Date</th><th className="r">Amount</th><th>Method</th><th className="r">Lessons</th><th>Receipt</th><th /></tr></thead>
                <tbody>
                  {acc.payments.map((p) => (
                    <tr key={p.id}>
                      <td>{fmtDate(p.paid_on)}</td>
                      <td className="r">{money(p.amount_cents)}</td>
                      <td>{p.method === "card" ? "Card" : "Cash"}</td>
                      <td className="r">{acc.perPayment.get(p.id)?.length ?? 0}</td>
                      <td>
                        <button className={`badge btnish ${p.receipt_sent ? "ok" : "pending"}`} title="Click to change"
                          onClick={() => mutate(() => setReceiptSent(p.id, !p.receipt_sent))}>
                          {p.receipt_sent ? "✓ Sent" : "Pending"}
                        </button>
                      </td>
                      <td className="r">
                        <button className="btn ghost icon sm" title="Copy receipt line" onClick={() => copyText(receiptLine(template, s.full_name, p.paid_on), "Receipt line copied")}><Icon name="copy" size={13} /></button>
                        <button className="btn ghost icon sm" title="Delete payment" onClick={() => confirm(`Delete the ${money(p.amount_cents)} payment from ${fmtDate(p.paid_on)}?`) && mutate(() => deletePayment(p.id))}><Icon name="trash" size={13} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="panel">
            <h4>{first} in {year}</h4>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }} className="small muted">
              <div><div className="kpi-v">{thisYear.filter((l) => l.status === "given").length}</div>given</div>
              <div><div className="kpi-v">{money(acc.payments.filter((p) => p.paid_on.startsWith(year)).reduce((a, p) => a + p.amount_cents, 0))}</div>paid</div>
              <div><div className="kpi-v">{thisYear.filter((l) => l.status === "cancelled").length}</div>cancelled</div>
              <div><div className="kpi-v">{thisYear.filter((l) => l.moved_from).length}</div>moved</div>
            </div>
          </div>

          {s.about && <div className="panel"><h4>About</h4><div style={{ whiteSpace: "pre-wrap", color: "var(--ink-2)" }}>{s.about}</div></div>}
        </div>
      </div></div>
    </div>
  );
}
