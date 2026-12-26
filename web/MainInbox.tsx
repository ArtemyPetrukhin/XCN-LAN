import React, { useEffect, useState } from "react";
import { ArrowUp, AtSign, CheckCheck, ChevronRight } from "lucide-react";
import { client as c, type Room } from "./client";

export async function readTimeline(
  room: Room,
  report: (message: string) => void,
) {
  if (!room.lastUnread || c.room !== room.id) return;
  if (!c.connected) return report("Нет связи. Попробуйте после подключения");
  try {
    await c.api("ack", { room: room.id, seq: room.lastUnread, read: true });
    await c.sync();
  } catch {
    if (c.room === room.id)
      report("Не удалось отметить прочитанным. Повторите попытку");
  }
}

export function MainInbox({
  room,
  open,
  report,
}: {
  room: Room;
  open: (seq: number) => void;
  report: (message: string) => void;
}) {
  const [visible, show] = useState(false);
  const [busy, lock] = useState(false);
  // A single incoming message already on screen is confirmed in place.
  // Avoid moving the transcript while that receipt is on its way.
  useEffect(() => {
    const timer = setTimeout(() => show(true), 330);
    return () => clearTimeout(timer);
  }, []);
  const first = room.firstUnread,
    mention = room.firstMention;
  if (!visible || !first || !room.lastUnread) return null;
  return (
    <div className="threadInbox mainInbox">
      <button
        type="button"
        className="inboxFirst"
        title="К первому непрочитанному сообщению"
        aria-label="К первому непрочитанному сообщению"
        aria-description={"Новых сообщений · " + room.unreadMain}
        onClick={() => open(first)}
      >
        <ArrowUp size={16} />
        <strong>Пропущено</strong>
        <span className="inboxCount">{room.unreadMain}</span>
        <ChevronRight className="inboxArrow" size={15} />
      </button>
      {!!mention && (
        <button
          type="button"
          aria-label="Упоминания в чате"
          aria-description={"Упоминаний · " + room.mentionsMain}
          title="К первому упоминанию в чате"
          className="inboxTag"
          onClick={() => open(mention)}
        >
          <AtSign size={15} />
          {room.mentionsMain}
          <ChevronRight size={13} />
        </button>
      )}
      <button
        type="button"
        aria-label="Отметить ленту прочитанной"
        title="Отметить сообщения в чате прочитанными. Комментарии останутся непрочитанными"
        disabled={busy}
        className="inboxDone"
        onClick={async () => {
          lock(true);
          try {
            await readTimeline(room, report);
          } finally {
            lock(false);
          }
        }}
      >
        <CheckCheck size={18} />
      </button>
    </div>
  );
}
