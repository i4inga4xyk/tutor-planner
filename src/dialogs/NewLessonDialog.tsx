import { useState } from "react";
import { addDays, parseISO } from "date-fns";
import { createLesson } from "../data/lessons";
import { createSeries } from "../data/series";
import { listGroups, listStudents } from "../data/students";
import { HORIZON_DAYS, firstOnOrAfter, occurrences } from "../domain/schedule";
import { dollars, money, parseMoney } from "../lib/money";
import { fmtDayYear, fmtTimeRange, isoWeekday, toDate, today, WEEKDAYS_SHORT } from "../lib/time";
import { TimeSelect } from "../ui/TimeSelect";
import { mutate, useData } from "../lib/useData";
import { Icon } from "../ui/Icon";
import { Chips, DialogHead, Modal, Seg, toast } from "../ui/kit";
import { openDialog } from "../ui/nav";
import { BusyWarning } from "../google/ui";

export interface NewLessonPreset {
  date?: string;
  time?: string;
  studentId?: number;
  groupId?: number;
  repeat?: boolean;
}

export const openNewLesson = (p: NewLessonPreset = {}) =>
  openDialog((close) => <NewLessonDialog preset={p} close={close} />);

type Repeat = "once" | "1" | "2";

function NewLessonDialog({ preset, close }: { preset: NewLessonPreset; close: () => void }) {
  const people = useData(async () => ({ students: await listStudents(), groups: await listGroups() }), []);
  const [kind, setKind] = useState<"student" | "group">(preset.groupId ? "group" : "student");
  const [ownerId, setOwnerId] = useState<number | null>(preset.groupId ?? preset.studentId ?? null);
  const [date, setDate] = useState(preset.date ?? today());
  const [time, setTime] = useState(preset.time ?? "15:00");
  const [duration, setDuration] = useState<number | null>(null);
  const [price, setPrice] = useState<string | null>(null);
  const [repeat, setRepeat] = useState<Repeat>(preset.repeat ? "1" : "once");
  const [days, setDays] = useState<number[]>([isoWeekday(parseISO(preset.date ?? today()))]);
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);

  if (!people) return null;
  const owner = kind === "student"
    ? people.students.find((s) => s.id === ownerId)
    : people.groups.find((g) => g.id === ownerId);
  const ownerName = owner ? ("display_name" in owner ? owner.display_name : owner.name) : "";
  const dur = duration ?? owner?.duration_min ?? 60;
  const priceStr = price ?? (owner ? dollars(owner.price_cents) : "");
  const priceCents = parseMoney(priceStr);

  const horizon = toDate(addDays(new Date(), HORIZON_DAYS));
  const count = repeat === "once" ? 1 : days.reduce((n, wd) => n + occurrences(
    { weekday: wd, startDate: firstOnOrAfter(date, wd), everyWeeks: Number(repeat), endDate: until || null },
    date, until && until < horizon ? until : horizon,
  ).length, 0);

  const valid = owner && date && time && priceCents !== null && (repeat === "once" || days.length > 0) && count > 0;

  const save = async () => {
    if (!valid || !owner) return;
    setBusy(true);
    const o = kind === "student" ? { studentId: owner.id } : { groupId: owner.id };
    await mutate(async () => {
      if (repeat === "once") {
        await createLesson({ owner: o, start: `${date}T${time}`, durationMin: dur, priceCents: priceCents! });
      } else {
        for (const wd of days)
          await createSeries({
            owner: o, weekday: wd, startTime: time, durationMin: dur, priceCents: priceCents!,
            everyWeeks: Number(repeat), fromDate: date, endDate: until || null,
          });
      }
    });
    toast(repeat === "once" ? "Lesson added" : `${count} lessons added`);
    close();
  };

  const list = kind === "student" ? people.students.map((s) => [s.id, s.display_name] as const) : people.groups.map((g) => [g.id, g.name] as const);

  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title="New lesson" />
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="field" style={{ flex: "none" }}><label>Type</label>
          <Seg value={kind} options={[["student", "Individual"], ["group", "Group"]]}
            onChange={(k) => { setKind(k); setOwnerId(null); setPrice(null); setDuration(null); }} /></div>
        <div className="field"><label>{kind === "student" ? "Student" : "Group"}</label>
          <select value={ownerId ?? ""} onChange={(e) => { setOwnerId(Number(e.target.value) || null); setPrice(null); setDuration(null); }} autoFocus>
            <option value="">Choose…</option>
            {list.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </select></div>
      </div>
      {list.length === 0 && <div className="note warn">Add a {kind === "student" ? "student" : "group"} first on the Students page.</div>}
      <div className="row">
        <div className="field"><label>{repeat === "once" ? "Date" : "Starting"}</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="field" style={{ flex: 0.8 }}><label>Time</label><TimeSelect value={time} onChange={setTime} /></div>
        <div className="field" style={{ flex: 0.7 }}><label>Price{kind === "group" ? " each" : ""}</label>
          <input className="money" value={priceStr} onChange={(e) => setPrice(e.target.value)} placeholder="$" /></div>
      </div>
      <div className="field"><label>Length</label>
        <div className="row" style={{ alignItems: "center" }}>
          <Chips value={dur} options={[[45, "45 min"], [60, "60 min"], [90, "90 min"]]} onChange={setDuration} />
          <input type="number" min={15} step={15} value={dur} onChange={(e) => setDuration(Number(e.target.value) || 60)} style={{ width: 80, flex: "none" }} />
        </div></div>
      <div className="field"><label>Repeat</label>
        <Chips value={repeat} options={[["once", "Just once"], ["1", "Every week"], ["2", "Every 2 weeks"]]} onChange={setRepeat} /></div>
      {repeat !== "once" && (
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="field" style={{ flex: "none" }}><label>On days</label>
            <div className="days">{WEEKDAYS_SHORT.map((d, i) => (
              <button key={d} type="button" className={days.includes(i + 1) ? "on" : ""}
                onClick={() => setDays(days.includes(i + 1) ? days.filter((x) => x !== i + 1) : [...days, i + 1].sort())}>{d.slice(0, 2)}</button>
            ))}</div></div>
          <div className="field"><label>Until (optional)</label><input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></div>
        </div>
      )}
      {owner && (
        <div className="small muted" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Icon name="video" size={14} />
          {owner.meet_link ? `Meet: ${ownerName}'s permanent link` : `No Meet link for ${ownerName} yet (add it on their page)`}
        </div>
      )}
      {owner && repeat === "once" && date && time && (
        <div className="small muted">{fmtDayYear(`${date}T${time}`)} · {fmtTimeRange(`${date}T${time}`, dur)} · {priceCents !== null ? money(priceCents) : "?"}</div>
      )}
      {date && time && <BusyWarning start={`${date}T${time}`} duration={dur} />}
      {owner && repeat !== "once" && !until && <div className="small muted">Lessons are filled in about 6 months ahead and keep extending automatically.</div>}
      <div className="dlg-foot">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn pri" onClick={save} disabled={!valid || busy}>
          {repeat === "once" ? "Add lesson" : `Add ${count} lessons`}
        </button>
      </div>
    </Modal>
  );
}
