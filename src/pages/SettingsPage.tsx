import { useState } from "react";
import { DEFAULT_RECEIPT_TEMPLATE, receiptLine } from "../domain/receipt";
import { getSetting, setSetting } from "../data/settings";
import { isTauri } from "../lib/db";
import { today } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { Icon } from "../ui/Icon";
import { toast } from "../ui/kit";

export function SettingsPage() {
  const s = useData(async () => ({
    template: await getSetting("receipt_template"),
    reminder: await getSetting("reminder_minutes"),
    calendarId: await getSetting("gcal_calendar_id"),
  }), []);
  if (!s) return <div className="page" />;
  return (
    <div className="page">
      <div className="toolbar"><h1>Settings</h1></div>
      <div className="scroll"><div className="content" style={{ maxWidth: 720 }}>
        <div className="panel">
          <h4><Icon name="sync" size={15} />Google Calendar</h4>
          <div className="muted">
            Lessons are copied to a separate “Lessons” calendar in your Google account, so they appear on your phone with reminders.
            Changes you make on the phone come back here.
          </div>
          <div className="note warn">Google Calendar sync is the next part being built. Everything else already works without it.</div>
          <ReminderSetting value={s.reminder} />
        </div>
        <ReceiptTemplate value={s.template} />
        <div className="panel">
          <h4>Backups</h4>
          <div className="muted">Coming soon: the app copies its data file to a folder you choose (for example, inside Google Drive) every time it starts.</div>
        </div>
        {!isTauri() && (
          <div className="panel">
            <h4>Preview mode</h4>
            <div className="muted">This is the browser preview with sample data. The real app starts empty.</div>
            <div><button className="btn" onClick={async () => (await import("../lib/db.browser")).resetBrowserDb()}>Reset sample data</button></div>
          </div>
        )}
      </div></div>
    </div>
  );
}

function ReminderSetting({ value }: { value: string }) {
  const [v, setV] = useState(value);
  return (
    <div className="field" style={{ maxWidth: 260 }}><label>Phone reminder before each lesson</label>
      <div className="row" style={{ alignItems: "center" }}>
        <input type="number" min={0} max={240} value={v} style={{ width: 80, flex: "none" }}
          onChange={(e) => setV(e.target.value)}
          onBlur={() => mutate(() => setSetting("reminder_minutes", String(Math.max(0, Number(v) || 0))))} />
        <span className="muted">minutes</span>
      </div></div>
  );
}

function ReceiptTemplate({ value }: { value: string }) {
  const [v, setV] = useState(value);
  const save = async () => {
    await mutate(() => setSetting("receipt_template", v.trim() || DEFAULT_RECEIPT_TEMPLATE));
    toast("Saved");
  };
  return (
    <div className="panel">
      <h4>Receipt line</h4>
      <div className="muted small">
        The line you copy for the tax receipt. <code>{"{month}"}</code> and <code>{"{year}"}</code> are the payment's month and year,
        and <code>{"{name}"}</code> is the student's full name.
      </div>
      <input value={v} onChange={(e) => setV(e.target.value)} />
      <div className="small muted">Example: <b style={{ color: "var(--ink)" }}>{receiptLine(v, "Liam Michael Chen", today())}</b></div>
      <div className="row" style={{ flex: "none" }}>
        <span style={{ flex: "none" }}><button className="btn pri" onClick={save} disabled={v === value}>Save</button></span>
        <span style={{ flex: "none" }}><button className="btn ghost" onClick={() => setV(DEFAULT_RECEIPT_TEMPLATE)}>Reset to default</button></span>
      </div>
    </div>
  );
}
