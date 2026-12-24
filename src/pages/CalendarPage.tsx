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
import { tint } from "../data/students";
import type { LessonView } from "../data/types";
import { datePart, endOf, fmtDay, fmtTime, fmtTimeRange, timePart, toLocal } from "../lib/time";
import { mutate, useData } from "../lib/useData";
import { isUnmarked, openLesson } from "../dialogs/LessonDialog";
import { openNewLesson } from "../dialogs/NewLessonDialog";
import { MoveDialog } from "../dialogs/MoveDialog";
import { Icon } from "../ui/Icon";
import { Dot, Seg } from "../ui/kit";
import { navigate, openDialog } from "../ui/nav";
import { SyncStatus } from "./SyncStatus";

type View = "timeGridWeek" | "dayGridMonth";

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

  const events = useMemo<EventInput[]>(() => (lessons ?? []).map((l) => ({
    id: String(l.id),
    start: l.start,
    end: endOf(l.start, l.duration_min),
    title: l.who,
    color: "transparent",
    editable: l.status !== "cancelled",
    extendedProps: { lesson: l },
  })), [lessons]);

  const given = lessons?.filter((l) => l.status === "given").length ?? 0;
  const active = lessons?.filter((l) => l.status !== "cancelled").length ?? 0;
  const unmarked = lessons?.filter(isUnmarked).length ?? 0;

  const onChange = async (info: { event: { id: string; start: Date | null; end: Date | null }; revert: () => void }) => {
    const { start, end } = info.event;
    if (!start || !end) return info.revert();
    const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
    await mutate(() => moveLesson(Number(info.event.id), toLocal(start), minutes));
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
        <SyncStatus />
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
            const l = arg.event.extendedProps.lesson as LessonView;
            return arg.view.type === "dayGridMonth" ? <MonthChip l={l} /> : <LessonBlock l={l} />;
          }}
          eventClick={(info) => openLesson(Number(info.event.id))}
          eventDrop={onChange}
          eventResize={onChange}
          select={(info) => {
            const start = toLocal(info.start);
            const isMonth = info.view.type === "dayGridMonth";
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
