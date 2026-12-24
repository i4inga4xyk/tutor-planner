// Lessons created on the phone in the "Lessons" calendar are titled like "Emma 10am".
// We find the student (or group) by display name; the time comes from the event itself,
// the time in the title is only used for all-day events.

export interface NameCandidate {
  kind: "student" | "group";
  id: number;
  name: string;
}

export interface ParsedTitle {
  match: NameCandidate | null;
  /** 'HH:mm' if the title contains a time */
  time: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[.,·—–-]+/g, " ").replace(/\s+/g, " ").trim();

const TIME_RE = /(?:^|\s)(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a|p)?\s*$/i;

export function parseTime(text: string): { time: string | null; rest: string } {
  const m = text.match(TIME_RE);
  if (!m) return { time: null, rest: text };
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const suffix = m[3]?.toLowerCase();
  if (h > 23 || min > 59) return { time: null, rest: text };
  if (suffix?.startsWith("p") && h < 12) h += 12;
  else if (suffix?.startsWith("a") && h === 12) h = 0;
  // No suffix and no minutes-colon 24h form: lessons run 9am–9pm, so 1–8 means PM.
  else if (!suffix && h >= 1 && h <= 8) h += 12;
  const time = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  return { time, rest: text.slice(0, m.index).trim() };
}

export function parsePhoneTitle(title: string, candidates: NameCandidate[]): ParsedTitle {
  const { time, rest } = parseTime(title.trim());
  const name = norm(rest);
  if (!name) return { match: null, time };

  // 1) exact display name, 2) title starts with a display name (longest wins),
  // 3) unique first-name match ("Emma" → "Emma Wilson").
  const exact = candidates.filter((c) => norm(c.name) === name);
  if (exact.length === 1) return { match: exact[0], time };

  const prefix = candidates
    .filter((c) => name.startsWith(norm(c.name) + " "))
    .sort((a, b) => b.name.length - a.name.length);
  if (prefix.length) return { match: prefix[0], time };

  const first = candidates.filter((c) => norm(c.name).split(" ")[0] === name);
  if (first.length === 1) return { match: first[0], time };

  return { match: null, time };
}
