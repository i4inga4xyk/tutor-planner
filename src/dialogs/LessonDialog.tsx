import { useState } from "react";
import {
  attendeesOf, deleteLesson, getLesson, markGiven, previousNotes, saveNotes, setAttendee, setStatus,
} from "../data/lessons";
import type { Attendee, LessonView } from "../data/types";
import { money, parseMoney, dollars } from "../lib/money";
import { endOf, fmtDay, fmtDayYear, fmtTime, fmtTimeRange, toLocal } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { Icon } from "../ui/Icon";
import { copyText, CopyButton, DialogHead, Dot, Modal } from "../ui/kit";
import { navigate, openDialog, replaceDialog } from "../ui/nav";
import { CancelDialog } from "./CancelDialog";
import { MoveDialog } from "./MoveDialog";

export const openLesson = (id: number) => openDialog((close) => <LessonDialog id={id} close={close} />);

/** A past lesson nobody has marked as given / no-show / cancelled yet ("?" badge). */
export const isUnmarked = (l: Pick<LessonView, "status" | "start" | "duration_min">) =>
  l.status === "scheduled" && endOf(l.start, l.duration_min) <= toLocal(new Date());

const STATUS: Record<string, [string, string]> = {
  scheduled: ["Scheduled", "gr"],
  given: ["Given", "ok"],
  no_show: ["No-show", "gr"],
  cancelled: ["Cancelled", "no"],
};

export function invitationText(l: LessonView): string {
  const hello = l.group_id ? "Hi everyone!" : `Hi ${l.who.split(" ")[0]}!`;
  return `${hello} Our next lesson is on ${fmtDay(l.start)} at ${fmtTime(l.start)}. Join here: ${l.meet_link}`;
}

