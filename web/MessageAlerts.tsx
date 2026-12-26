import { useId, useState } from "react";
import {
  AtSign,
  Bell,
  BellOff,
  Check,
  ChevronDown,
  CornerUpLeft,
  MessageCircle,
  MessagesSquare,
  X,
} from "lucide-react";
import { client as c, say, type Room } from "./client";
import { alertMode, type AlertMode, type ChatAlert } from "./chatAlerts";
import { viewerVisible } from "./viewer";
import "./messageAlerts.css";

const choices = [
  {
    mode: "all",
    label: "Все сообщения",
    description: "Сообщения и комментарии в этом чате",
    icon: Bell,
  },
  {
    mode: "important",
    label: "Важные",
    description: "Упоминания, ответы вам и комментарии к вашим сообщениям",
    icon: AtSign,
  },
  {
    mode: "off",
    label: "Выключены",
    description: "Только счётчик непрочитанных",
    icon: BellOff,
  },
] as const;

export function RoomAlerts({ room }: { room: Room }) {
  const [open, toggle] = useState(false);
  const [busy, lock] = useState(false);
  const id = useId();
  const mode = alertMode(room);
  const current = choices.find((choice) => choice.mode === mode)!;
  if (room.kind === "saved") return null;
  if (!c.alertAPI)
    return (
      <button
        className="row"
        onClick={() => c.action("mute", { room: room.id, value: !room.mute })}
      >
        <current.icon size={21} />
        <span>{room.mute ? "Включить звук" : "Без звука"}</span>
      </button>
    );
  async function select(value: AlertMode) {
    if (busy) return;
    if (mode === value) {
      toggle(false);
      return;
    }
    lock(true);
    try {
      if (await c.action("alerts", { room: room.id, mode: value })) {
        toggle(false);
      }
    } finally {
      lock(false);
    }
  }
  return (
    <div className="roomAlerts">
      <button
        className="row"
        aria-label="Уведомления"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => toggle(!open)}
      >
        <current.icon size={21} />
        <span>Уведомления</span>
        <small>{current.label}</small>
        <ChevronDown size={17} />
      </button>
      {open && (
        <div aria-label="Режим уведомлений" id={id} role="group">
          {choices.map(({ mode: value, label, description, icon: Icon }) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              disabled={busy}
              aria-pressed={mode === value}
              onClick={() => void select(value)}
            >
              <Icon size={17} />
              <span>
                {label}
                <small>{description}</small>
              </span>
              {mode === value && <Check size={16} strokeWidth={2.5} />}
            </button>
          ))}
          {c.settings.notify === false && (
            <p>
              Уведомления выключены для всех чатов. Включить их можно в
              настройках профиля.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const labels = {
  mention: ["Вас упомянули", "Вас упомянули в ветке"],
  reply: ["Вам ответили", "Вам ответили в ветке"],
  comment: ["Новый комментарий", "Новый комментарий"],
  message: ["Новое сообщение", "Сообщение в ветке"],
};
const icons = {
  mention: AtSign,
  reply: CornerUpLeft,
  comment: MessagesSquare,
  message: MessageCircle,
};

export function MessageAlert({
  notice,
  open,
}: {
  notice: ChatAlert;
  open: (note: ChatAlert) => void;
}) {
  const room = c.chat(notice.room);
  if (!room || c.settings.notify === false || viewerVisible()) return null;
  const Icon = icons[notice.kind];
  const title = c.title(room);
  const label = labels[notice.kind][notice.thread ? 1 : 0];
  const dismiss = () => c.alerts.dismiss(notice);
  const visit = () => {
    if (c.alerts.top !== notice || !c.chat(notice.room) || viewerVisible())
      return;
    if (c.recording) return say("Сначала завершите запись");
    dismiss();
    open(notice);
  };
  return (
    <div
      className="messageAlert"
      role="status"
      aria-atomic="true"
      data-kind={notice.kind}
    >
      <button type="button" onClick={visit} aria-label={label + " · " + title}>
        <span className="alertIcon">
          <Icon size={19} />
        </span>
        <span>
          <strong>{title}</strong>
          <span>{label}</span>
        </span>
      </button>
      <button type="button" aria-label="Закрыть уведомление" onClick={dismiss}>
        <X size={16} />
      </button>
    </div>
  );
}
