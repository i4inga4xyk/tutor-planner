import { useState } from "react";
import { accounts } from "../data/payments";
import { allActiveSeries } from "../data/series";
import { listGroups, listStudents, setGroupArchived, setStudentArchived } from "../data/students";
import { money } from "../lib/money";
import { fmtDate } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { describeSeries } from "../dialogs/ScheduleDialog";
import { openGroupForm, openStudentForm } from "../dialogs/StudentForms";
import { Icon } from "../ui/Icon";
import { Avatar, Pips, Seg } from "../ui/kit";
import { navigate } from "../ui/nav";

type Tab = "active" | "groups" | "archived";

export function StudentsPage({ tab: initial }: { tab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial ?? "active");
  const [q, setQ] = useState("");
  const data = useData(async () => {
    const [students, archived, groups, archivedGroups, series] = await Promise.all([
      listStudents(), listStudents({ archived: true }), listGroups(), listGroups({ archived: true }), allActiveSeries(),
    ]);
    return { students, archived, groups, archivedGroups, series, acc: await accounts([...students, ...archived]) };
  }, []);
  if (!data) return <div className="page" />;
  const match = (name: string) => name.toLowerCase().includes(q.trim().toLowerCase());
  const scheduleOf = (o: { studentId?: number; groupId?: number }) =>
    data.series.filter((s) => (o.studentId ? s.student_id === o.studentId : s.group_id === o.groupId)).map(describeSeries).join(" · ");

  return (
    <div className="page">
      <div className="toolbar">
        <h1>Students</h1>
        <span style={{ marginLeft: 10 }}>
          <Seg value={tab} onChange={setTab} options={[
            ["active", `Active · ${data.students.length}`], ["groups", `Groups · ${data.groups.length}`],
            ["archived", `Archived · ${data.archived.length + data.archivedGroups.length}`],
          ]} />
        </span>
        <span className="grow" />
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} />
        {tab === "groups"
          ? <button className="btn pri" onClick={() => openGroupForm()}><Icon name="plus" size={14} />Add group</button>
          : <button className="btn pri" onClick={() => openStudentForm()}><Icon name="plus" size={14} />Add student</button>}
      </div>
      <div className="scroll"><div className="content">
        {tab === "active" && (data.students.length === 0
          ? <div className="empty">No students yet. Add your first student to start planning lessons.</div>
          : (
          <table className="t">
            <thead><tr><th>Name</th><th>Usual schedule</th><th className="r">Price</th><th>Unpaid lessons</th>
              <th className="r">Owes</th><th>Last paid</th><th>Pays by</th><th /></tr></thead>
            <tbody>
              {data.students.filter((s) => match(s.display_name)).map((s) => {
                const a = data.acc.get(s.id)!;
                const n = a.balance.unpaid.length;
                return (
                  <tr key={s.id} className="click" onClick={() => navigate({ page: "student", id: s.id })}>
                    <td><div className="nm"><Avatar name={s.display_name} color={s.color} />{s.display_name}</div></td>
                    <td className="muted">{[scheduleOf({ studentId: s.id }), ...data.groups.filter((g) => g.members.some((m) => m.id === s.id)).map((g) => `in ${g.name}`)].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="r">{money(s.price_cents)}</td>
                    <td><Pips count={Math.min(n, s.due_after)} max={s.due_after} due={a.due} />{n}{n > s.due_after ? "" : <span className="muted"> / {s.due_after}</span>}</td>
                    <td className="r"><b>{a.balance.owedCents ? money(a.balance.owedCents) : "—"}</b></td>
                    <td className="muted">{a.lastPaidOn ? fmtDate(a.lastPaidOn) : "—"}</td>
                    <td><Icon name={s.pay_method === "card" ? "card" : "cash"} size={14} /> {s.pay_method === "card" ? "Card" : "Cash"}</td>
                    <td>{a.due && <span className="badge due">Payment due</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}

        {tab === "groups" && (data.groups.length === 0
          ? <div className="empty">No groups yet. A group is several students in one lesson; each pays their own share.</div>
          : (
          <table className="t">
            <thead><tr><th>Group</th><th>Students</th><th>Usual schedule</th><th className="r">Price each</th><th /></tr></thead>
            <tbody>
              {data.groups.filter((g) => match(g.name)).map((g) => (
                <tr key={g.id}>
                  <td><div className="nm"><Avatar name={g.name} color={g.color} />{g.name}</div></td>
                  <td className="wrap muted">{g.members.map((m) => m.display_name).join(", ")}</td>
                  <td className="muted">{scheduleOf({ groupId: g.id }) || "—"}</td>
                  <td className="r">{money(g.price_cents)}</td>
                  <td className="r">
                    <button className="btn sm" onClick={() => openGroupForm(g)}><Icon name="edit" size={12} />Edit</button>{" "}
                    <button className="btn sm ghost" onClick={() => mutate(() => setGroupArchived(g.id, true))}>Archive</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}

        {tab === "archived" && (
          <>
            <div className="small muted">Archived students keep their lessons and payments (for your tax records) but are hidden everywhere else.</div>
            <table className="t">
              <tbody>
                {data.archived.filter((s) => match(s.display_name)).map((s) => (
                  <tr key={s.id} className="click" onClick={() => navigate({ page: "student", id: s.id })}>
                    <td><div className="nm"><Avatar name={s.display_name} color={s.color} />{s.display_name}</div></td>
                    <td className="muted">{data.acc.get(s.id)!.balance.owedCents ? `Still owes ${money(data.acc.get(s.id)!.balance.owedCents)}` : ""}</td>
                    <td className="r"><button className="btn sm" onClick={(e) => { e.stopPropagation(); mutate(() => setStudentArchived(s.id, false)); }}>Restore</button></td>
                  </tr>
                ))}
                {data.archivedGroups.map((g) => (
                  <tr key={`g${g.id}`}>
                    <td><div className="nm"><Avatar name={g.name} color={g.color} />{g.name} <span className="badge gr">group</span></div></td>
                    <td />
                    <td className="r"><button className="btn sm" onClick={() => mutate(() => setGroupArchived(g.id, false))}>Restore</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div></div>
    </div>
  );
}
