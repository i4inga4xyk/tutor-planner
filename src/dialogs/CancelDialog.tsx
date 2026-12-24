import { useState } from "react";
import { cancelLesson } from "../data/lessons";
import type { LessonView } from "../data/types";
import { fmtDay, fmtTime } from "../lib/time";
import { mutate } from "../lib/useData";
import { Chips, DialogHead, Dot, Modal } from "../ui/kit";

const REASONS = ["Student cancelled", "I cancelled", "Illness", "Holiday"] as const;

export function CancelDialog({ lesson: l, close }: { lesson: LessonView; close: () => void }) {
  const [reason, setReason] = useState<string>("Student cancelled");
  const [later, setLater] = useState(true);
  const save = async () => {
    await mutate(() => cancelLesson(l.id, reason, later));
    close();
  };
  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title="Cancel lesson" />
      <div className="dlg-sub"><Dot color={l.color} /> {l.who} · {fmtDay(l.start)} at {fmtTime(l.start)}</div>
      <div className="field"><label>Reason</label>
        <Chips value={reason} options={REASONS.map((r) => [r, r])} onChange={setReason} />
      </div>
      <div className="field"><label>What next?</label>
        <label className="check"><input type="radio" checked={later} onChange={() => setLater(true)} />Put on the <b>“To reschedule”</b> list</label>
        <label className="check"><input type="radio" checked={!later} onChange={() => setLater(false)} />Just cancel it</label>
      </div>
      <div className="note good">No charge. Cancelled lessons never count towards payments.</div>
      <div className="dlg-foot">
        <button className="btn" onClick={close}>Back</button>
        <button className="btn danger" onClick={save}>Cancel lesson</button>
      </div>
    </Modal>
  );
}
