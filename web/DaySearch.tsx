import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  RotateCw,
} from "lucide-react";
import { client as c, snapshot, subscribe } from "./client";
import { useLocalDay } from "./chatTime";
import "./daySearch.css";

export const dayCode = (d: Date) =>
  d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
const parts = (value: number) =>
  [
    Math.floor(value / 10000),
    (Math.floor(value / 100) % 100) - 1,
    value % 100,
  ] as const;
function local(value: number, offset = 0, hour = 12) {
  const [y, m, d] = parts(value);
  return new Date(y, m, d + offset, hour);
}
function midnight(value: number, offset = 0) {
  return Math.floor(local(value, offset, 0).getTime() / 1000);
}
export const dayRange = (value: number) => [
  midnight(value),
  midnight(value, 1),
];
const name = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const compact = new Intl.DateTimeFormat("ru", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
});
const monthNames = Array.from({ length: 12 }, (_, i) =>
  new Date(2026, i, 1).toLocaleDateString("ru", { month: "long" }),
);
export const dayLabel = (value: number, short = false) =>
  (short ? compact : name).format(local(value));
const week = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
type Summary = { count: number; first: number };
type Result = { key: string; rows?: Summary[]; issue?: string };

// Keep the previous counts during a refresh, never reuse them for another
// scope or month. Coalesce updates while a long text query is running.
function useCalendar(key: string) {
  const [page, setPage] = useState<Result>();
  const [tries, retry] = useState(0);
  const reload = useRef<() => void>(undefined);
  const cursor = c.cursor;
  useEffect(() => {
    const controller = new AbortController();
    let queued = false,
      running = false,
      timer = 0;
    const later = () => {
      if (running) queued = true;
      else if (!timer) timer = window.setTimeout(load, 210);
    };
    reload.current = later;
    async function load() {
      timer = 0;
      running = true;
      try {
        const request = JSON.parse(key);
        const answer = await c.api("calendar", request, controller.signal);
        const days = answer.days;
        if (
          !Array.isArray(days) ||
          days.length !== request.dateRange.length - 1 ||
          days.some(
            (d) =>
              !d ||
              !Number.isSafeInteger(d.count) ||
              !Number.isSafeInteger(d.first) ||
              d.count < 0 ||
              d.first < 0 ||
              !!d.first !== !!d.count,
          )
        )
          throw Error("Сервер прислал неполный календарь.");
        if (!controller.signal.aborted) setPage({ key, rows: days });
      } catch (err) {
        if (!controller.signal.aborted)
          setPage({
            key,
            issue:
              err instanceof Error
                ? err.message
                : "Не удалось открыть календарь",
          });
      } finally {
        running = false;
        if (queued && !controller.signal.aborted) {
          queued = false;
          later();
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      reload.current = undefined;
    };
  }, [key, tries]);
  const last = useRef(cursor);
  useEffect(() => {
    if (last.current !== cursor) reload.current?.();
    last.current = cursor;
  }, [cursor]);
  return {
    page: page?.key === key ? page : undefined,
    retry: () => {
      setPage(undefined);
      retry((n) => n + 1);
    },
  };
}
const plurals = new Intl.PluralRules("ru");
function amount(n: number) {
  const word = plurals.select(n);
  return (
    n.toLocaleString("ru") +
    " " +
    (word === "one" ? "сообщение" : word === "few" ? "сообщения" : "сообщений")
  );
}
type Props = {
  scope: string;
  initial: number;
  active: number;
  close: () => void;
  pick: (day: number, seq?: number) => void;
};
export function DaySearch({ scope, initial, active, close, pick }: Props) {
  useSyncExternalStore(subscribe, snapshot);
  useLocalDay();
  const [chosen, setChosen] = useState(
    initial || active || dayCode(new Date()),
  );
  const [y, m, day] = parts(chosen);
  const today = dayCode(new Date());
  const [year] = parts(today);
  const first = dayCode(new Date(y, m, 1, 12));
  const shift = (local(first).getDay() + 6) % 7;
  const slots = Array.from({ length: 42 }, (_, i) =>
    dayCode(local(first, i - shift)),
  );
  const range = Array.from({ length: 43 }, (_, i) =>
    midnight(first, i - shift),
  );
  const base = JSON.parse(scope);
  const valid = !!c.chat(base.room) && c.calendarAPI > 0;
  const { page, retry } = useCalendar(
    JSON.stringify({ ...base, dateRange: range }),
  );
  const selected = page?.rows?.[slots.indexOf(chosen)];
  const count = selected?.count ?? 0;
  const monthly =
    page?.rows
      ?.slice(shift, shift + new Date(y, m + 1, 0).getDate())
      .reduce((s, d) => s + d.count, 0) ?? 0;
  const grid = useRef<HTMLDivElement>(null);
  const focus = useRef(false);
  useEffect(() => {
    if (!valid) close();
  }, [valid, close]);
  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    grid.current
      ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
  }, [chosen]);
  const low = 1971,
    high = Math.max(year + 1, parts(initial || today)[0]);
  function month(yy: number, mm: number) {
    const d = new Date(
      yy,
      mm,
      Math.min(day, new Date(yy, mm + 1, 0).getDate()),
      12,
    );
    if (d.getFullYear() >= low && d.getFullYear() <= high)
      setChosen(dayCode(d));
  }
  function keydown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const move = (
      { ArrowUp: -7, ArrowDown: 7, ArrowLeft: -1, ArrowRight: 1 } as Record<
        string,
        number
      >
    )[e.key];
    if (!move && !["PageUp", "PageDown", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    focus.current = true;
    if (e.key === "PageUp" || e.key === "PageDown") {
      month(y, m + (e.key === "PageUp" ? -1 : 1));
      return;
    }
    const d =
      e.key === "Home"
        ? local(first)
        : e.key === "End"
          ? new Date(y, m + 1, 0, 12)
          : local(chosen, move);
    if (d.getFullYear() >= low && d.getFullYear() <= high)
      setChosen(dayCode(d));
  }
  if (!valid) return null;
  const heading = base.query
    ? "«" + base.query + "»"
    : base.thread
      ? "Поиск в ветке"
      : c.title(c.chat(base.room)!);
  const label = dayLabel(chosen);
  return (
    <section className="daySearch" aria-label="Поиск по дате">
      <header>
        <span>
          <CalendarDays size={21} />
        </span>
        <div>
          <h2>Поиск по дате</h2>
          <small>{heading}</small>
        </div>
      </header>
      <div className="dayMonth">
        <button
          aria-label="Предыдущий месяц"
          disabled={y === low && m === 0}
          onClick={() => month(y, m - 1)}
        >
          <ChevronLeft size={19} />
        </button>
        <label>
          {monthNames[m]}
          <ChevronDown size={13} />
          <select
            aria-label="Месяц"
            value={m}
            onChange={(e) => month(y, +e.target.value)}
          >
            {monthNames.map((title, i) => (
              <option key={i} value={i}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          {y}
          <ChevronDown size={13} />
          <select
            aria-label="Год"
            value={y}
            onChange={(e) => month(+e.target.value, m)}
          >
            {Array.from({ length: high - low + 1 }, (_, i) => (
              <option key={i}>{high - i}</option>
            ))}
          </select>
        </label>
        <button
          aria-label="Следующий месяц"
          disabled={y === high && m === 11}
          onClick={() => month(y, m + 1)}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <div
        className="dayCells"
        ref={grid}
        onKeyDown={keydown}
        role="group"
        aria-label="Дни месяца"
        aria-busy={!page}
      >
        {week.map((w) => (
          <span key={w}>{w}</span>
        ))}
        {slots.map((value, i) => {
          const total = page?.rows?.[i]?.count ?? 0;
          const title =
            dayLabel(value) + (page?.rows ? " · " + amount(total) : "");
          const [yy, mm, d] = parts(value);
          return (
            <button
              key={value}
              data-day={value}
              className={
                (mm !== m ? "adjacent " : "") +
                (total ? "hasHits " : "") +
                (value === today ? "today" : "")
              }
              tabIndex={chosen === value ? 0 : -1}
              aria-label={title}
              title={title}
              aria-current={value === today ? "date" : undefined}
              aria-pressed={value === chosen}
              disabled={yy < low || yy > high}
              onClick={() => setChosen(value)}
            >
              {d}
              {total > 0 && (
                <i aria-hidden data-size={total < 5 ? 1 : total < 30 ? 2 : 3} />
              )}
            </button>
          );
        })}
      </div>
      <div className="dayMeta">
        <span>
          {page?.rows
            ? "За месяц · " + monthly.toLocaleString("ru")
            : page?.issue
              ? "Нет данных"
              : "Загружаем…"}
        </span>
        <button onClick={() => setChosen(today)}>Сегодня</button>
      </div>
      {page?.issue ? (
        <div className="dayError" role="alert">
          <span>{page.issue}</span>
          <button onClick={retry}>
            <RotateCw size={15} />
            Повторить
          </button>
        </div>
      ) : (
        <>
          <div className="dayResult" role="status">
            <div>
              <strong>{label}</strong>
              <small>
                {selected
                  ? count
                    ? amount(count)
                    : "Совпадений нет"
                  : "Проверяем…"}
              </small>
            </div>
            {c.aroundAPI > 0 && count > 0 && (
              <button onClick={() => pick(chosen, selected!.first)}>
                <CornerDownLeft size={15} />К первому
              </button>
            )}
          </div>
          <button
            className="dayApply"
            disabled={!count}
            onClick={() => pick(chosen)}
          >
            Показать за день
          </button>
        </>
      )}
      {active > 0 && (
        <button className="dayReset" onClick={() => pick(0)}>
          Снять фильтр по дате
        </button>
      )}
    </section>
  );
}
