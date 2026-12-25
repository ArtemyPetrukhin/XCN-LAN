import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ChartNoAxesColumn,
  Check,
  CheckCheck,
  Circle,
  Clock,
  Lock,
  Plus,
  Square,
  Users,
  X,
} from "lucide-react";
import { client as c, type Row, type Msg, subscribe, snapshot } from "./client";

const length = (s: string) => Array.from(s).length;
const pollTime = (s: string) =>
  new Date(s).toLocaleString("ru", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const defaultLabels = ["Например, где встречаемся?", "Текст варианта"];

export function PollEditor({
  initial,
  send,
}: {
  initial: string;
  send: (data: Row) => void;
}) {
  const [text, setText] = useState(initial),
    [answers, setAnswers] = useState(["", ""]),
    [anonymous, setAnonymous] = useState(false),
    [multiple, setMultiple] = useState(false),
    [canChange, setCanChange] = useState(true),
    [duration, setDuration] = useState("0"),
    [expires, setExpires] = useState(""),
    [timeError, setTimeError] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const question = text.trim(),
    options = answers.map((x) => x.trim()),
    folded = options.map((x) => x.toLowerCase());
  const duplicate = folded.findIndex((x, i) => x && folded.indexOf(x) !== i);
  const tooLong = options.findIndex((x) => length(x) > 200);
  const problem =
    length(question) > 500
      ? "Вопрос должен быть короче 501 символа"
      : duplicate >= 0
        ? "Вариант " + (duplicate + 1) + " повторяется"
        : tooLong >= 0
          ? "Вариант " + (tooLong + 1) + " длиннее 200 символов"
          : timeError
            ? "Укажите дату в будущем"
            : "";
  const focus = (i: number) =>
    requestAnimationFrame(() =>
      fields.current?.querySelectorAll("input")[i]?.focus(),
    );
  const add = () => {
    if (answers.length >= 12) return;
    setAnswers([...answers, ""]);
    focus(answers.length);
  };
  const flags = [
    {
      label: "Анонимное голосование",
      value: anonymous,
      set: setAnonymous,
      detail: anonymous
        ? "Участники видят только количество голосов"
        : "Участники видят, кто за что проголосовал",
    },
    { label: "Несколько ответов", value: multiple, set: setMultiple },
    { label: "Можно изменить ответ", value: canChange, set: setCanChange },
  ];
  return (
    <form
      className="pollEditor"
      onSubmit={(e) => {
        e.preventDefault();
        if (problem || !question || !options.every(Boolean)) return;
        const end =
          duration === "custom"
            ? Date.parse(expires)
            : Date.now() + Number(duration) * 60000;
        if (duration !== "0" && !(end > Date.now())) return setTimeError(true);
        send({
          text: question,
          options,
          anonymous,
          multiple,
          canChange,
          expiresAt: duration === "0" ? undefined : new Date(end).toISOString(),
        });
      }}
    >
      <h2>Новый опрос</h2>
      <label className="sectionLabel" htmlFor="pollQuestion">
        Вопрос <small>{length(question)} / 500</small>
      </label>
      <textarea
        id="pollQuestion"
        autoFocus
        rows={2}
        placeholder={defaultLabels[0]}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="sectionLabel">
        Варианты ответа <small>{answers.length} / 12</small>
      </div>
      <div className="pollFields" ref={fields}>
        {answers.map((x, i) => (
          <div className="pollField" key={i}>
            <span>{i + 1}</span>
            <input
              aria-label={"Вариант " + (i + 1)}
              placeholder={defaultLabels[1]}
              value={x}
              aria-invalid={duplicate === i || tooLong === i}
              onChange={(e) =>
                setAnswers(
                  answers.map((v, j) => (i === j ? e.target.value : v)),
                )
              }
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                if (i + 1 < answers.length) focus(i + 1);
                else if (x.trim()) add();
              }}
            />
            {answers.length > 2 && (
              <button
                type="button"
                aria-label={"Убрать вариант " + (i + 1)}
                onClick={() => {
                  setAnswers(answers.filter((_, j) => i !== j));
                  focus(Math.min(i, answers.length - 2));
                }}
              >
                <X size={17} />
              </button>
            )}
          </div>
        ))}
      </div>
      {answers.length < 12 && (
        <button type="button" className="inlineAction" onClick={add}>
          <Plus size={18} />
          Добавить вариант
        </button>
      )}
      <div className="controls">
        {flags.map((f) => (
          <label className="row" key={f.label}>
            <span>
              {f.label}
              {f.detail && <small>{f.detail}</small>}
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={f.value}
              onChange={(e) => f.set(e.target.checked)}
            />
          </label>
        ))}
        <label className="row">
          <Clock size={17} />
          <span>Закрыть</span>
          <select
            aria-label="Срок опроса"
            value={duration}
            onChange={(e) => {
              setDuration(e.target.value);
              setTimeError(false);
            }}
          >
            <option value="0">Вручную</option>
            <option value="15">Через 15 минут</option>
            <option value="60">Через час</option>
            <option value="1440">Через сутки</option>
            <option value="10080">Через неделю</option>
            <option value="custom">Выбрать дату</option>
          </select>
        </label>
        {duration === "custom" && (
          <input
            type="datetime-local"
            aria-label="Дата закрытия"
            required
            value={expires}
            onChange={(e) => {
              setExpires(e.target.value);
              setTimeError(false);
            }}
          />
        )}
      </div>
      {problem && (
        <p role="alert" className="danger">
          {problem}
        </p>
      )}
      <button
        type="submit"
        className="primary"
        disabled={
          !question ||
          !!problem ||
          !options.every(Boolean) ||
          (duration === "custom" && !expires)
        }
      >
        Создать опрос
      </button>
    </form>
  );
}

