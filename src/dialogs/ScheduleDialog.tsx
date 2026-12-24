import { useState } from "react";
import { addDays, parseISO } from "date-fns";
import { changeSeries, endSeries } from "../data/series";
import type { Series } from "../data/types";
import { dollars, parseMoney } from "../lib/money";
import { fmtClock, toDate, today, WEEKDAYS_SHORT } from "../lib/time";
import { TimeSelect } from "../ui/TimeSelect";
import { mutate } from "../lib/useData";
import { Chips, DialogHead, Modal, Seg, toast } from "../ui/kit";
import { openDialog } from "../ui/nav";

export const openScheduleChange = (s: Series, who: string) =>
  openDialog((close) => <ScheduleDialog series={s} who={who} close={close} />);

export const describeSeries = (s: Series) =>
  `${s.every_weeks > 1 ? `Every ${s.every_weeks} weeks · ` : ""}${WEEKDAYS_SHORT[s.weekday - 1]} ${fmtClock(s.start_time)}`;

function ScheduleDialog({ series: s, who, close }: { series: Series; who: string; close: () => void }) {
  const [mode, setMode] = useState<"change" | "stop">("change");
  const [from, setFrom] = useState(today() > s.start_date ? today() : s.start_date);
  const [weekday, setWeekday] = useState(s.weekday);
  const [time, setTime] = useState(s.start_time);
  const [duration, setDuration] = useState(s.duration_min);
  const [price, setPrice] = useState(dollars(s.price_cents));
  const cents = parseMoney(price);

  const save = async () => {
    if (mode === "stop") {
      await mutate(() => endSeries(s.id, toDate(addDays(parseISO(from), -1))));
      toast("Regular lesson stopped");
    } else {
      if (cents === null) return;
      await mutate(() => changeSeries(s, from, { weekday, startTime: time, durationMin: duration, priceCents: cents, everyWeeks: s.every_weeks }));
      toast("Schedule changed");
    }
    close();
  };

  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title="Change the regular schedule" />
      <div className="dlg-sub">{who} · now {describeSeries(s)} · {s.duration_min} min</div>
      <Seg value={mode} options={[["change", "Move to a new slot"], ["stop", "Stop this lesson"]]} onChange={setMode} />
      <div className="field"><label>{mode === "change" ? "Starting from" : "No more lessons from"}</label>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 180 }} /></div>
      {mode === "change" ? (
        <>
          <div className="field"><label>New day</label>
            <Chips value={weekday} options={WEEKDAYS_SHORT.map((d, i) => [i + 1, d])} onChange={setWeekday} /></div>
          <div className="row">
            <div className="field"><label>Time</label><TimeSelect value={time} onChange={setTime} /></div>
            <div className="field"><label>Minutes</label><input type="number" min={15} step={15} value={duration} onChange={(e) => setDuration(Number(e.target.value) || 60)} /></div>
            <div className="field"><label>Price</label><input className="money" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
          </div>
          <div className="note">Past lessons stay as they were. Future lessons move to the new slot. Lessons you already moved by hand are kept.</div>
        </>
      ) : (
        <div className="note">Regular lessons from this date on are removed. Past lessons, and ones you already moved by hand, are kept.</div>
      )}
      <div className="dlg-foot">
        <button className="btn" onClick={close}>Cancel</button>
        <button className={`btn ${mode === "stop" ? "danger" : "pri"}`} onClick={save} disabled={!from || (mode === "change" && cents === null)}>
          {mode === "stop" ? "Stop regular lesson" : "Change schedule"}
        </button>
      </div>
    </Modal>
  );
}
