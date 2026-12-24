import { useState } from "react";
import { addDays, parseISO } from "date-fns";
import { lessonsInRange, moveLesson } from "../data/lessons";
import type { LessonView } from "../data/types";
import { datePart, endOf, fmtDay, fmtTime, fmtTimeRange, timePart, toDate } from "../lib/time";
import { TimeSelect } from "../ui/TimeSelect";
import { mutate, useData } from "../lib/useData";
import { Chips, DialogHead, Dot, Modal } from "../ui/kit";
import { BusyWarning } from "../google/ui";

const REASONS = ["Student asked", "I asked", "Illness", "Other"] as const;
const shiftDays = (d: string, n: number) => toDate(addDays(parseISO(d), n));

export function MoveDialog({ lesson: l, close }: { lesson: LessonView; close: () => void }) {
  const base = l.status === "cancelled" ? toDate(new Date()) : datePart(l.start);
  const [date, setDate] = useState(l.status === "cancelled" ? base : datePart(l.start));
  const [time, setTime] = useState(timePart(l.start));
  const [duration, setDuration] = useState(l.duration_min);
  const [reason, setReason] = useState<string | null>(l.status === "cancelled" ? null : "Student asked");

  const start = `${date}T${time}`;
  const clashes = useData(async () => {
    if (!date || !time) return [];
    const day = await lessonsInRange(`${date}T00:00`, `${shiftDays(date, 1)}T00:00`);
    const end = endOf(start, duration);
    return day.filter((o) => o.id !== l.id && o.status !== "cancelled" && o.start < end && endOf(o.start, o.duration_min) > start);
  }, [start, duration]);

  const save = async () => {
    await mutate(() => moveLesson(l.id, start, duration, reason ?? ""));
    close();
  };

  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title={l.status === "cancelled" ? "Reschedule lesson" : "Move lesson"} />
      <div className="dlg-sub"><Dot color={l.color} /> {l.who} · was {fmtDay(l.start)} at {fmtTime(l.start)}</div>
      <div className="field"><label>Quick picks</label>
        <div className="chips">
          <button className="chip" onClick={() => setDate(shiftDays(datePart(l.start), 1))}>Same time next day</button>
          <button className="chip" onClick={() => setDate(shiftDays(datePart(l.start), 7))}>Same time next week</button>
        </div>
      </div>
      <div className="row">
        <div className="field"><label>Date</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="field"><label>Time</label><TimeSelect value={time} onChange={setTime} /></div>
        <div className="field" style={{ flex: 0.7 }}><label>Minutes</label>
          <input type="number" min={15} step={15} value={duration} onChange={(e) => setDuration(Number(e.target.value) || 60)} /></div>
      </div>
      {date && time && <div className="small muted">New time: {fmtDay(start)} · {fmtTimeRange(start, duration)}</div>}
      {clashes && clashes.length > 0 && (
        <div className="note warn">Overlaps with {clashes.map((c) => `${c.who} (${fmtTimeRange(c.start, c.duration_min)})`).join(", ")}.</div>
      )}
      {date && time && <BusyWarning start={start} duration={duration} />}
      <div className="field"><label>Reason (optional)</label>
        <Chips value={reason} options={REASONS.map((r) => [r, r])} onChange={(r) => setReason(r === reason ? null : r)} />
      </div>
      <div className="dlg-foot">
        <button className="btn" onClick={close}>Back</button>
        <button className="btn pri" onClick={save} disabled={!date || !time}>{l.status === "cancelled" ? "Reschedule" : "Move lesson"}</button>
      </div>
    </Modal>
  );
}
