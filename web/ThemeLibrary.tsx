import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  Pencil,
  Trash2,
  X,
  RefreshCw,
} from "lucide-react";
import { client as c, subscribe, uuid, type Row } from "./client";
import type { Design } from "./designer";
import "./themeLibrary.css";
type Item = { id: string; title: string; design: Design; version: number };
type Library = { version: number; items: Item[] };
type Draft = {
  mode: "create" | "rename" | "replace" | "remove";
  id: string;
  name: string;
  target?: Item;
};
type Props = {
  current: Design;
  normalize: (raw: Row) => Design;
  apply: (d: Design) => void;
  matches: (a: Design, b: Design) => boolean;
  poster: (d: Design) => ReactNode;
};
const revision = () => c.chat(c.me)?.themeRevision;
export function ThemeLibrary(props: Props) {
  const version = useSyncExternalStore(subscribe, revision);
  if (typeof version !== "number") return null;
  return <LibraryPanel key={c.device} {...props} version={version} />;
}

function LibraryPanel({
  version,
  current,
  apply,
  matches,
  normalize,
  poster,
}: Props & { version: number }) {
  const [library, show] = useState<Library>({ version: 0, items: [] });
  const [edit, setEdit] = useState<Draft>();
  const [pending, wait] = useState(false);
  const [expanded, expand] = useState(false);
  const [loadError, fail] = useState(false);
  const [error, warn] = useState("");
  const [retry, reload] = useState(0);
  const receive = (raw: Row) => {
    const snapshot: Library = {
      version: raw.version,
      items: raw.items.map((item: Item) => ({
        ...item,
        design: normalize(item.design),
      })),
    };
    show((prev) => (snapshot.version >= prev.version ? snapshot : prev));
  };
  useEffect(() => {
    if (library.version >= version && !retry) return;
    const ctrl = new AbortController();
    fail(false);
    c.api("themeLibrary", { mode: "list" }, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) receive(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [version, retry]);
  const begin = (d?: Draft) => {
    warn("");
    setEdit(d);
  };
  const editor = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (!edit) return;
    editor.current?.scrollIntoView({ block: "nearest" });
  }, [edit?.id, edit?.mode, error, edit?.target?.version]);
  const target = edit?.target;
  const stale =
    target &&
    !library.items.some(
      (t) => t.id === target.id && t.version === target.version,
    );
  const saving = edit?.mode === "create";
  const removing = edit?.mode === "remove";
  const replacing = edit?.mode === "replace";
  const title = edit?.name.trim() ?? "";
  const invalid =
    !title || [...title].length > 40 || (!saving && title === target?.title);
  const save = async () => {
    if (!edit || pending || stale || (!removing && !replacing && invalid))
      return;
    const args = {
      mode: edit.mode,
      id: edit.id,
      version: target?.version,
      ...(saving || replacing ? { design: current } : {}),
      ...(!removing && !replacing ? { title } : {}),
    };
    wait(true);
    warn("");
    try {
      const device = c.device;
      const data = await c.api("themeLibrary", args).catch((failure) => {
        // Only transport errors permit resending the same operation.
        if (
          device !== c.device ||
          (failure?.code && failure?.name !== "AbortError")
        )
          throw failure;
        return c.api("themeLibrary", args);
      });
      receive(data);
      begin();
      void c.sync();
    } catch (e) {
      warn(
        typeof (e as Row)?.code === "number"
          ? (e as Error).message
          : "Нет связи с сервером. Повторите попытку.",
      );
      reload((x) => x + 1);
    } finally {
      wait(false);
    }
  };
  const all = library.items;
  return (
    <section className="myThemes" aria-label="Мои темы">
      <div className="themeHead">
        <strong>Мои темы</strong>
        {edit ? (
          <button
            aria-label="Закрыть редактор темы"
            disabled={pending}
            onClick={() => begin()}
          >
            <X size={17} />
          </button>
        ) : (
          <button
            disabled={all.length >= 24}
            onClick={() => begin({ mode: "create", name: "", id: uuid() })}
          >
            <BookmarkPlus size={16} />
            {all.length >= 24 ? "24 из 24" : "Сохранить текущую"}
          </button>
        )}
      </div>
      {loadError && (
        <button className="themeRetry" onClick={() => reload((x) => x + 1)}>
          <RefreshCw size={14} />
          Загрузить темы ещё раз
        </button>
      )}
      {edit && (
        <form
          ref={editor}
          className="themeEditor"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              if (!pending) begin();
            }
          }}
        >
          {stale ? (
            <div role="status">
              Тема изменилась на другом устройстве. Откройте её заново.
            </div>
          ) : (
            <>
              {replacing || removing ? (
                <div>
                  {removing
                    ? "Удалить «" + target?.title + "» из моих тем?"
                    : "Заменить «" +
                      target?.title +
                      "» текущим оформлением?"}{" "}
                  Вид чатов сохранится.
                </div>
              ) : (
                <>
                  <input
                    aria-label="Название темы"
                    placeholder="Название темы"
                    autoFocus
                    value={edit.name}
                    disabled={pending}
                    onChange={(e) => {
                      warn("");
                      setEdit({ ...edit, name: e.target.value });
                    }}
                  />
                  {saving && (
                    <small>Будет доступна на всех ваших устройствах.</small>
                  )}
                  {[...title].length > 40 && (
                    <small role="alert">Не больше 40 символов</small>
                  )}
                </>
              )}
              {error && <div role="alert">{error}</div>}
              <div className="themeButtons">
                {removing || replacing ? (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => begin({ ...edit, mode: "rename" })}
                  >
                    Назад
                  </button>
                ) : (
                  !saving && (
                    <>
                      <button
                        type="button"
                        aria-label="Удалить тему"
                        className="dangerTheme"
                        disabled={pending}
                        onClick={() => begin({ ...edit, mode: "remove" })}
                      >
                        <Trash2 size={16} />
                      </button>
                      <button
                        type="button"
                        disabled={
                          pending ||
                          (!!target && matches(current, target.design))
                        }
                        onClick={() => begin({ ...edit, mode: "replace" })}
                      >
                        Заменить
                      </button>
                    </>
                  )
                )}
                <button
                  key={edit.mode}
                  type="submit"
                  disabled={pending || (!replacing && !removing && invalid)}
                  className={removing ? "destructive" : "commitTheme"}
                >
                  {pending
                    ? "Секунду…"
                    : removing
                      ? "Удалить"
                      : replacing
                        ? "Заменить тему"
                        : saving
                          ? "Сохранить"
                          : "Переименовать"}
                </button>
              </div>
            </>
          )}
        </form>
      )}
      {(expanded ? all : all.slice(0, 3)).map((item) => {
        const active = matches(current, item.design);
        return (
          <div className="themeRow" key={item.id}>
            <button
              aria-label={"Применить тему «" + item.title + "»"}
              title={item.title}
              disabled={pending}
              aria-pressed={active}
              onClick={() => {
                apply(item.design);
                begin();
              }}
            >
              {poster(item.design)}
              <span>{item.title}</span>
              {active && <Check size={16} />}
            </button>
            <button
              aria-label={"Изменить тему «" + item.title + "»"}
              disabled={pending}
              onClick={() =>
                begin({
                  id: item.id,
                  name: item.title,
                  mode: "rename",
                  target: item,
                })
              }
            >
              <Pencil size={14} />
            </button>
          </div>
        );
      })}
      {all.length > 3 && (
        <button
          className="expandThemes"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <ChevronDown size={15} />
          {expanded ? "Свернуть" : "Все темы · " + all.length}
        </button>
      )}
    </section>
  );
}
