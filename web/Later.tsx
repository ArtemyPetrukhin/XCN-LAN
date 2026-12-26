import React, { useState } from "react";
import { Flag, X, MessageCircle } from "lucide-react";
import { client as c, say, type Folder, type Room } from "./client";
import "./later.css";

// The colon is outside the server's folder id alphabet. Never persist a
// computed tab or put it in the editable folder order.
export const laterTab = ":later";
export function chatTabs() {
  const tabs = c.folders;
  if (!c.laterAPI || !c.rooms.some((r) => r.later && !r.archive)) return tabs;
  const later: Folder = {
    id: laterTab,
    title: "Позже",
    sort: 0,
    hide: false,
    ids: [],
    color: "",
  };
  return [tabs[0], later, ...tabs.slice(1)];
}
export const needsAttention = (r: Room) => !!(r.unread || r.later);
export function laterTitle(room: Room, seq: number) {
  return room.later?.seq === seq
    ? "Снять отметку"
    : room.later
      ? "Перенести отметку"
      : "Вернуться позже";
}
export function laterPreview(r: Room) {
  const mark = r.later;
  if (!mark) return "";
  const name = mark.uid === c.me ? "Вы" : c.user(mark.uid).name;
  return [
    name,
    mark.preview.replace(/\s+/gu, " ").trim() ||
      (mark.thread ? "Комментарий" : "Сообщение"),
  ]
    .filter(Boolean)
    .join(" · ");
}
export async function changeLater(room: Room, seq: number) {
  if (!c.connected) {
    say("Нет связи. Попробуйте после подключения");
    return;
  }
  const actor = c.me,
    node = c.node,
    device = c.device;
  const active = () => c.me === actor && c.node === node && c.device === device;
  const request = { room: room.id, seq, version: room.laterVersion || "" };
  try {
    try {
      await c.api("later", request);
    } catch (error: any) {
      // A commit can outlive its HTTP response. Reuse the original version
      // so another device's newer selection is never overwritten.
      if (error.code || !active() || !c.connected || !c.chat(room.id))
        throw error;
      await c.api("later", request);
    }
  } catch (error: any) {
    if (active())
      say(error.code ? error : "Проверьте отметку после подключения");
  } finally {
    if (active()) void c.sync();
  }
}
export function LaterBar({ room, open }: { room: Room; open: () => void }) {
  const [clearing, busy] = useState(false);
  const mark = room.later;
  if (!mark) return null;
  const title = mark.thread
    ? "К отмеченному комментарию"
    : "К отмеченному сообщению";
  return (
    <div className="threadInbox laterBar">
      <button
        type="button"
        className="inboxFirst"
        title={title}
        aria-label={title}
        aria-description={laterPreview(room)}
        onClick={open}
      >
        <Flag size={15} fill="currentColor" />
        <strong>Позже</strong>
        {!!mark.thread && <MessageCircle size={14} />}
        <span>{laterPreview(room)}</span>
      </button>
      <button
        type="button"
        className="inboxDone"
        aria-label="Снять отметку"
        title="Снять личную отметку"
        disabled={clearing}
        onClick={async () => {
          busy(true);
          try {
            await changeLater(room, 0);
          } finally {
            busy(false);
          }
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}
