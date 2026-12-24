import { useState } from "react";
import { listStudents, saveGroup, saveStudent, STUDENT_COLORS } from "../data/students";
import type { GroupWithMembers, PayMethod, Student } from "../data/types";
import { dollars, parseMoney } from "../lib/money";
import { mutate, useData } from "../lib/useData";
import { Chips, DialogHead, Modal, Seg } from "../ui/kit";
import { navigate, openDialog } from "../ui/nav";
import { CreateMeetButton } from "../google/ui";

export const openStudentForm = (s?: Student) =>
  openDialog((close) => <StudentForm student={s} close={close} />);

export const openGroupForm = (g?: GroupWithMembers) =>
  openDialog((close) => <GroupForm group={g} close={close} />);

function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="swatches">
      {STUDENT_COLORS.map((c) => (
        <button key={c} type="button" className={c === value ? "on" : ""} style={{ background: c }} onClick={() => onChange(c)} aria-label={c} />
      ))}
    </div>
  );
}

function StudentForm({ student: s, close }: { student?: Student; close: () => void }) {
  const existing = useData(() => listStudents(), []);
  const [f, setF] = useState({
    display_name: s?.display_name ?? "",
    full_name: s?.full_name ?? "",
    color: s?.color ?? STUDENT_COLORS[Math.floor(Math.random() * 8)],
    price: s ? dollars(s.price_cents) : "40",
    duration_min: s?.duration_min ?? 60,
    pay_method: (s?.pay_method ?? "card") as PayMethod,
    due_after: String(s?.due_after ?? 8),
    meet_link: s?.meet_link ?? "",
    contact: s?.contact ?? "",
    about: s?.about ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const price = parseMoney(f.price);
  const due = Number(f.due_after);
  const dupe = existing?.some((o) => o.id !== s?.id && o.display_name.trim().toLowerCase() === f.display_name.trim().toLowerCase());
  const valid = f.display_name.trim() && price !== null && Number.isInteger(due) && due >= 1 && !dupe;

  const save = async () => {
    if (!valid) return;
    const id = await mutate(() => saveStudent({
      id: s?.id, display_name: f.display_name, full_name: f.full_name, color: f.color, price_cents: price!,
      duration_min: f.duration_min, pay_method: f.pay_method, due_after: due, meet_link: f.meet_link,
      contact: f.contact, about: f.about,
    }));
    close();
    if (!s) navigate({ page: "student", id });
  };

  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title={s ? "Edit student" : "New student"} />
      <div className="row">
        <div className="field"><label>Display name</label>
          <input autoFocus value={f.display_name} onChange={(e) => set("display_name", e.target.value)} placeholder="Emma Wilson" />
          {dupe ? <span className="err">Another student already has this name.</span>
            : <span className="hint">Shown everywhere. In Google Calendar on the phone, a new event titled “{f.display_name.split(" ")[0] || "Emma"} 10am” becomes a lesson.</span>}</div>
      </div>
      <div className="field"><label>Full name (optional)</label>
        <input value={f.full_name} onChange={(e) => set("full_name", e.target.value)} placeholder="Surname, name, or both" />
        <span className="hint">Only used on the student's page and in the receipt line.</span></div>
      <div className="field"><label>Color</label><Swatches value={f.color} onChange={(c) => set("color", c)} /></div>
      <div className="row">
        <div className="field"><label>Usual price</label><input className="money" value={f.price} onChange={(e) => set("price", e.target.value)} /></div>
        <div className="field" style={{ flex: 2 }}><label>Usual length</label>
          <Chips value={f.duration_min} options={[[45, "45 min"], [60, "60 min"], [90, "90 min"]]} onChange={(v) => set("duration_min", v)} /></div>
      </div>
      <div className="row">
        <div className="field"><label>Usually pays by</label>
          <Seg value={f.pay_method} options={[["card", "Card / transfer"], ["cash", "Cash"]]} onChange={(v) => set("pay_method", v)} /></div>
        <div className="field"><label>Payment due after</label>
          <div className="row" style={{ alignItems: "center" }}>
            <input type="number" min={1} value={f.due_after} onChange={(e) => set("due_after", e.target.value)} style={{ width: 70, flex: "none" }} />
            <span className="muted">unpaid lessons</span></div></div>
      </div>
      <div className="field"><label>Google Meet link (permanent)</label>
        <div className="row" style={{ alignItems: "center" }}>
          <input value={f.meet_link} onChange={(e) => set("meet_link", e.target.value)} placeholder="https://meet.google.com/…" />
          {!f.meet_link && <CreateMeetButton onCreated={(url) => set("meet_link", url)} />}
        </div></div>
      <div className="field"><label>Contact</label>
        <input value={f.contact} onChange={(e) => set("contact", e.target.value)} placeholder="Phone, email, Telegram…" /></div>
      <div className="field"><label>About</label>
        <textarea value={f.about} onChange={(e) => set("about", e.target.value)} placeholder="Goals, level, parents' contacts…" style={{ minHeight: 48 }} /></div>
      <div className="dlg-foot">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn pri" onClick={save} disabled={!valid}>{s ? "Save" : "Add student"}</button>
      </div>
    </Modal>
  );
}

function GroupForm({ group: g, close }: { group?: GroupWithMembers; close: () => void }) {
  const students = useData(() => listStudents(), []);
  const [name, setName] = useState(g?.name ?? "");
  const [color, setColor] = useState(g?.color ?? "#0ea5b7");
  const [price, setPrice] = useState(g ? dollars(g.price_cents) : "25");
  const [duration, setDuration] = useState(g?.duration_min ?? 60);
  const [meet, setMeet] = useState(g?.meet_link ?? "");
  const [members, setMembers] = useState<number[]>(g?.members.map((m) => m.id) ?? []);
  const cents = parseMoney(price);
  const valid = name.trim() && cents !== null && members.length > 0;

  const save = async () => {
    if (!valid) return;
    await mutate(() => saveGroup({ id: g?.id, name, color, price_cents: cents!, duration_min: duration, meet_link: meet, memberIds: members }));
    close();
  };

  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title={g ? "Edit group" : "New group"} />
      <div className="field"><label>Name</label><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Weekend group" /></div>
      <div className="field"><label>Color</label><Swatches value={color} onChange={setColor} /></div>
      <div className="row">
        <div className="field"><label>Price per student</label><input className="money" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div className="field" style={{ flex: 2 }}><label>Usual length</label>
          <Chips value={duration} options={[[45, "45 min"], [60, "60 min"], [90, "90 min"]]} onChange={setDuration} /></div>
      </div>
      <div className="field"><label>Google Meet link (permanent)</label>
        <div className="row" style={{ alignItems: "center" }}>
          <input value={meet} onChange={(e) => setMeet(e.target.value)} placeholder="https://meet.google.com/…" />
          {!meet && <CreateMeetButton onCreated={setMeet} />}
        </div></div>
      <div className="field"><label>Students</label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, maxHeight: 180, overflow: "auto" }}>
          {students?.map((s) => (
            <label key={s.id} className="check">
              <input type="checkbox" checked={members.includes(s.id)}
                onChange={(e) => setMembers(e.target.checked ? [...members, s.id] : members.filter((m) => m !== s.id))} />
              {s.display_name}
            </label>
          ))}
        </div>
        <span className="hint">Each student pays for their own group lessons. Changes apply to lessons created from now on.</span>
      </div>
      <div className="dlg-foot">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn pri" onClick={save} disabled={!valid}>{g ? "Save" : "Add group"}</button>
      </div>
    </Modal>
  );
}
