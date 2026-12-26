import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Layers, Trash2 } from "lucide-react";
import {
  client as c,
  snapshot,
  subscribe,
  uuid,
  say,
  type Msg,
  type Row,
} from "./client";
import "./collectionEditor.css";

type Props = {
  name?: string;
  select?: (value: string) => void;
  item?: Msg;
  close: () => void;
};

export function CollectionEditor({ name = "", select, item, close }: Props) {
  useSyncExternalStore(subscribe, snapshot);
  const live = useRef(false);
  const [identity] = useState(() => ({
    node: c.node,
    user: c.me,
    device: c.device,
    version: c.chat(c.me)?.collectionVersion,
  }));
  const [text, setText] = useState(name);
  const [remove, confirm] = useState(false);
  const [busy, waiting] = useState(false);
  const [failure, report] = useState("");
  const lastRequest = useRef<{ input: string; cid: string } | undefined>(
    undefined,
  );
  const current = () =>
    identity.node === c.node &&
    identity.user === c.me &&
    identity.device === c.device;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const room = c.chat(c.me);
  const names: string[] = c.settings.collections || [];
  const title = text.trim();
  const duplicate = names.some(
    (candidate) =>
      candidate !== name && candidate.toLowerCase() === title.toLowerCase(),
  );
  const reserved = ["Все записи", "Без подборки"].some(
    (candidate) => candidate.toLowerCase() === title.toLowerCase(),
  );
  const over =
    Array.from(title).length > 64 ||
    new TextEncoder().encode(title).length > 200;
  const version = room?.collectionVersion;
  const changed = !!name && identity.version !== version;
  const reason = changed
    ? "Подборки изменились на другом устройстве. Откройте список заново."
    : !name && names.length >= 128
      ? "Можно создать не больше 128 подборок."
      : remove
        ? ""
        : duplicate
          ? "Такое название уже есть"
          : reserved
            ? "Выберите другое название"
            : over
              ? "Сократите название до 64 символов и 200 байт."
              : "";
  const disabled = busy || !!reason || (!remove && (!title || title === name));
  async function save() {
    if (disabled || !current()) return;
    if (!c.connected) {
      report("Нет связи. Попробуйте после подключения.");
      return;
    }
    const data: Row = {
      room: c.me,
      mode: remove ? "remove" : name ? "rename" : "create",
      ...(!remove && { title }),
      ...(name && { name, version: identity.version }),
      ...(item && { seq: item.seq, previous: item.collection || "" }),
    };
    const input = JSON.stringify(data);
    if (!lastRequest.current || input !== lastRequest.current.input)
      lastRequest.current = { input, cid: uuid() };
    data.cid = lastRequest.current.cid;
    waiting(true);
    report("");
    try {
      if (identity.version === undefined) {
        if (name || item) throw new Error("Обновите сервер");
        await c.api("prefs", { key: "collections", value: [...names, title] });
      } else {
        try {
          await c.api("manageCollection", data);
        } catch (error: any) {
          if (error.code || !current() || !c.connected) throw error;
          // Reuse the original command ID when only the reply was lost.
          await c.api("manageCollection", data);
        }
      }
      if (!live.current || !current()) return;
      select?.(remove ? "" : title);
      close();
      if (item) say("Запись в подборке «" + title + "»");
      else if (remove) say("Подборка удалена. Все записи сохранены.");
    } catch (error: any) {
      if (live.current && current())
        report(
          error.code
            ? error.message
            : "Проверьте подключение и повторите попытку.",
        );
    } finally {
      if (live.current) waiting(false);
      if (current()) void c.sync();
    }
  }
  return (
    <form
      className="collectionEditor"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className={"collectionIcon" + (remove ? " remove" : "")}>
        {remove ? <Trash2 size={21} /> : <Layers size={23} />}
      </div>
      <h2>
        {remove
          ? "Удалить подборку?"
          : name
            ? "Изменить подборку"
            : "Новая подборка"}
      </h2>
      {remove ? (
        <p>
          «{name}» исчезнет со всех ваших устройств. Заметки и файлы останутся в
          «Избранном».
        </p>
      ) : (
        <>
          <input
            aria-label="Название подборки"
            placeholder="Название"
            value={text}
            autoFocus
            onChange={(e) => {
              setText(e.target.value);
              report("");
            }}
            disabled={busy}
          />
          {item && <p>Запись сразу попадёт в эту подборку.</p>}
        </>
      )}
      {!busy && (reason || failure) && (
        <p role="alert" className="danger">
          {reason || failure}
        </p>
      )}
      <button
        className={"primary" + (remove ? " confirmRemoval" : "")}
        type="submit"
        disabled={disabled}
      >
        {busy
          ? "Сохраняем…"
          : remove
            ? "Удалить"
            : name
              ? "Сохранить"
              : "Создать"}
      </button>
      {name && !remove && (
        <button
          className="row danger"
          type="button"
          disabled={busy || changed}
          onClick={() => {
            report("");
            confirm(true);
          }}
        >
          <Trash2 size={18} />
          Удалить подборку
        </button>
      )}
      <button
        type="button"
        className="row collectionCancel"
        disabled={busy}
        onClick={() => (remove ? confirm(false) : close())}
      >
        Отмена
      </button>
    </form>
  );
}
