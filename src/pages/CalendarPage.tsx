import { useMemo, useState } from "react";
import FullCalendar, { useCalendarController, type EventDisplayInfo, type EventInput } from "@fullcalendar/react";
import classicTheme from "@fullcalendar/react/themes/classic";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import { lessonsInRange, moveLesson, toRescheduleList } from "../data/lessons";
import { getSetting, setSetting } from "../data/settings";
import { busyBetween, busyCalendarIds, busyOverlaps } from "../google/busy";
import { getUnmatched } from "../google/sync";
import { useGoogleOn } from "../google/runner";
import { tint } from "../data/students";
import type { LessonView } from "../data/types";
import { datePart, endOf, fmtDay, fmtTime, fmtTimeRange, timePart, toLocal } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { isUnmarked, openLesson } from "../dialogs/LessonDialog";
import { openNewLesson } from "../dialogs/NewLessonDialog";
import { MoveDialog } from "../dialogs/MoveDialog";
import { Icon } from "../ui/Icon";
import { Dot, Seg, Switch, toast } from "../ui/kit";
import { navigate, openDialog } from "../ui/nav";
import { SyncStatus } from "./SyncStatus";

type View = "timeGridWeek" | "dayGridMonth";

const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

const statusClass = (l: LessonView) => (isUnmarked(l) ? "review" : l.status);
const statusMark = (l: LessonView) =>
  isUnmarked(l) ? "?" : l.status === "given" ? "✓" : l.status === "no_show" ? "–" : "";

function LessonBlock({ l }: { l: LessonView }) {
  const mark = statusMark(l);
  return (
    <div className={`lesson ${statusClass(l)}`} style={{ ["--c" as string]: l.color, ["--b" as string]: tint(l.color) }}
      title={`${l.who} · ${fmtTimeRange(l.start, l.duration_min)}`}>
      <div className="n">{l.who}</div>
      <div className="tm">{fmtTimeRange(l.start, l.duration_min)}{l.moved_from && l.status !== "cancelled" ? " · ↪ moved" : ""}</div>
      {mark && <span className="st">{mark}</span>}
    </div>
  );
}

function MonthChip({ l }: { l: LessonView }) {
  const mark = statusMark(l);
  return (
    <div className={`mchip ${statusClass(l)}`} title={`${l.who} · ${fmtTimeRange(l.start, l.duration_min)}`}>
      <Dot color={l.color} size={7} />
      <span className="tm">{fmtTime(l.start).replace(":00", "").replace(" ", "").toLowerCase()}</span>
      <span className="who">{l.who.split(" ")[0]}{l.who.includes(" ") && !l.group_id ? ` ${l.who.split(" ")[1][0]}.` : ""}</span>
      {l.moved_from && l.status !== "cancelled" && <span className="muted">↪</span>}
      {mark && <span className="st">{mark}</span>}
    </div>
  );
}

