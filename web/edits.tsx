import {
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { client, type Msg } from "./client";
import { messageBody, symbolCount, textLimit } from "./messageText";
import "./edits.css";

export function useMessageEdit(
  key: string,
  input: RefObject<HTMLTextAreaElement | null>,
) {
  const edits = client.edits;
  const state = useSyncExternalStore(edits.subscribe, () => edits.get(key));

  function begin(message: Msg) {
    edits.set(key, { message, text: message.text || "" });
  }

  function change(text: string) {
    const current = edits.get(key);
    if (current) edits.set(key, { ...current, text });
  }

  function end() {
    edits.set(key);
  }

  async function save(text: string, baseText = state?.message.text || "") {
    const body = messageBody(text);
    if (
      !state ||
      edits.get(key) !== state ||
      state.request ||
      (!body &&
        !(state.message.file && (baseText || state.message.text)))
    )
      return;
    const { message } = state;
    if (symbolCount(body) > (message.tasks ? 120 : textLimit)) {
      edits.set(key, {
        ...state,
        issue: message.tasks ? "Сократите заголовок до 120 символов" : "Сократите текст до 12 000 символов",
      });
      return;
    }
    const request = Symbol();
    const base = { ...message, text: baseText };
    edits.set(key, { message: base, text, request });
    try {
      await client.api("edit", {
        room: message.room,
        seq: message.seq,
        text: body,
        baseText,
      });
      void client.sync();
      const current = edits.get(key);
      if (current?.request !== request) return;
      if (current.text !== text) {
        // The user kept typing while the server acknowledged a previous edit.
        edits.set(key, {
          message: { ...message, text: text.trim() },
          text: current.text,
        });
      } else {
        end();
      }
      input.current?.focus();
    } catch (error: any) {
      const current = edits.get(key);
      if (current?.request !== request) return;
      if (error.code === 409 && typeof error.currentText === "string") {
        edits.set(key, {
          message: base,
          text: current.text,
          conflict: error.currentText,
        });
        void client.sync();
      } else {
        edits.set(key, {
          message: base,
          text: current.text,
          issue: error.code
            ? error.message
            : "Нет связи. Повторите сохранение.",
        });
      }
    }
  }

  return { ...state, saving: !!state?.request, begin, change, end, save };
}

// Trim the common start and end by whole words. This stays linear even on
// two unrelated 12,000-character texts, and keeps composed emoji intact.
function fragments(current: string, mine: string) {
  const words =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter("ru", { granularity: "word" })
      : undefined;
  const split = (s: string) =>
    words ? Array.from(words.segment(s), (x) => x.segment) : s.split(/(\s+)/u);
  const a = split(current),
    b = split(mine);
  const n = Math.min(a.length, b.length);
  let start = 0,
    end = 0;
  while (start < n && a[start] === b[start]) start++;
  while (start + end < n && a[a.length - 1 - end] === b[b.length - 1 - end])
    end++;
  return [a, b].map((parts) => [
    parts.slice(0, start).join(""),
    parts.slice(start, parts.length - end).join(""),
    parts.slice(parts.length - end).join(""),
  ]);
}

function Version({ parts }: { parts: string[] }) {
  const section = useRef<HTMLDivElement>(null);
  const [before, changed, after] = parts;
  useLayoutEffect(() => {
    const el = section.current,
      mark = el?.querySelector("mark");
    if (el && mark)
      el.scrollTop = Math.max(0, mark.offsetTop - el.clientHeight * 0.32);
  }, [before, changed, after]);
  return (
    <div ref={section} tabIndex={0}>
      {before || after ? (
        <>
          {before}
          <mark>{changed}</mark>
          {after}
        </>
      ) : (
        changed || "Без подписи"
      )}
    </div>
  );
}

export function EditComparison({
  current,
  mine,
  caption,
  keepCurrent,
  saveMine,
}: {
  current: string;
  mine: string;
  caption: boolean;
  keepCurrent: () => void;
  saveMine: () => void;
}) {
  const [saved, local] = fragments(current, mine.trim());
  return (
    <section className="editComparison">
      <h2>Две версии сообщения</h2>
      <p>
        Во время правки текст изменился на другом устройстве. Выберите, какой
        вариант останется в чате.
      </p>
      <h3>Сейчас в чате</h3>
      <Version parts={saved} />
      <h3>Ваш вариант</h3>
      <Version parts={local} />
      <button
        className="primary"
        disabled={!caption && !mine.trim()}
        onClick={saveMine}
      >
        {caption && !mine.trim() ? "Убрать подпись" : "Сохранить мой вариант"}
      </button>
      <button className="secondary" onClick={keepCurrent}>
        Оставить как в чате
      </button>
    </section>
  );
}
