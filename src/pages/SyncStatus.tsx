import { getSetting } from "../data/settings";
import { useData } from "../lib/useData";
import { Icon } from "../ui/Icon";
import { navigate } from "../ui/nav";

/** Google Calendar connection state in the calendar toolbar. */
export function SyncStatus() {
  const calId = useData(() => getSetting("gcal_calendar_id"), []);
  if (calId === undefined) return null;
  if (!calId)
    return (
      <button className="btn ghost sm" onClick={() => navigate({ page: "settings" })} title="Connect Google Calendar in Settings">
        <Icon name="sync" size={13} />Google Calendar not connected
      </button>
    );
  return <span className="small muted" style={{ display: "flex", gap: 5, alignItems: "center" }}><Icon name="sync" size={13} />Synced with Google</span>;
}
