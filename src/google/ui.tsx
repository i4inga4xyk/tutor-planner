import { useState } from "react";
import { fmtTimeRange } from "../lib/time";
import { useData } from "../lib/useData";
import { toast } from "../ui/kit";
import { grantedFeatures } from "./auth";
import { busyOverlaps } from "./busy";
import { createMeetLink } from "./meet";
import { useGoogleOn } from "./runner";

const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

/** Warns when a lesson slot overlaps a busy time in the tutor's other Google calendars. */
export function BusyWarning({ start, duration }: { start: string; duration: number }) {
  const on = useGoogleOn();
  const busy = useData(async () => (on && start.length === 16 ? busyOverlaps(start, duration) : []), [on, start, duration]);
  if (!busy?.length) return null;
  return (
    <div className="note warn">
      Busy in your Google calendar: {busy.map((b) => `${b.title ? `${b.title} ` : ""}${fmtTimeRange(b.start, minutesBetween(b.start, b.end))}`).join(", ")}.
    </div>
  );
}

/** "Create link" next to a Meet link field (new students). */
export function CreateMeetButton({ onCreated }: { onCreated: (url: string) => void }) {
  const on = useGoogleOn();
  const allowed = useData(async () => (await grantedFeatures()).meet, []);
  const [busy, setBusy] = useState(false);
  if (!on || !allowed) return null;
  const create = async () => {
    setBusy(true);
    try {
      onCreated(await createMeetLink());
      toast("Meet link created");
    } catch (e) {
      toast(`Couldn't create a Meet link: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn" style={{ flex: "none" }} onClick={create} disabled={busy}>
      {busy ? "Creating…" : "Create link"}
    </button>
  );
}