function LessonDialog({ id, close }: { id: number; close: () => void }) {
  const data = useData(async () => {
    const l = await getLesson(id);
    if (!l) return null;
    const [att, prev] = await Promise.all([attendeesOf(id), previousNotes(l)]);
    return { l, att, prev };
  }, [id]);
  const [noteForm, setNoteForm] = useState<null | "give" | "edit">(null);
  const [done, setDone] = useState("");
  const [hw, setHw] = useState("");

  if (data === undefined) return null;
  if (data === null) {
    close();
    return null;
  }
  const { l, att, prev } = data;
  const unmarked = isUnmarked(l);
  const [statusText, statusCls] = unmarked ? ["Not marked yet", "pending"] : STATUS[l.status];

  const openNotes = (mode: "give" | "edit") => {
    setDone(l.note_done);
    setHw(l.note_homework);
    setNoteForm(mode);
  };
  const submitNotes = async () => {
    await mutate(() => (noteForm === "give" ? markGiven(l.id, done, hw) : saveNotes(l.id, done, hw)));
    setNoteForm(null);
    if (noteForm === "give") close();
  };
  const ownerLink = () =>
    l.student_id ? navigate({ page: "student", id: l.student_id }) : navigate({ page: "students", tab: "groups" });

  return (
    <Modal onClose={close}>
      <DialogHead
        onClose={close}
        title={<>
          <Dot color={l.color} size={11} />
          <button className="linkish" style={{ color: "var(--ink)", fontWeight: 700, fontSize: 16 }} onClick={ownerLink}>{l.who}</button>
          <span className="badge gr">{l.group_id ? "Group" : "Individual"} · {l.duration_min} min</span>
          <span className={`badge ${statusCls}`}>{statusText}</span>
        </>}
      />
      <div className="stack" style={{ gap: 6 }}>
        <div className="meta"><Icon name="clock" size={15} />{fmtDayYear(l.start)} · <b style={{ color: "var(--ink)" }}>{fmtTimeRange(l.start, l.duration_min)}</b></div>
        {l.moved_from && (
          <div className="meta small"><Icon name="move" size={15} />Moved from {fmtDay(l.moved_from)} at {fmtTime(l.moved_from)}{l.move_reason ? ` · ${l.move_reason}` : ""}</div>
        )}
      </div>

      {l.status === "cancelled" && (
        <div className="note">Cancelled{l.cancel_reason ? `: ${l.cancel_reason}` : ""}. No charge.
          {l.to_reschedule ? " It's on the “To reschedule” list. Pick a new time with Reschedule." : ""}</div>
      )}
      {unmarked && !noteForm && <div className="note warn">This lesson has passed. How did it go?</div>}

      {prev && l.status !== "cancelled" && (
        <div className="prevnote">
          <div className="lbl">From last lesson · {fmtDay(prev.start)}</div>
          {prev.note_done && <div><b>Did:</b> {prev.note_done}</div>}
          {prev.note_homework && <div><b>Homework:</b> {prev.note_homework}</div>}
        </div>
      )}

      {noteForm ? (
        <div className="stack" style={{ gap: 10 }}>
          <div className="field"><label>What we did · where we stopped</label>
            <textarea autoFocus value={done} onChange={(e) => setDone(e.target.value)} placeholder="e.g. Unit 7, stopped at p. 42" /></div>
          <div className="field"><label>Homework</label>
            <textarea value={hw} onChange={(e) => setHw(e.target.value)} placeholder="e.g. Ex. 3–5, p. 43" style={{ minHeight: 48 }} /></div>
          <div className="small muted">This note will show on the next lesson with {l.group_id ? "this group" : l.who.split(" ")[0]}.</div>
          <div className="dlg-foot">
            <button className="btn" onClick={() => setNoteForm(null)}>Back</button>
            <button className="btn good" onClick={submitNotes}><Icon name="check" size={14} />{noteForm === "give" ? "Save · mark as given" : "Save notes"}</button>
          </div>
        </div>
      ) : (
        <>
          {(l.note_done || l.note_homework) && (
            <div className="panel" style={{ padding: "9px 12px", gap: 3 }}>
              <div className="lbl" style={{ display: "flex" }}>Notes from this lesson<span className="grow" />
                <button className="linkish small" onClick={() => openNotes("edit")}>Edit</button></div>
              {l.note_done && <div><b>Did:</b> {l.note_done}</div>}
              {l.note_homework && <div><b>Homework:</b> {l.note_homework}</div>}
            </div>
          )}

          {l.status !== "cancelled" && <MeetRow l={l} />}
          {l.status !== "cancelled" && <Prices l={l} att={att} />}

          <Actions l={l} onGive={() => openNotes("give")} onEditNotes={() => openNotes("edit")} close={close} />
        </>
      )}
    </Modal>
  );
}

function MeetRow({ l }: { l: LessonView }) {
  if (!l.meet_link)
    return (
      <div className="small muted">
        No Meet link yet. Add it on {l.group_id ? "the group's" : `${l.who.split(" ")[0]}'s`} page.
      </div>
    );
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="lbl">Google Meet · permanent link</div>
      <div className="row" style={{ flex: "none" }}>
        <span className="linkbox"><Icon name="video" size={15} />{l.meet_link.replace(/^https?:\/\//, "")}</span>
        <span style={{ flex: "none" }}><CopyButton text={l.meet_link} message="Meet link copied" /></span>
      </div>
      <button className="btn block" onClick={() => copyText(invitationText(l), "Invitation copied")}>
        <Icon name="msg" size={14} />Copy invitation for {l.group_id ? "the group" : l.who.split(" ")[0]}
      </button>
    </div>
  );
}

function PriceInput({ cents, onSave }: { cents: number; onSave: (c: number) => void }) {
  const [v, setV] = useState(dollars(cents));
  const commit = () => {
    const c = parseMoney(v);
    if (c === null) setV(dollars(cents));
    else if (c !== cents) onSave(c);
  };
  return (
    <input className="money" style={{ width: 84 }} value={`$${v}`.replace(/^\$\$/, "$")}
      onChange={(e) => setV(e.target.value.replace(/^\$/, ""))} onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );
}

function Prices({ l, att }: { l: LessonView; att: Attendee[] }) {
  if (!l.group_id) {
    const a = att[0];
    if (!a) return null;
    return (
      <div className="row" style={{ alignItems: "center", flex: "none" }}>
        <div className="field" style={{ flex: "none" }}><label>Price</label>
          <PriceInput cents={a.price_cents} onSave={(c) => mutate(() => setAttendee(l.id, a.student_id, c, true))} /></div>
        <div className="small muted" style={{ alignSelf: "flex-end", paddingBottom: 8 }}>
          Changing it here affects only this lesson.
        </div>
      </div>
    );
  }
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="lbl">Students · price each</div>
      {att.map((a) => (
        <div key={a.student_id} className="row" style={{ alignItems: "center", flex: "none" }}>
          <label className="check" style={{ flex: 1 }}>
            <input type="checkbox" checked={!!a.present}
              onChange={(e) => mutate(() => setAttendee(l.id, a.student_id, a.price_cents, e.target.checked))} />
            {a.display_name}{!a.present && <span className="muted small">absent · not charged</span>}
          </label>
          <span style={{ flex: "none" }}>
            <PriceInput cents={a.price_cents} onSave={(c) => mutate(() => setAttendee(l.id, a.student_id, c, !!a.present))} />
          </span>
        </div>
      ))}
      {att.length > 0 && <div className="small muted">Total {money(att.filter((a) => a.present).reduce((s, a) => s + a.price_cents, 0))}</div>}
    </div>
  );
}

