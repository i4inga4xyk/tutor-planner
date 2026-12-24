import { useEffect, useState } from "react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { getSetting, setSetting } from "../data/settings";
import { cancelSignIn, grantedFeatures, signOut } from "../google/auth";
import { busyCalendarIds, invalidateBusy, listCalendars, type CalendarInfo } from "../google/busy";
import {
  backupNow, listDriveBackups, localBackupDir, restoreFromDrive, restoreFromFile, type DriveBackup,
} from "../google/backup";
import { googleAvailable, googleConfigured } from "../google/http";
import { connectGoogle, markOff, syncNow, useGoogleOn, useSyncState } from "../google/runner";
import { getUnmatched } from "../google/sync";
import { isTauri } from "../lib/db";
import { fmtDay, fmtTime } from "../lib/time";
import { changed, mutate, useData } from "../lib/useData";
import { Icon } from "../ui/Icon";
import { Modal, DialogHead, toast } from "../ui/kit";
import { openDialog } from "../ui/nav";

const ago = (iso: string) => (iso ? `${formatDistanceToNowStrict(new Date(iso))} ago` : "never");
const FEATURE_TEXT = {
  calendar: "lessons in Google Calendar",
  calendarList: "choosing calendars for busy times",
  freebusy: "busy-time warnings",
  meet: "creating Meet links",
  drive: "backups to Google Drive",
};

export function GooglePanel({ reminder }: { reminder: React.ReactNode }) {
  const sync = useSyncState();
  const info = useData(async () => ({
    status: await getSetting("google_status"),
    email: await getSetting("google_email"),
    features: await grantedFeatures(),
    unmatched: await getUnmatched(),
  }), []);
  const [waiting, setWaiting] = useState(false);

  const connect = async () => {
    setWaiting(true);
    try {
      await connectGoogle();
      toast("Google connected");
    } catch (e) {
      if ((e as Error).message !== "cancelled") toast((e as Error).message);
    } finally {
      setWaiting(false);
      changed();
    }
  };
  const disconnect = async () => {
    await signOut();
    markOff();
    changed();
  };

  let body: React.ReactNode;
  if (!isTauri()) body = <div className="note">Google features work in the installed app (this is the browser preview).</div>;
  else if (!googleConfigured()) body = <div className="note warn">This build has no Google client ID. See README → Google Cloud setup.</div>;
  else if (!info) body = null;
  else if (waiting)
    body = (
      <div className="row" style={{ alignItems: "center" }}>
        <span className="muted">Finish signing in in your browser, then come back here…</span>
        <span style={{ flex: "none" }}><button className="btn" onClick={() => cancelSignIn()}>Cancel</button></span>
      </div>
    );
  else if (info.status === "")
    body = (
      <>
        <div className="muted small">
          You'll be asked to allow access to: a separate “Lessons” calendar the app creates, the list of your calendars and
          their busy times (for overlap warnings — no event details), Meet links the app creates, and a “Tutor Planner backups”
          folder in Google Drive. Google may say the app is unverified — click <b>Advanced → Go to Tutor Planner</b>.
        </div>
        <div><button className="btn pri" onClick={connect}><Icon name="sync" size={14} />Connect Google account</button></div>
      </>
    );
  else {
    const missing = Object.entries(info.features).filter(([, ok]) => !ok).map(([k]) => FEATURE_TEXT[k as keyof typeof FEATURE_TEXT]);
    body = (
      <>
        {info.status === "reconnect" && (
          <div className="note warn">Google stopped accepting the app's access (it may have been removed in your Google account).
            <div style={{ marginTop: 6 }}><button className="btn pri sm" onClick={connect}>Reconnect</button></div></div>
        )}
        {info.status === "ok" && missing.length > 0 && (
          <div className="note warn">Some permissions weren't allowed, so these won't work: {missing.join(", ")}.
            <div style={{ marginTop: 6 }}><button className="btn sm" onClick={connect}>Connect again and tick all boxes</button></div></div>
        )}
        <div className="kv">
          <span>Account</span><span>{info.email || "Connected"}</span>
          <span>Last sync</span><span>{sync.phase === "syncing" ? "syncing now…" : ago(sync.lastSync)}
            {sync.phase === "offline" && " · offline, will retry"}{sync.phase === "error" && ` · ${sync.error}`}</span>
        </div>
        <div className="row" style={{ flex: "none", gap: 8 }}>
          <span style={{ flex: "none" }}><button className="btn" onClick={() => syncNow()} disabled={sync.phase === "syncing"}>Sync now</button></span>
          <span style={{ flex: "none" }}><button className="btn ghost" onClick={disconnect}>Disconnect</button></span>
        </div>
        {info.unmatched.length > 0 && <Unmatched list={info.unmatched} />}
      </>
    );
  }

  return (
    <div className="panel">
      <h4><Icon name="sync" size={15} />Google Calendar</h4>
      <div className="muted">
        Lessons are copied to a separate “Lessons” calendar in your Google account, so they appear on your phone with reminders.
        Moving or deleting a lesson there changes it here too; an event like “Emma 4pm” added on the phone becomes a lesson.
      </div>
      {body}
      {reminder}
    </div>
  );
}

