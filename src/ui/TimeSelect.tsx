import { fmtClock } from "../lib/time";

// Native <input type="time"> follows the Windows locale (often 24h). The tutor wants 12-hour times,
// so we use a select with 5-minute steps (7 AM – 11 PM) shown as "3:30 PM".
const TIMES: string[] = [];
for (let m = 7 * 60; m <= 23 * 60; m += 5)
  TIMES.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);

export function TimeSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const options = TIMES.includes(value) || !value ? TIMES : [...TIMES, value].sort();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((t) => <option key={t} value={t}>{fmtClock(t)}</option>)}
    </select>
  );
}
