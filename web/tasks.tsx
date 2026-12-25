import { useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  Circle,
  CircleCheck,
  ClipboardCheck,
  ListChecks,
  LockKeyhole,
  Plus,
  UserRound,
  X,
} from "lucide-react";
import { client as c, type Msg, type Row } from "./client";
import "./tasks.css";

const length = (s: string) => Array.from(s).length;
const maxTasks = 20;

export function TaskEditor({ send }: { send: (content: Row) => void }) {
  const [title, setTitle] = useState("");
  const [lines, setLines] = useState([""]);
  const [pasteError, warn] = useState("");
  const fields = useRef<HTMLDivElement>(null);
  const text = title.trim(),
    tasks = lines.map((line) => line.trim()).filter(Boolean);
  const tooLong = lines.findIndex((line) => length(line.trim()) > 160);
  const error =
    pasteError ||
    (length(text) > 120
      ? "Сократите заголовок до 120 символов"
      : tooLong >= 0
        ? "Задача " + (tooLong + 1) + " длиннее 160 символов"
        : "");
  const enabled = !!text && !!tasks.length && !error;
  const focus = (i: number) =>
    requestAnimationFrame(() => {
      const field = fields.current?.querySelectorAll("textarea")[i];
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
      field?.scrollIntoView({ block: "nearest" });
    });
  useLayoutEffect(() => {
    const resize = () => {
      fields.current?.querySelectorAll("textarea").forEach((field) => {
        field.style.height = "auto";
        field.style.height = field.scrollHeight + "px";
      });
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [lines]);
  const replace = (
    i: number,
    count: number,
    values: string[],
    target?: number,
  ) => {
    const next = lines.slice();
    next.splice(i, count, ...values);
    if (next.length > maxTasks) {
      warn("В одном списке до 20 задач. Вставьте меньше строк.");
      return;
    }
    warn("");
    setLines(next);
    if (target != null) focus(target);
  };
  const add = () => {
    const empty = lines.findIndex((s) => !s.trim());
    if (empty >= 0) return focus(empty);
    if (lines.length < maxTasks) replace(lines.length, 0, [""], lines.length);
  };
  return (
    <form
      className="taskEditor"
      onSubmit={(e) => {
        e.preventDefault();
        if (enabled) send({ text, tasks });
      }}
    >
      <h2>
        <ListChecks size={23} />
        Кто берёт?
      </h2>
      <label className="sectionLabel" htmlFor="taskTitle">
        Название списка <small>{length(text)} / 120</small>
      </label>
      <input
        id="taskTitle"
        autoFocus
        placeholder="Например, съёмка в пятницу"
        value={title}
        aria-invalid={length(text) > 120}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            focus(0);
          }
        }}
      />
      <div className="sectionLabel">
        Задачи <small>{tasks.length} / 20</small>
      </div>
      <p>Вставьте сразу несколько строк. Каждая станет отдельной задачей.</p>
      <div ref={fields} className="taskFields">
        {lines.map((line, i) => (
          <div className="taskField" key={i}>
            <span>{i + 1}</span>
            <textarea
              rows={1}
              enterKeyHint="next"
              aria-label={"Задача " + (i + 1)}
              placeholder="Что нужно сделать?"
              value={line}
              aria-invalid={length(line.trim()) > 160}
              onChange={(e) => {
                const value = e.target.value;
                if (!value.includes("\n")) return replace(i, 1, [value]);
                // Safari may insert a newline without sending a keydown event.
                const rows = value
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                if (!rows.length) return replace(i, 1, [""]);
                if (
                  rows.length === 1 &&
                  value.endsWith("\n") &&
                  lines.length < maxTasks
                )
                  rows.push("");
                replace(i, 1, rows, i + rows.length - 1);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (i + 1 < lines.length) focus(i + 1);
                  else if (line.trim()) add();
                } else if (e.key === "Backspace" && !line && i > 0) {
                  e.preventDefault();
                  replace(i, 1, [], i - 1);
                }
              }}
            />
            {lines.length > 1 && (
              <button
                type="button"
                aria-label={"Убрать задачу " + (i + 1)}
                onClick={() => replace(i, 1, [])}
              >
                <X size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
      {lines.length < maxTasks && (
        <button type="button" className="taskAdd" onClick={add}>
          <Plus size={17} />
          Добавить задачу
        </button>
      )}
      {error && (
        <div role="alert" className="taskError">
          {error}
        </div>
      )}
      <button type="submit" className="primary" disabled={!enabled}>
        Отправить список
      </button>
    </form>
  );
}

type Task = { title: string; assignee: string; done: boolean };
type Action = "take" | "release" | "finish" | "reopen";
function TaskRow({
  item,
  m,
  index,
  locked,
}: {
  item: Task;
  m: Msg;
  index: number;
  locked: boolean;
}) {
  const [pending, setPending] = useState(false);
  const { title, assignee, done } = item;
  const mine = !!assignee && assignee === c.me;
  const canChange = !locked && (mine || m.uid === c.me);
  const label = mine ? "Снять с себя" : "Освободить задачу";
  const toggle = done ? "Вернуть в работу" : "Отметить выполненной";
  const act = async (action: Action) => {
    if (pending || locked) return;
    setPending(true);
    try {
      await c.action("task", { room: m.room, seq: m.seq, index, action });
    } finally {
      setPending(false);
    }
  };
  const mark = done ? <CircleCheck size={20} /> : <Circle size={20} />;
  return (
    <li className="taskRow" data-done={done} aria-busy={pending}>
      {canChange ? (
        <button
          type="button"
          className="taskMark"
          role="checkbox"
          aria-checked={done}
          aria-label={toggle}
          title={toggle}
          disabled={pending}
          onClick={() => act(done ? "reopen" : "finish")}
        >
          {mark}
        </button>
      ) : (
        <span className="taskMark" aria-label={done ? "Выполнено" : "В работе"}>
          {mark}
        </span>
      )}
      <div className="taskItem">
        <span>{title}</span>
        {assignee ? (
          <small className={mine ? "mine" : ""}>
            <UserRound size={12} />
            {mine ? "Вы" : c.user(assignee).name}
          </small>
        ) : (
          (done || locked) && (
            <small>{done ? "Выполнено" : "Без исполнителя"}</small>
          )
        )}
      </div>
      {!locked &&
        !done &&
        (!assignee ? (
          <button
            type="button"
            className="taskTake"
            disabled={pending}
            onClick={() => act("take")}
          >
            Беру
          </button>
        ) : (
          canChange && (
            <button
              type="button"
              className="taskRelease"
              aria-label={label}
              title={label}
              disabled={pending}
              onClick={() => act("release")}
            >
              <X size={16} />
            </button>
          )
        ))}
    </li>
  );
}

export function TaskCard({ m, readOnly }: { m: Msg; readOnly: boolean }) {
  const tasks: Task[] = m.tasks;
  const total = tasks.length,
    completed = tasks.filter((t) => t.done).length;
  const finished = completed === total;
  return (
    <section className="taskCard" aria-label={m.text}>
      <div className="taskMeta">
        {m.frozen ? (
          <>
            <LockKeyhole size={15} />
            Снимок списка
          </>
        ) : finished ? (
          <>
            <ClipboardCheck size={16} />
            Всё готово
          </>
        ) : (
          <>
            <ListChecks size={16} />
            Кто берёт?
          </>
        )}
        <span>
          {finished && <Check size={13} />}
          {completed} из {total}
        </span>
      </div>
      <strong className="body" data-quote-source={m.seq}>
        {m.text}
      </strong>
      <div
        className="taskMeter"
        role="progressbar"
        aria-label="Выполнено"
        aria-valuemin={0}
        aria-valuenow={completed}
        aria-valuemax={total}
      >
        <span style={{ width: (100 * completed) / total + "%" }} />
      </div>
      <ul>
        {tasks.map((item, index) => (
          <TaskRow
            key={index}
            item={item}
            m={m}
            index={index}
            locked={readOnly || !!m.frozen}
          />
        ))}
      </ul>
    </section>
  );
}
