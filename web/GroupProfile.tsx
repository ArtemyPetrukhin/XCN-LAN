import {
  useState,
  useSyncExternalStore,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { Check, UsersRound } from "lucide-react";
import { client as c, subscribe, snapshot, type Room } from "./client";
import "./group-profile.css";

const tones = [
  ["mint", "Мята", "#a0f5d5", "#53c6b0"],
  ["sky", "Небо", "#bbe5ff", "#649efa"],
  ["violet", "Сирень", "#e4caff", "#a288f0"],
  ["coral", "Коралл", "#ffc9ae", "#fa8178"],
  ["amber", "Мёд", "#ffe7a1", "#efa34f"],
  ["rose", "Роза", "#ffd6ee", "#ee8eb5"],
  ["ice", "Лёд", "#edf2fc", "#9fadcb"],
] as const;
const symbols = [
  ["🏕️", "Поход"],
  ["🎬", "Кино"],
  ["☕", "Кофе"],
  ["🍕", "Еда"],
  ["🚲", "Велосипед"],
  ["🎮", "Игры"],
  ["🪩", "Вечеринка"],
  ["🎧", "Музыка"],
  ["🛠️", "Мастерская"],
  ["✨", "Искры"],
  ["🌊", "Волна"],
  ["💬", "Общение"],
];
const paint = (item: (typeof tones)[number]) =>
  "linear-gradient(145deg," + item[2] + "," + item[3] + ")";
const label = (value: string) =>
  value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase() || "?";
export function GroupBadge({ room, size }: { room: Room; size: number }) {
  const item = tones.find((x) => x[0] === room.tone) || tones[0];
  return (
    <span
      aria-hidden="true"
      data-tone={item[0]}
      className="groupBadge"
      style={{
        width: size,
        height: size,
        fontSize: size * (room.symbol?.length ? 0.52 : 0.34),
        background: paint(item),
      }}
    >
      {room.symbol || label(room.title)}
    </span>
  );
}

const profile = (room: Room) => ({
  title: room.title,
  about: String(room.about || ""),
  tone: String(room.tone || ""),
  symbol: String(room.symbol || ""),
});
const count = (value: string) => Array.from(value.trim()).length;
export function GroupEditor({
  initial,
  preview,
  done,
}: {
  initial: Room;
  preview: (room: Room) => ReactNode;
  done: () => void;
}) {
  useSyncExternalStore(subscribe, snapshot);
  const [base, rebase] = useState(initial);
  const [draft, edit] = useState(() => profile(initial));
  const [busy, lock] = useState(false),
    [warning, warn] = useState("");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const current = c.chat(initial.id);
  const allowed =
    current &&
    current.role === "admin" &&
    current.kind === "group" &&
    current.id !== "general" &&
    c.groupAPI > 0;
  const set = (patch: Partial<typeof draft>) => {
    edit((d) => ({ ...d, ...patch }));
    warn("");
  };
  const updated = {
    ...draft,
    title: draft.title.trim(),
    about: draft.about.trim(),
  };
  const changed = JSON.stringify(updated) !== JSON.stringify(profile(base));
  const conflict =
    current && (current.groupVersion || 0) !== (base.groupVersion || 0);
  const length = count(draft.title),
    description = count(draft.about);
  const valid =
    length > 0 &&
    length <= 64 &&
    description <= 180 &&
    updated.about.split("\n").length <= 4;
  const save = async (version: number) => {
    if (!allowed || busy || !valid || !changed) return;
    lock(true);
    warn("");
    try {
      await c.api("groupProfile", {
        room: initial.id,
        base: version,
        ...updated,
      });
      c.sync();
      if (active.current) done();
    } catch (error) {
      if (!active.current) return;
      const reason = error as { message?: string; code?: number };
      if (reason.code === 409 || reason.code === 403) c.sync();
      warn(
        reason.code
          ? reason.message || "Не удалось изменить группу"
          : "Не удалось сохранить изменения. Проверьте подключение и повторите.",
      );
    } finally {
      if (active.current) lock(false);
    }
  };
  if (!allowed)
    return (
      <div>
        <h2>Изменить группу</h2>
        <p role="status">
          {current
            ? "Вы больше не администратор этой группы."
            : "Группа недоступна."}
        </p>
        <button className="primary" onClick={done}>
          Готово
        </button>
      </div>
    );
  return (
    <form
      className="groupEditor"
      onSubmit={(e) => {
        e.preventDefault();
        if (!conflict) void save(base.groupVersion || 0);
      }}
    >
      <h2>Изменить группу</h2>
      <fieldset disabled={busy}>
        <div className="groupHeading">
          {preview({ ...current, ...draft })}
          <label>
            <span>
              Название{" "}
              <small className={length > 64 ? "danger" : ""}>
                {length} / 64
              </small>
            </span>
            <input
              aria-label="Название группы"
              value={draft.title}
              maxLength={128}
              autoComplete="off"
              onChange={(e) => set({ title: e.target.value })}
            />
          </label>
        </div>
        <label>
          <span>
            Описание{" "}
            <small className={description > 180 ? "danger" : ""}>
              {description} / 180
            </small>
          </span>
          <textarea
            aria-label="Описание группы"
            rows={2}
            placeholder="Для чего эта группа?"
            value={draft.about}
            maxLength={360}
            onChange={(e) => set({ about: e.target.value })}
          />
        </label>
        {updated.about.split("\n").length > 4 && (
          <small className="danger">Оставьте до четырёх строк</small>
        )}
        <h3>Цвет значка</h3>
        <div className="groupTones" role="group" aria-label="Цвет значка">
          <button
            type="button"
            aria-label="Коллаж участников"
            title="Коллаж участников"
            aria-pressed={!draft.tone}
            onClick={() => set({ tone: "", symbol: "" })}
          >
            <span>
              <UsersRound size={19} />
            </span>
          </button>
          {tones.map((item) => (
            <button
              key={item[0]}
              type="button"
              title={item[1]}
              aria-label={"Цвет · " + item[1]}
              aria-pressed={item[0] === draft.tone}
              onClick={() => set({ tone: item[0] })}
            >
              <span style={{ background: paint(item) }}>
                {item[0] === draft.tone && <Check size={16} strokeWidth={3} />}
              </span>
            </button>
          ))}
        </div>
        <div className="symbolHeading">
          <h3>Символ</h3>
          <button
            type="button"
            disabled={!draft.symbol}
            onClick={() => set({ symbol: "" })}
          >
            Оставить буквы
          </button>
        </div>
        <div className="groupSymbols" role="group" aria-label="Символ">
          {symbols.map(([value, name]) => (
            <button
              type="button"
              key={value}
              aria-label={"Символ · " + name}
              title={name}
              aria-pressed={value === draft.symbol}
              onClick={() =>
                set({
                  tone: draft.tone || "mint",
                  symbol: draft.symbol === value ? "" : value,
                })
              }
            >
              {value}
            </button>
          ))}
        </div>
      </fieldset>
      {conflict && !busy && (
        <section className="groupConflict" role="status">
          <b>Карточка изменилась</b>
          <div>
            {preview(current)}
            <span>
              <strong>{current.title}</strong>
              <small>{current.about || "Без описания"}</small>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              rebase(current);
              edit(profile(current));
              warn("");
            }}
          >
            Загрузить изменения
          </button>
        </section>
      )}
      {warning && <p role="alert">{warning}</p>}
      <div className="groupFooter">
        <button type="button" className="link" onClick={done}>
          Отмена
        </button>
        {conflict ? (
          <button
            type="button"
            className="primary"
            disabled={!valid || !changed || busy}
            onClick={() => void save(current.groupVersion || 0)}
          >
            Сохранить мой вариант
          </button>
        ) : (
          <button
            className="primary"
            type="submit"
            disabled={!valid || !changed || busy}
          >
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
        )}
      </div>
    </form>
  );
}
