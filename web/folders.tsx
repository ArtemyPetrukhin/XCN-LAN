import React, {
  useLayoutEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  Folder as FolderIcon,
  FolderPlus,
  TriangleAlert,
} from "lucide-react";
import {
  client as c,
  uuid,
  say,
  type Folder,
  type Room,
  type Row,
} from "./client";
import "./folders.css";

const emptyFolder = (): Folder => ({
  id: uuid(),
  title: "",
  color: "#1ed760",
  sort: 0,
  hide: false,
  ids: [],
});
const same = (left: Folder, right: Folder) =>
  left.id === right.id &&
  left.title === right.title &&
  left.color === right.color &&
  left.sort === right.sort &&
  left.hide === right.hide &&
  left.ids.length === right.ids.length &&
  left.ids.every((id) => right.ids.includes(id));

async function applyFolder(payload: Row) {
  try {
    const confirmed = await c.api("folder", payload);
    if (!confirmed.folders?.length)
      throw new Error("Сервер не подтвердил сохранение");
    c.acceptFolders(confirmed.folders);
  } finally {
    void c.sync();
  }
}

function explanation(e: any) {
  return e?.code && e.message
    ? e.message
    : "Не удалось сохранить папку. Проверьте соединение и повторите попытку.";
}

export function Folders({
  open,
  count,
}: {
  open: (id: string) => void;
  count: (f: Folder) => number;
}) {
  const drag = useRef("");
  const [moving, setMoving] = useState(false);
  const list = c.folders;
  async function move(id: string, target?: string) {
    if (
      moving ||
      !id ||
      !target ||
      id === target ||
      !list.some((x) => x.id === id)
    )
      return;
    setMoving(true);
    try {
      await applyFolder({ action: "move", id, target });
    } catch (e) {
      say(explanation(e));
    } finally {
      setMoving(false);
    }
  }
  return (
    <>
      <h2>Папки чатов</h2>
      {list.map((x, i) => (
        <div
          key={x.id}
          className="row folder"
          draggable={!moving}
          onDragStart={(e) => {
            drag.current = x.id;
            e.dataTransfer.setData("text/plain", x.title);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => (drag.current = "")}
          onDragOver={(e) => {
            if (drag.current) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            void move(drag.current, x.id);
            drag.current = "";
          }}
        >
          <button onClick={() => open(x.id)}>
            <FolderIcon color={x.color} size={21} />
            <span>{x.title}</span>
            <small>{count(x)}</small>
          </button>
          <div className="folderOrder">
            {[
              { Icon: ArrowUp, index: i - 1, label: "Поднять выше" },
              { Icon: ArrowDown, index: i + 1, label: "Опустить ниже" },
            ].map(({ Icon, index, label }) => (
              <button
                key={index}
                className="icon"
                aria-label={label + " · " + x.title}
                title={label}
                disabled={moving || !list[index]}
                onClick={() => move(x.id, list[index]?.id)}
              >
                <Icon size={17} />
              </button>
            ))}
          </div>
        </div>
      ))}
      <button className="row green addFolder" onClick={() => open("new")}>
        <FolderPlus size={21} />
        Создать папку
      </button>
    </>
  );
}

type EditorProps = {
  id: string;
  back: () => void;
  avatar: (r: Room) => ReactNode;
  colors: (value: string, set: (v: string) => void) => ReactNode;
  confirm: (
    title: string,
    detail: string,
    action: string,
    done: () => void,
  ) => void;
};

export function FolderEdit({ id, back, avatar, colors, confirm }: EditorProps) {
  const current = c.folders.find((x) => x.id === id);
  const [base, setBase] = useState(current);
  const [draft, setDraft] = useState<Folder>(() => current || emptyFolder());
  const [copyID] = useState(uuid);
  const [saving, busy] = useState(false);
  const [issue, error] = useState("");
  const [hasConflict, conflict] = useState(false);
  const [search, filter] = useState("");
  const [onlySelected, toggleSelected] = useState(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const creating = id === "new";
  const changed = !creating && (!current || !base || !same(current, base));
  const title = draft.title.trim();
  const length = Array.from(title).length;
  const rooms = c.rooms.filter((r) => r.kind !== "saved");
  const auto = (r: Room) =>
    id === "all" || (id === "private" && r.kind === "direct");
  const selected = (r: Room) => auto(r) || draft.ids.includes(r.id);
  const chosen = rooms.filter(selected);
  const visible = (onlySelected ? chosen : rooms).filter((r) =>
    c
      .title(r)
      .toLocaleLowerCase("ru")
      .includes(search.trim().toLocaleLowerCase("ru")),
  );
  const update = (fields: Partial<Folder>) => {
    error("");
    setDraft({ ...draft, ...fields });
  };
  async function save(action: "save" | "remove", copy = false) {
    if (saving || (action === "save" && (!length || length > 64))) return;
    const folderID = copy ? copyID : draft.id;
    const value =
      action === "save" ? { ...draft, id: folderID, title } : undefined;
    busy(true);
    error("");
    try {
      await applyFolder({
        action,
        id: folderID,
        value,
        base: copy ? undefined : base,
      });
      if (mounted.current) back();
    } catch (e) {
      if (mounted.current) {
        conflict((e as Row)?.code === 409);
        error(explanation(e));
      } else say(explanation(e));
    } finally {
      if (mounted.current) busy(false);
    }
  }
  return (
    <div className="detail scroll folderEditor">
      <h2>
        <button className="icon" aria-label="Назад" onClick={back}>
          <ChevronLeft size={22} />
        </button>
        <span>{creating ? "Новая папка" : "Изменить папку"}</span>
        <button
          className="saveFolder"
          disabled={saving || !length || length > 64 || changed}
          onClick={() => save("save")}
        >
          {saving ? "Сохраняю…" : "Сохранить"}
        </button>
      </h2>
      {(changed || issue) && (
        <div className="folderNotice" role="alert">
          <TriangleAlert size={19} aria-hidden />
          <div>
            {changed ? (
              <>
                <strong>
                  {current
                    ? "Папку изменили на другом устройстве"
                    : "Папку удалили на другом устройстве"}
                </strong>
                {current && <p>Сейчас на сервере · {current.title}</p>}
                <div className="folderActions">
                  {current && (
                    <button
                      disabled={saving}
                      onClick={() => {
                        setBase(current);
                        setDraft(current);
                        error("");
                        filter("");
                        toggleSelected(false);
                      }}
                    >
                      Загрузить изменения
                    </button>
                  )}
                  <button
                    disabled={saving || !length || length > 64}
                    onClick={() => save("save", true)}
                  >
                    Сохранить как новую
                  </button>
                </div>
                {issue && !hasConflict && <p>{issue}</p>}
              </>
            ) : (
              issue
            )}
          </div>
        </div>
      )}
      <fieldset disabled={saving}>
        <div className="folderSummary">
          <div className="folderMark" style={{ color: draft.color }}>
            <FolderIcon size={29} strokeWidth={1.8} />
          </div>
          <label>
            Название папки
            <input
              value={draft.title}
              aria-label="Название папки"
              placeholder="Например, Проекты"
              autoComplete="off"
              onChange={(e) => update({ title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && !changed)
                  void save("save");
              }}
            />
          </label>
        </div>
        {length > 64 && (
          <small className="danger">До 64 символов · сейчас {length}</small>
        )}
        {colors(draft.color, (color) => update({ color }))}
        <div className="folderConfig">
          <label>
            Сортировка
            <select
              aria-label="Сортировка"
              value={draft.sort}
              onChange={(e) => update({ sort: +e.target.value })}
            >
              {["Сначала новые", "Сначала непрочитанные", "По названию"].map(
                (s, i) => (
                  <option value={i} key={s}>
                    {s}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="row">
            <span>Скрыть прочитанные</span>
            <input
              role="switch"
              type="checkbox"
              checked={draft.hide}
              onChange={(e) => update({ hide: e.target.checked })}
            />
          </label>
        </div>
        <div className="folderMembers">
          <h3>
            Чаты в папке{" "}
            <small>
              {chosen.length} из {rooms.length}
            </small>
          </h3>
          {(rooms.length > 4 || !!search || onlySelected) && (
            <div className="filterRooms">
              <input
                type="search"
                aria-label="Найти чат"
                placeholder="Найти чат"
                value={search}
                onChange={(e) => filter(e.target.value)}
              />
              {id !== "all" && (
                <button
                  aria-pressed={onlySelected}
                  onClick={() => toggleSelected(!onlySelected)}
                >
                  Выбранные
                </button>
              )}
            </div>
          )}
          {id === "all" && <p>Новые чаты попадут сюда автоматически.</p>}
          {id === "private" && <p>Личные чаты добавляются автоматически.</p>}
          {!visible.length && (
            <p>
              {onlySelected && !search
                ? "В папке пока нет чатов"
                : "Чаты не найдены"}
            </p>
          )}
          {visible.map((r) => (
            <label key={r.id} className="row">
              {avatar(r)}
              <span>{c.title(r)}</span>
              <input
                type="checkbox"
                disabled={auto(r)}
                aria-label={c.title(r)}
                checked={selected(r)}
                onChange={() =>
                  update({
                    ids: draft.ids.includes(r.id)
                      ? draft.ids.filter((t) => t !== r.id)
                      : [...draft.ids, r.id],
                  })
                }
              />
            </label>
          ))}
        </div>
        {!["all", "new"].includes(id) && !changed && (
          <button
            className="link danger"
            onClick={() =>
              confirm(
                "Удалить папку?",
                "Папка «" +
                  base?.title +
                  "» исчезнет со всех устройств. Чаты сохранятся.",
                "Удалить",
                () => save("remove"),
              )
            }
          >
            Удалить папку
          </button>
        )}
      </fieldset>
    </div>
  );
}