function Actions({ l, onGive, onEditNotes, close }: {
  l: LessonView; onGive: () => void; onEditNotes: () => void; close: () => void;
}) {
  const move = () => replaceDialog((c) => <MoveDialog lesson={l} close={c} />);
  const cancel = () => replaceDialog((c) => <CancelDialog lesson={l} close={c} />);
  const del = async () => {
    if (!confirm(`Delete this lesson completely? Use Cancel instead if it just didn't happen.`)) return;
    await mutate(() => deleteLesson(l.id));
    close();
  };
  const status = (s: "scheduled" | "no_show") => mutate(() => setStatus(l.id, s));
  return (
    <>
      <div className="dlg-foot" style={{ justifyContent: "stretch" }}>
        {l.status === "scheduled" && <>
          <button className="btn good" style={{ flex: 1.3 }} onClick={onGive}><Icon name="check" size={14} />Mark as given</button>
          <button className="btn" style={{ flex: 1 }} onClick={move}>Move…</button>
          <button className="btn danger" style={{ flex: 1 }} onClick={cancel}>Cancel…</button>
        </>}
        {l.status === "given" && <>
          <button className="btn" style={{ flex: 1 }} onClick={onEditNotes}><Icon name="note" size={14} />{l.note_done || l.note_homework ? "Edit notes" : "Add notes"}</button>
          <button className="btn" style={{ flex: 1 }} onClick={move}>Move…</button>
        </>}
        {l.status === "no_show" && <>
          <button className="btn good" style={{ flex: 1 }} onClick={onGive}><Icon name="check" size={14} />Mark as given</button>
          <button className="btn danger" style={{ flex: 1 }} onClick={cancel}>Cancel…</button>
        </>}
        {l.status === "cancelled" && <>
          <button className="btn pri" style={{ flex: 1 }} onClick={move}>Reschedule…</button>
          <button className="btn" style={{ flex: 1 }} onClick={() => status("scheduled")}><Icon name="undo" size={14} />Restore</button>
        </>}
      </div>
      <div className="dlg-foot" style={{ marginTop: -4 }}>
        {l.status === "scheduled" && <button className="btn ghost sm" onClick={() => status("no_show")}>Student didn't show up</button>}
        {(l.status === "given" || l.status === "no_show") &&
          <button className="btn ghost sm" onClick={() => status("scheduled")}><Icon name="undo" size={13} />Back to not marked</button>}
        <span className="grow" />
        <button className="btn ghost sm" style={{ color: "var(--bad)" }} onClick={del}><Icon name="trash" size={13} />Delete</button>
      </div>
    </>
  );
}
