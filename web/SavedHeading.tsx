import { Pin } from "lucide-react";
import { client as c, type Msg } from "./client";
import { stamp } from "./chatTime";
import "./savedHeading.css";

function entryKind(m: Msg) {
  if (m.options) return "Опрос";
  if (m.tasks) return "Список";
  if (m.sticker) return "Стикер";
  if (m.design) return "Оформление";
  if (m.mime?.startsWith("image/")) return "Фото";
  if (m.mime?.startsWith("video/")) return "Видео";
  if (m.mime?.startsWith("audio/")) return "Аудио";
  return m.file ? "Файл" : "Заметка";
}

export function SavedHeading({
  item,
  author,
  collection,
}: {
  item: Msg;
  author: string;
  collection: string;
}) {
  const source = item.source && c.chat(item.source);
  const authorName = author === c.me ? "Вы" : c.user(author).name;
  const origin = source
    ? c.title(source)
    : item.source
      ? "Копия"
      : entryKind(item);
  const description =
    collection || !item.collection
      ? origin
      : !item.source && origin === "Заметка"
        ? item.collection
        : origin + " · " + item.collection;
  const info = stamp(item.time);
  const date =
    info.label === "Сегодня" || info.label === "Вчера"
      ? info.label + ", " + info.time
      : info.compact;
  return (
    <div className="savedHeading">
      <strong className="sender" title={authorName}>
        {authorName}
      </strong>
      <span className="savedSource" title={description}>
        · {description}
      </span>
      <small title={info.full}>
        {item.edited && <span>изм.</span>}
        <time dateTime={item.time} title={info.full}>
          {date}
        </time>
        {item.pin && (
          <Pin size={13} fill="currentColor" aria-label="Закреплено" />
        )}
      </small>
    </div>
  );
}