function Unmatched({ list }: { list: Awaited<ReturnType<typeof getUnmatched>> }) {
  return (
    <div className="note warn">
      <b>Events in “Lessons” the app couldn't turn into lessons</b>
      {list.map((u) => (
        <div key={u.id} className="small" style={{ marginTop: 4 }}>
          “{u.title || "(no title)"}”{u.when && ` · ${u.when.length > 10 ? `${fmtDay(u.when)}, ${fmtTime(u.when)}` : fmtDay(u.when)}`} — {u.why}
        </div>
      ))}
      <div className="small muted" style={{ marginTop: 4 }}>Rename the event on the phone to a student's name (like “Emma 4pm”) and it will be picked up.</div>
    </div>
  );
}

/** Which of the tutor's own calendars count as "busy". */
export function BusyCalendarsPanel() {
  const on = useGoogleOn() && googleAvailable();
  const [cals, setCals] = useState<CalendarInfo[] | null>(null);
  const [error, setError] = useState("");
  const selected = useData(() => busyCalendarIds(), []);
  const load = async () => {
    try {
      setError("");
      setCals(await listCalendars());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (on) void load();
  }, [on]);
  if (!on) return null;

  const toggle = (id: string) =>
    mutate(async () => {
      const next = selected?.includes(id) ? selected.filter((x) => x !== id) : [...(selected ?? []), id];
      await setSetting("gcal_busy_calendars", JSON.stringify(next));
      invalidateBusy();
    });

  return (
    <div className="panel">
      <h4><Icon name="cal" size={15} />Check for overlaps</h4>
      <div className="muted small">
        Tick your own calendars (personal, family…). When a lesson is added or moved onto a busy time there, the app warns you.
        Only busy/free is read — never event names or details. “Busy times” on the calendar screen shows them as gray blocks.
      </div>
      {error && <div className="note warn">Couldn't load your calendars: {error} <button className="linkish" onClick={load}>Retry</button></div>}
      {!cals && !error && <div className="muted small">Loading calendars…</div>}
      {cals && (
        <div className="cal-list">
          {cals.map((c) => (
            <label key={c.id}>
              <input type="checkbox" checked={!!selected?.includes(c.id)} onChange={() => toggle(c.id)} />
              <span className="cal-sw" style={{ background: c.color }} />
              {c.name}{c.primary && <span className="muted small">(main)</span>}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function BackupsPanel() {
  const googleOn = useGoogleOn();
  const info = useData(async () => ({
    last: await getSetting("last_backup"),
    lastDrive: await getSetting("last_backup_drive"),
    drive: (await getSetting("google_status")) === "ok" && (await grantedFeatures()).drive,
  }), [googleOn]);
  const [working, setWorking] = useState(false);
  const [list, setList] = useState<DriveBackup[] | null>(null);

  if (!isTauri())
    return (
      <div className="panel"><h4>Backups</h4><div className="muted">Backups work in the installed app.</div></div>
    );
  if (!info) return <div className="panel" />;

  const now = async () => {
    setWorking(true);
    try {
      const r = await backupNow();
      toast(r.uploaded ? "Backed up to Google Drive" : r.uploadError ? `Saved on this computer; Drive upload failed: ${r.uploadError}` : "Saved on this computer");
      if (list) setList(await listDriveBackups());
    } catch (e) {
      toast(`Backup failed: ${(e as Error).message}`);
    } finally {
      setWorking(false);
      changed();
    }
  };
  const showList = async () => {
    try {
      setList(await listDriveBackups());
    } catch (e) {
      toast(`Couldn't load backups: ${(e as Error).message}`);
    }
  };
  const fromFile = async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ defaultPath: await localBackupDir(), filters: [{ name: "Tutor Planner backup", extensions: ["db"] }] });
    if (typeof path === "string") confirmRestore(path, () => restoreFromFile(path));
  };

  return (
    <div className="panel">
      <h4><Icon name="download" size={15} />Backups</h4>
      <div className="muted small">
        Once a day the app saves a copy of all its data{info.drive ? " to Google Drive → “Tutor Planner backups” (last 30 kept)" : ""} and
        on this computer (last 10 kept).{!info.drive && " Connect Google to also keep copies in Google Drive."}
      </div>
      <div className="kv">
        <span>Last backup</span><span>{ago(info.last)}</span>
        {info.drive && <><span>Last in Drive</span><span>{ago(info.lastDrive)}</span></>}
      </div>
      <div className="row" style={{ flex: "none", gap: 8, flexWrap: "wrap" }}>
        <span style={{ flex: "none" }}><button className="btn" onClick={now} disabled={working}>{working ? "Backing up…" : "Back up now"}</button></span>
        {info.drive && !list && <span style={{ flex: "none" }}><button className="btn ghost" onClick={showList}>Restore from Google Drive…</button></span>}
        <span style={{ flex: "none" }}><button className="btn ghost" onClick={fromFile}>Restore from a file…</button></span>
      </div>
      {list && (
        <div className="bk-list">
          {list.length === 0 && <div className="muted">No backups in Drive yet.</div>}
          {list.map((b) => (
            <div key={b.id}>
              <span className="grow">{format(new Date(b.createdTime), "EEE, MMM d yyyy · h:mm a")}</span>
              <span className="muted small">{b.size ? `${Math.max(1, Math.round(Number(b.size) / 1024))} KB` : ""}</span>
              <button className="btn sm" onClick={() => confirmRestore(format(new Date(b.createdTime), "MMM d yyyy, h:mm a"), () => restoreFromDrive(b.id))}>Restore</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function confirmRestore(what: string, run: () => Promise<void>) {
  openDialog((close) => <RestoreDialog what={what} run={run} close={close} />);
}

function RestoreDialog({ what, run, close }: { what: string; run: () => Promise<void>; close: () => void }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setWorking(true);
    try {
      await run(); // restarts the app on success
    } catch (e) {
      setError((e as Error).message);
      setWorking(false);
    }
  };
  return (
    <Modal onClose={close}>
      <DialogHead onClose={close} title="Restore a backup?" />
      <div>All data in the app will be replaced with the backup from <b>{what}</b>. Changes made after it will be lost.</div>
      <div className="muted small">The current data is saved as a backup on this computer first. The app restarts after restoring,
        then syncs with Google Calendar again.</div>
      {error && <div className="note warn">{error}</div>}
      <div className="dlg-foot">
        <button className="btn" onClick={close} disabled={working}>Cancel</button>
        <button className="btn danger" onClick={go} disabled={working}>{working ? "Restoring…" : "Restore and restart"}</button>
      </div>
    </Modal>
  );
}