function useClosed(m: Msg) {
  const [, tick] = useState(0);
  const end = Date.parse(m.expiresAt);
  const closed = !!m.closed || !!m.frozen || Date.now() >= end;
  useEffect(() => {
    if (closed || !Number.isFinite(end)) return;
    const timer = window.setTimeout(
      () => tick((x) => x + 1),
      Math.min(2147483647, Math.max(5, end - Date.now() + 10)),
    );
    return () => clearTimeout(timer);
  });
  return closed;
}

const people = (m: Msg) => m.totalVoters || 0;
const percent = (m: Msg, i: number) =>
  people(m) ? Math.round(((m.counts?.[i] || 0) * 100) / people(m)) : 0;
function PollMeta({ m, closed }: { m: Msg; closed: boolean }) {
  return (
    <div className="pollMeta">
      {m.anonymous ? <Lock size={13} /> : <Users size={14} />}
      {m.anonymous ? "Анонимный опрос" : "Открытый опрос"}
      {m.multiple && <> · Несколько ответов</>}
      {closed ? (
        <> · {m.frozen ? "Снимок" : "Завершён"}</>
      ) : (
        m.expiresAt && <> · До {pollTime(m.expiresAt)}</>
      )}
    </div>
  );
}

function Results({ message }: { message: Msg }) {
  useSyncExternalStore(subscribe, snapshot);
  const m = c.messages.find((x) => x.seq === message.seq) ?? message;
  const closed = useClosed(m);
  if (m.deleted || !m.options || !c.chat(m.room))
    return <h2>Опрос недоступен</h2>;
  return (
    <div className="results">
      <h2>Результаты</h2>
      <strong>{m.text}</strong>
      <PollMeta m={m} closed={closed} />
      <p>Проголосовали · {people(m)}</p>
      {m.options.map((option: string, i: number) => (
        <section key={i}>
          <div className="sectionLabel">
            <span>{option}</span>
            <small>
              {m.counts?.[i] || 0} · {percent(m, i)}%
            </small>
          </div>
          <div className="meter">
            <i style={{ width: percent(m, i) + "%" }} />
          </div>
          {!m.anonymous &&
            m.voters?.[i]?.map((uid: string) => {
              const u = c.user(uid);
              return (
                <div key={uid} className="pollVoter">
                  {u.avatar ? (
                    <img src={u.avatar} alt="" />
                  ) : (
                    <span>{u.name.slice(0, 1).toUpperCase()}</span>
                  )}
                  {uid === c.me ? "Вы" : u.name}
                  {u.nick && <small>@{u.nick}</small>}
                </div>
              );
            })}
        </section>
      ))}
    </div>
  );
}

export function Poll({ m, show }: { m: Msg; show: (n: ReactNode) => void }) {
  const closed = useClosed(m),
    room = c.chat(m.room);
  const mine: number[] = m.myVotes ?? [],
    current = mine.join(",");
  const [draft, setDraft] = useState<number[]>(mine),
    [pending, setPending] = useState(false),
    [confirm, setConfirm] = useState(false);
  useEffect(() => {
    setDraft(mine);
  }, [current]);
  const allowed = !closed && (!mine.length || m.canChange !== false);
  const canStop =
    !closed &&
    (m.uid === c.me || (room?.kind === "group" && room.role === "admin"));
  const send = async (indices: number[]) => {
    if (!allowed || pending) return;
    setPending(true);
    await c.action("vote", { room: m.room, seq: m.seq, indices });
    setPending(false);
  };
  const stop = async () => {
    setPending(true);
    await c.action("stopPoll", { room: m.room, seq: m.seq });
    setPending(false);
    setConfirm(false);
  };
  return (
    <div className="poll">
      <strong className="body">{m.text}</strong>
      <PollMeta m={m} closed={closed} />
      {!closed && m.canChange === false && (
        <small>
          {mine.length ? "Голос принят" : "Ответ нельзя будет изменить"}
        </small>
      )}
      {m.options.map((x: string, i: number) => {
        const selected = (allowed ? draft : mine).includes(i),
          next = selected
            ? draft.filter((j) => j !== i)
            : [...draft, i].sort((a, b) => a - b);
        const Mark = selected ? Check : m.multiple ? Square : Circle;
        return (
          <button
            className="answer"
            key={i}
            aria-pressed={selected}
            disabled={!allowed || pending}
            onClick={() => setDraft(m.multiple ? next : selected ? [] : [i])}
          >
            <i style={{ width: percent(m, i) + "%" }} />
            <Mark size={17} />
            <span>{x}</span>
            <small>{percent(m, i)}%</small>
          </button>
        );
      })}
      {allowed && draft.join(",") !== current && (
        <div className="voteActions">
          <button
            className="voteNow"
            disabled={pending}
            onClick={() => send(draft)}
          >
            <CheckCheck size={16} />
            {!draft.length
              ? "Отозвать голос"
              : mine.length
                ? "Изменить ответ"
                : "Проголосовать"}
          </button>
          <button onClick={() => setDraft(mine)}>Отмена</button>
        </div>
      )}
      <div className="pollBottom">
        <button onClick={() => show(<Results message={m} />)}>
          <ChartNoAxesColumn size={16} />
          Результаты · {people(m)}
        </button>
        {canStop && !confirm && (
          <button onClick={() => setConfirm(true)}>Завершить</button>
        )}
      </div>
      {canStop && confirm && (
        <div className="confirmStop">
          Завершить опрос для всех?
          <div className="voteActions">
            <button className="danger" disabled={pending} onClick={stop}>
              Завершить опрос
            </button>
            <button onClick={() => setConfirm(false)}>Отмена</button>
          </div>
        </div>
      )}
    </div>
  );
}