export function CalendarPage() {
  const controller = useCalendarController();
  const [view, setView] = useState<View>("timeGridWeek");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [showList, setShowList] = useState(false);

  const lessons = useData(async () => (range ? lessonsInRange(range.from, range.to) : []), [range?.from, range?.to]);
  const pending = useData(() => toRescheduleList(), []);
  const googleOn = useGoogleOn();
  const showBusy = useData(async () => (await getSetting("show_busy")) === "1", []);
  const busy = useData(
    async () => (googleOn && showBusy && range ? busyBetween(range.from, range.to).catch(() => []) : []),
    [googleOn, showBusy, range?.from, range?.to],
  );

  const toggleBusy = async () => {
    if (!showBusy && !(await busyCalendarIds()).length && !(await getUnmatched()).length) {
      toast("Choose your calendars in Settings → Google first");
      return;
    }
    await mutate(() => setSetting("show_busy", showBusy ? "0" : "1"));
  };

  const events = useMemo<EventInput[]>(() => (lessons ?? []).map((l): EventInput => ({
    id: String(l.id),
    start: l.start,
    end: endOf(l.start, l.duration_min),
    title: l.who,
    color: "transparent",
    editable: l.status !== "cancelled",
    extendedProps: { lesson: l },
  })).concat((busy ?? []).map((b, i): EventInput => ({
    id: `busy${i}`,
    start: b.start,
    end: b.end,
    display: "background",
    className: "busy-bg",
    extendedProps: { busy: true, title: b.title },
  }))), [lessons, busy]);

  const given = lessons?.filter((l) => l.status === "given").length ?? 0;
  const active = lessons?.filter((l) => l.status !== "cancelled").length ?? 0;
  const unmarked = lessons?.filter(isUnmarked).length ?? 0;

  type Changed = { start: Date | null; end: Date | null; id: string };
  const onChange = async (info: { event: Changed; oldEvent: Changed; revert: () => void }) => {
    const { start, end } = info.event;
    if (!start || !end) return info.revert();
    const id = Number(info.event.id);
    const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
    const before = (await lessonsInRange(toLocal(info.oldEvent.start!), toLocal(info.oldEvent.end!))).find((l) => l.id === id);
    await mutate(() => moveLesson(id, toLocal(start), minutes));
    const clash = await busyOverlaps(toLocal(start), minutes);
    if (clash.length && before)
      toast(`Overlaps a busy time in your calendar (${clash.map((b) => fmtTimeRange(b.start, minutesBetween(b.start, b.end))).join(", ")})`, {
        label: "Undo",
        run: () => void mutate(() => moveLesson(id, before.start, before.duration_min, before.move_reason)),
      });
  };

  return (
    <div className="page">
      <div className="toolbar">
        <button className="btn icon" onClick={() => controller.prev()} aria-label="Previous"><Icon name="left" size={15} /></button>
        <button className="btn icon" onClick={() => controller.next()} aria-label="Next"><Icon name="right" size={15} /></button>
        <button className="btn" onClick={() => controller.today()}>Today</button>
        <h1 style={{ marginLeft: 6, minWidth: 190 }}>{controller.view?.title}</h1>
        <Seg value={view} options={[["timeGridWeek", "Week"], ["dayGridMonth", "Month"]]}
          onChange={(v) => { setView(v); controller.changeView(v); }} />
        <span className="grow" />
        {pending && pending.length > 0 && (
          <span style={{ position: "relative" }}>
            <button className="btn" onClick={() => setShowList(!showList)}>
              <Icon name="list" size={14} />To reschedule <span className="badge due">{pending.length}</span>
            </button>
            {showList && (
              <div className="pop" onMouseLeave={() => setShowList(false)}>
                <div className="lbl" style={{ padding: "4px 8px" }}>Cancelled, waiting for a new time</div>
                {pending.map((l) => (
                  <div key={l.id} className="item" onClick={() => { setShowList(false); openDialog((c) => <MoveDialog lesson={l} close={c} />); }}>
                    <Dot color={l.color} /><b>{l.who}</b><span className="muted">was {fmtDay(l.start)}, {fmtTime(l.start)}</span>
                  </div>
                ))}
              </div>
            )}
          </span>
        )}
        {googleOn && (
          <span className={`busy-toggle ${showBusy ? "on" : ""}`}>
            <Switch on={!!showBusy} onChange={toggleBusy} label="Busy times"
              title="Show busy times from your other Google calendars (no details, just busy)" />
          </span>
        )}
        <span className="sync-slot"><SyncStatus /></span>
        <button className="btn pri" onClick={() => openNewLesson()}><Icon name="plus" size={14} />New lesson</button>
      </div>

      <div className="cal-wrap">
        <FullCalendar
          controller={controller}
          plugins={[classicTheme, dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="timeGridWeek"
          views={{ timeGridWeek: { titleFormat: { month: "short", day: "numeric", year: "numeric" } } }}
          headerToolbar={false}
          height="100%"
          firstDay={1}
          allDaySlot={false}
          slotMinTime="09:00"
          slotMaxTime="21:00"
          scrollTime="09:00"
          expandRows
          nowIndicator
          editable
          selectable
          selectMirror
          snapDuration="00:15"
          dayMaxEvents
          fixedWeekCount={false}
          eventTimeFormat={{ hour: "numeric", minute: "2-digit", meridiem: "short" }}
          slotHeaderFormat={{ hour: "numeric", meridiem: "short" }}
          dayHeaderFormat={view === "timeGridWeek" ? { weekday: "short", day: "numeric" } : { weekday: "short" }}
          events={events}
          eventContent={(arg: EventDisplayInfo) => {
            if (arg.event.extendedProps.busy) return arg.view.type === "dayGridMonth" ? null : <span className="busy-label">Busy</span>;
            const l = arg.event.extendedProps.lesson as LessonView | undefined;
            // The temporary block drawn while selecting a time slot isn't a lesson.
            if (!l) return arg.view.type === "dayGridMonth" ? null : <div className="lesson new-slot"><div className="n">New lesson</div></div>;
            return arg.view.type === "dayGridMonth" ? <MonthChip l={l} /> : <LessonBlock l={l} />;
          }}
          backgroundEventContent={(arg: EventDisplayInfo) =>
            arg.event.extendedProps.busy && arg.view.type !== "dayGridMonth" ? <span className="busy-label">{arg.event.extendedProps.title || "Busy"}</span> : null}
          eventClick={(info) => { if (!info.event.extendedProps.busy) openLesson(Number(info.event.id)); }}
          eventDrop={onChange}
          eventResize={onChange}
          select={(info) => {
            info.view.calendar.unselect();
            const isMonth = info.view.type === "dayGridMonth";
            const s = new Date(info.start);
            // A single click (not a drag) starts at the half hour that was clicked, like Google Calendar.
            if (!isMonth && info.end.getTime() - info.start.getTime() <= 15 * 60_000) s.setMinutes(s.getMinutes() < 30 ? 0 : 30);
            const start = toLocal(s);
            openNewLesson({ date: datePart(start), time: isMonth ? undefined : timePart(start) });
          }}
          navLinks
          navLinkDayClick={(date) => { controller.gotoDate(date); setView("timeGridWeek"); controller.changeView("timeGridWeek"); }}
          datesSet={(info) => setRange({ from: toLocal(info.start), to: toLocal(info.end) })}
        />
      </div>

      <div className="toolbar" style={{ height: 34, borderTop: "1px solid var(--line)", borderBottom: 0, fontSize: 12, color: "var(--ink-2)", gap: 16 }}>
        <span>{view === "timeGridWeek" ? "This week" : "This month"}: <b>{active} lessons</b></span>
        <span><b>{given}</b> given</span>
        {unmarked > 0 && <span><b>{unmarked}</b> not marked</span>}
        <span className="grow" />
        <button className="linkish small" onClick={() => navigate({ page: "students" })}>Who owes →</button>
      </div>
    </div>
  );
}
