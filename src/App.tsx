import { useEffect, useState } from "react";
import { getDb } from "./lib/db";
import { changed } from "./lib/useData";
import { extendAllSeries } from "./data/series";
import { startGoogle } from "./google/runner";
import { Icon, type IconName } from "./ui/Icon";
import { Switch, Toaster } from "./ui/kit";
import { setTheme, useTheme } from "./ui/theme";
import { DialogRoot, hashAction, navigate, useRoute, type Route } from "./ui/nav";
import { openLesson } from "./dialogs/LessonDialog";
import { openPayment } from "./dialogs/PaymentDialog";
import { openNewLesson } from "./dialogs/NewLessonDialog";
import { lessonsInRange } from "./data/lessons";
import { toLocal } from "./lib/time";
import { CalendarPage } from "./pages/CalendarPage";
import { StudentsPage } from "./pages/StudentsPage";
import { StudentPage } from "./pages/StudentPage";
import { IncomePage } from "./pages/IncomePage";
import { StatsPage } from "./pages/StatsPage";
import { SettingsPage } from "./pages/SettingsPage";

const NAV: [Route["page"], IconName, string][] = [
  ["calendar", "cal", "Calendar"],
  ["students", "users", "Students"],
  ["income", "dollar", "Income"],
  ["stats", "chart", "Stats"],
];

// Module-level so it runs once (React dev mode mounts components twice).
let startupPromise: Promise<void> | null = null;
const startup = {
  then: (ok: () => void, fail: (e: unknown) => void) => {
    startupPromise ??= (async () => {
      await getDb();
      await extendAllSeries(); // keep regular lessons filled ~6 months ahead
    })();
    return startupPromise.then(ok, fail);
  },
};

export default function App() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const route = useRoute();
  const theme = useTheme();

  useEffect(() => {
    startup.then(() => {
      setReady(true);
      changed();
      runHashAction();
      startGoogle();
    }, (e) => setError(String(e)));
  }, []);

  if (error) return <div className="content err">Could not open the database: {error}</div>;
  if (!ready) return null;

  const active = route.page === "student" ? "students" : route.page;
  return (
    <div className="shell">
      <nav className="rail">
        {NAV.map(([page, icon, label]) => (
          <button key={page} className={active === page ? "on" : ""} onClick={() => navigate({ page } as Route)}>
            <Icon name={icon} size={19} />{label}
          </button>
        ))}
        <ThemeSwitch dark={theme === "dark"} />
        <button className={`last ${active === "settings" ? "on" : ""}`} onClick={() => navigate({ page: "settings" })}>
          <Icon name="gear" size={19} />Settings
        </button>
      </nav>
      {route.page === "calendar" && <CalendarPage />}
      {route.page === "students" && <StudentsPage tab={route.tab} />}
      {route.page === "student" && <StudentPage key={route.id} id={route.id} />}
      {route.page === "income" && <IncomePage />}
      {route.page === "stats" && <StatsPage />}
      {route.page === "settings" && <SettingsPage />}
      <DialogRoot />
      <Toaster />
    </div>
  );
}

/** "#/…!lesson=N" opens lesson N; "!lessonNow=0" opens the next upcoming lesson; "!pay=ID"; "!new=0". */
async function runHashAction() {
  const a = hashAction();
  if (!a) return;
  const [kind, id] = a;
  if (kind === "lesson") openLesson(id);
  if (kind === "pay") openPayment(id);
  if (kind === "new") openNewLesson();
  if (kind === "lessonNow" || kind === "lessonPast") {
    const now = toLocal(new Date());
    const ls = await lessonsInRange(kind === "lessonNow" ? now : "2000-01-01", kind === "lessonNow" ? "2100-01-01" : now);
    const l = kind === "lessonNow" ? ls.find((x) => x.status === "scheduled") : [...ls].reverse().find((x) => x.status === "given" && x.note_done);
    if (l) openLesson(l.id);
  }
}

function ThemeSwitch({ dark }: { dark: boolean }) {
  return (
    <span className="theme-wrap">
      <Switch on={dark} tone="accent" label="Dark" title="Dark theme" onChange={(on) => setTheme(on ? "dark" : "light")} />
    </span>
  );
}
