import { useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Archive,
  CalendarClock,
  ChevronRight,
  CirclePause,
  Clock3,
} from "lucide-react";
import { client as c, snapshot, subscribe, type Room } from "./client";
import { Scheduled, scheduledWhen } from "./Scheduled";
import { useLocalDay } from "./chatTime";
import "./scheduleOverview.css";

function pending() {
  return c.scheduleAPI
    ? c.rooms.filter((r) => !!r.scheduled?.count && r.kind !== "saved")
    : [];
}
function order(a: Room, b: Room) {
  const first = a.scheduled!,
    second = b.scheduled!;
  const alert = Number(!!second.paused) - Number(!!first.paused);
  if (alert) return alert;
  const byTime = (first.next || Infinity) - (second.next || Infinity);
  return (
    byTime || c.title(a).localeCompare(c.title(b), "ru", { numeric: true })
  );
}
function amounts(rooms: Room[]) {
  return rooms.reduce(
    (stats, r) => ({
      total: stats.total + (r.scheduled?.count ?? 0),
      paused: stats.paused + (r.scheduled?.paused ?? 0),
    }),
    { total: 0, paused: 0 },
  );
}
export function ScheduledButton({ open }: { open: () => void }) {
  const { total, paused } = amounts(pending());
  if (!total) return null;
  const note = total + " в очереди" + (paused ? " · на паузе " + paused : "");
  return (
    <button
      className={"icon scheduleOverviewButton" + (paused ? " paused" : "")}
      aria-label="Расписание отправок"
      title={"Расписание отправок · " + note}
      aria-description={note}
      onClick={open}
    >
      <CalendarClock size={21} />
      <span aria-hidden>{total}</span>
    </button>
  );
}
type Props = { avatar: (room: Room) => ReactNode; close: () => void };
export function ScheduleOverview({ avatar, close }: Props) {
  useSyncExternalStore(subscribe, snapshot);
  useLocalDay();
  const [room, set] = useState("");
  const rows = pending().sort(order);
  const { total, paused } = amounts(rows);
  const now = Date.now() + c.scheduleOffset;
  if (room)
    return (
      <Scheduled
        key={room}
        room={room}
        overview={() => set("")}
        close={close}
      />
    );
  return (
    <section
      className="schedulePanel planOverview"
      aria-label="Все запланированные отправки"
    >
      <header>
        <span>
          <CalendarClock size={23} />
        </span>
        <div>
          <h2>Расписание отправок</h2>
          <p>
            {total
              ? "В очереди " + total + (paused ? " · на паузе " + paused : "")
              : "Нет предстоящих отправок"}
          </p>
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="planEmpty">
          Запланируйте текст из чата через «+» или удерживайте кнопку отправки.
        </p>
      ) : (
        <>
          <p className="overviewHint">
            Выберите чат, чтобы изменить время или текст. Сообщения в чате
            останутся непрочитанными.
          </p>
          <ol>
            {rows.map((chat) => {
              const details = chat.scheduled!;
              const when = details.next
                ? scheduledWhen(details.next * 1000, now)
                : "";
              const alert = !!details.paused;
              return (
                <li key={chat.id}>
                  <button className="planRoom" onClick={() => set(chat.id)}>
                    {avatar(chat)}
                    <span className="planRoomSummary">
                      <strong>
                        {!!chat.archive && (
                          <Archive size={13} aria-label="Архив" />
                        )}
                        {c.title(chat)}
                      </strong>
                      {alert && (
                        <span className="waitingAttention">
                          <CirclePause size={14} />
                          На паузе · {details.paused}
                        </span>
                      )}
                      {!!when && (
                        <span>
                          <Clock3 size={13} />
                          {when}
                        </span>
                      )}
                    </span>
                    <span className="planRoomCount">{details.count}</span>
                    <ChevronRight size={16} />
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
