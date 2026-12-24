import { useState } from "react";
import { getDb } from "../lib/db";
import { money } from "../lib/money";
import { WEEKDAYS_SHORT } from "../lib/time";
import { useData } from "../lib/useData";
import { GroupedBars, HBars } from "../ui/charts";
import { Icon } from "../ui/Icon";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

async function loadStats(year: number) {
  const db = await getDb();
  const y = String(year);
  const lessons = await db.select<{ start: string; status: string; duration_min: number; moved_from: string | null }>(
    "SELECT start, status, duration_min, moved_from FROM lessons WHERE substr(start, 1, 4) = ?", [y]);
  const earned = await db.select<{ m: string; cents: number }>(
    `SELECT substr(l.start, 6, 2) AS m, SUM(a.price_cents) AS cents FROM attendees a JOIN lessons l ON l.id = a.lesson_id
     WHERE l.status = 'given' AND a.present = 1 AND substr(l.start, 1, 4) = ? GROUP BY m`, [y]);
  const received = await db.select<{ m: string; cents: number }>(
    "SELECT substr(paid_on, 6, 2) AS m, SUM(amount_cents) AS cents FROM payments WHERE substr(paid_on, 1, 4) = ? GROUP BY m", [y]);
  const byWho = await db.select<{ who: string; cents: number }>(
    `SELECT COALESCE(g.name, s.display_name) AS who, SUM(a.price_cents) AS cents
     FROM attendees a JOIN lessons l ON l.id = a.lesson_id
     LEFT JOIN groups g ON g.id = l.group_id LEFT JOIN students s ON s.id = l.student_id
     WHERE l.status = 'given' AND a.present = 1 AND substr(l.start, 1, 4) = ?
     GROUP BY who ORDER BY cents DESC`, [y]);
  return { lessons, earned, received, byWho };
}

export function StatsPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const d = useData(() => loadStats(year), [year]);
  if (!d) return <div className="page" />;

  const given = d.lessons.filter((l) => l.status === "given");
  const cancelled = d.lessons.filter((l) => l.status === "cancelled").length;
  const hours = given.reduce((s, l) => s + l.duration_min, 0) / 60;
  const earned = d.earned.reduce((s, r) => s + r.cents, 0);
  const received = d.received.reduce((s, r) => s + r.cents, 0);
  const counted = given.length + cancelled + d.lessons.filter((l) => l.status === "no_show").length;
  const byDay = WEEKDAYS_SHORT.map((_, i) => given.filter((l) => ((new Date(l.start).getDay() + 6) % 7) === i).length);
  const busiest = byDay.some((n) => n) ? WEEKDAYS_SHORT[byDay.indexOf(Math.max(...byDay))] : "—";

  const months = MONTHS.map((label, i) => {
    const m = String(i + 1).padStart(2, "0");
    return {
      label, tipLabel: `${label} ${year}`,
      a: d.earned.find((r) => r.m === m)?.cents ?? 0,
      b: d.received.find((r) => r.m === m)?.cents ?? 0,
    };
  });
  const kfmt = (c: number) => (c >= 100000 ? `$${(c / 100000).toFixed(c % 100000 ? 1 : 0)}k` : money(c));

  return (
    <div className="page">
      <div className="toolbar">
        <h1>Stats</h1>
        <button className="btn icon" style={{ marginLeft: 10 }} onClick={() => setYear(year - 1)} aria-label="Previous year"><Icon name="left" size={15} /></button>
        <b>{year}</b>
        <button className="btn icon" onClick={() => setYear(year + 1)} aria-label="Next year"><Icon name="right" size={15} /></button>
      </div>
      <div className="scroll"><div className="content">
        <div className="kpis">
          <div className="kpi"><div className="k">Lessons given</div><div className="v">{given.length}</div><div className="d">busiest day: {busiest}</div></div>
          <div className="kpi"><div className="k">Hours taught</div><div className="v">{Math.round(hours)}</div><div className="d">about {Math.round(hours / 52)} a week</div></div>
          <div className="kpi"><div className="k">Earned</div><div className="v">{money(earned)}</div><div className="d">{money(received)} received in {year}</div></div>
          <div className="kpi"><div className="k">Cancelled</div><div className="v">{cancelled}</div>
            <div className="d">{counted ? Math.round((cancelled / counted) * 100) : 0}% of lessons · {d.lessons.filter((l) => l.moved_from).length} moved</div></div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1.7fr 1fr", gap: 14, alignItems: "start" }}>
          <div className="panel">
            <h4>Income by month
              <span className="legend"><span><i style={{ background: "#257de0" }} />Earned (lessons given)</span><span><i style={{ background: "#f47230" }} />Received (payments)</span></span></h4>
            <GroupedBars data={months} aName="Earned" bName="Received" fmt={kfmt} />
          </div>
          <div className="panel">
            <h4>Earned by student</h4>
            {d.byWho.length ? <HBars data={d.byWho.map((r) => ({ label: r.who, value: r.cents }))} fmt={money} /> : <div className="empty">No lessons given in {year}.</div>}
          </div>
        </div>
        <div className="small muted">Earned counts given lessons by lesson date. Received counts payments by the date the money came in. They differ because students pay later.</div>
      </div></div>
    </div>
  );
}
