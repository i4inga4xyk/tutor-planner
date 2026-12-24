import { formatDistanceToNowStrict } from "date-fns";
import { useEffect, useState } from "react";
import { googleAvailable } from "../google/http";
import { syncNow, useSyncState } from "../google/runner";
import { Icon } from "../ui/Icon";
import { navigate } from "../ui/nav";

const ago = (iso: string) => {
  if (!iso) return "";
  const ms = Date.now() - Date.parse(iso);
  return ms < 60_000 ? "just now" : `${formatDistanceToNowStrict(new Date(iso))} ago`;
};

/** Google Calendar sync state in the calendar toolbar. */
export function SyncStatus() {
  const s = useSyncState();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const toSettings = () => navigate({ page: "settings" });
  if (!googleAvailable() || s.phase === "off")
    return (
      <button className="btn ghost sm" onClick={toSettings} title="Connect Google Calendar in Settings">
        <Icon name="sync" size={13} />Google Calendar not connected
      </button>
    );
  if (s.phase === "reconnect")
    return <button className="btn sm warn-btn" onClick={toSettings}><Icon name="sync" size={13} />Reconnect Google</button>;
  if (s.phase === "syncing")
    return (
      <span className="sync-pill">
        <Icon name="sync" size={13} className="spin" />
        Syncing{s.progress ? ` ${s.progress[0]}/${s.progress[1]}` : "…"}
      </span>
    );
  if (s.phase === "offline")
    return <button className="sync-pill" onClick={() => syncNow()} title={s.error}><Icon name="sync" size={13} />Offline — will sync later</button>;
  if (s.phase === "error")
    return <button className="sync-pill err" onClick={toSettings} title={s.error}><Icon name="sync" size={13} />Sync problem</button>;
  return (
    <button className="sync-pill" onClick={() => syncNow()} title="Sync now">
      <Icon name="sync" size={13} />Synced {ago(s.lastSync)}
    </button>
  );
}
