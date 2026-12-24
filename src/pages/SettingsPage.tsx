import { useState } from "react";
import { DEFAULT_RECEIPT_TEMPLATE, receiptLine } from "../domain/receipt";
import { getSetting, setSetting } from "../data/settings";
import { getDb, isTauri } from "../lib/db";
import { toLocal, today } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { toast } from "../ui/kit";
import { BackupsPanel, BusyCalendarsPanel, GooglePanel } from "./GoogleSettings";

export function SettingsPage() {
  const s = useData(async () => ({
    template: await getSetting("receipt_template"),
    reminder: await getSetting("reminder_minutes"),
  }), []);
  if (!s) return <div className="page" />;
  return (
    <div className="page">
      <div className="toolbar"><h1>Settings</h1></div>
      <div className="scroll"><div className="content" style={{ maxWidth: 720 }}>
        <GooglePanel reminder={<ReminderSetting value={s.reminder} />} />
        <BusyCalendarsPanel />
        <ReceiptTemplate value={s.template} />
        <BackupsPanel />
        <AppVersion />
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
          onBlur={() => {
            const next = String(Math.max(0, Number(v) || 0));
            if (next === value) return;
            // Upcoming lessons get the new reminder on the next sync.
            void mutate(async () => {
              await setSetting("reminder_minutes", next);
              await (await getDb()).execute("UPDATE lessons SET dirty=1 WHERE status <> 'cancelled' AND start >= ?", [toLocal(new Date())]);
            });
          }} />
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

function AppVersion() {
  const v = useData(async () => (isTauri() ? (await import("@tauri-apps/api/app")).getVersion() : "preview"), []);
  return <div className="small muted">Tutor Planner {v ?? ""}</div>;
}
