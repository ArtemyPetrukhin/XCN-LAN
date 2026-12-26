import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  FileText,
  Download,
  ChevronUp,
  ChevronDown,
  Copy,
  Check,
  Search,
  X,
  Minus,
  Plus,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Reply,
  Quote,
  MessageSquareText,
} from "lucide-react";
import { client as c, fileURL, type Msg } from "./client";
import "./documentReader.css";
import { useViewerBack } from "./viewer";

export const maxDocumentBytes = 2 * 1024 * 1024;
export const isDocumentName = (name: string) =>
  /\.(txt|md|markdown|csv|log|srt|json)$/i.test(name);
export function readableDocument(m: Msg) {
  return (
    m.size > 0 &&
    m.size <= maxDocumentBytes &&
    isDocumentName(m.filename) &&
    !/^(audio|image|video)\//i.test(m.mime || "")
  );
}
export function DocumentCard({
  item,
  open,
  size,
}: {
  item: Msg;
  open: () => void;
  size: string;
}) {
  return (
    <div className="file textFile">
      <button
        className="readFile"
        aria-label={"Читать · " + item.filename}
        onClick={open}
      >
        <FileText size={22} aria-hidden />
        <span>
          <strong>{item.filename}</strong>
          <small>Читать · {size}</small>
        </span>
      </button>
      <a
        download
        href={fileURL(item.file)}
        aria-label={"Скачать · " + item.filename}
        title="Скачать оригинал"
      >
        <Download size={18} />
      </a>
    </div>
  );
}

type Loaded = {
  text: string;
  encoding: string;
  lines: number;
  parts: number[];
};
// Keep even very long lines and files with hundreds of thousands of line
// breaks within the layout engine's limits. Search and copy use the full text.
function paginate(text: string) {
  const parts = [0];
  let lines = 1,
    previous = 0,
    line = 1,
    paragraph = 0,
    word = 0;
  const segmenter =
    typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    if (n < 9 || n === 11 || (n > 13 && n < 32) || n === 127)
      throw new Error("Неподдерживаемый формат");
    if (n === 10 || n === 13) {
      if (n === 13 && text.charCodeAt(i + 1) === 10) i++;
      lines++;
      paragraph = i + 1;
    } else if (n === 32 || n === 9) word = i + 1;
    const end = i + 1;
    if (end >= text.length || (end - previous < 48000 && lines - line < 1500))
      continue;
    let cut =
      paragraph > end - 12000 && paragraph > previous
        ? paragraph
        : word > end - 3000 && word > previous
          ? word
          : end;
    if (cut === end && cut !== paragraph && cut !== word) {
      const offset = Math.max(0, cut - 128);
      const cluster = segmenter
        ?.segment(text.slice(offset, cut + 128))
        .containing(cut - offset);
      if (cluster) cut = offset + cluster.index;
      if (/[\ud800-\udbff]/.test(text[cut - 1])) cut--;
    }
    parts.push(cut);
    previous = cut;
    line = lines;
  }
  return { lines, parts };
}
function decode(raw: Uint8Array, legacy = false): Loaded {
  let encoding = legacy ? "windows-1251" : "UTF-8";
  if (!legacy && raw[0] === 255 && raw[1] === 254) encoding = "UTF-16LE";
  if (!legacy && raw[0] === 254 && raw[1] === 255) encoding = "UTF-16BE";
  const text = new TextDecoder(encoding, { fatal: true }).decode(raw);
  return { text, encoding, ...paginate(text) };
}
function matches(text: string, query: string) {
  if (!query) return [];
  const pattern = new RegExp(
    query.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&"),
    "giu",
  );
  const hits: number[] = [];
  for (let hit; (hit = pattern.exec(text)); ) {
    hits.push(hit.index);
    if (hits.length > 10000) break;
  }
  return hits;
}
async function copyText(text: string, holder: HTMLDialogElement) {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  const el = document.createElement("textarea");
  const active = document.activeElement;
  el.readOnly = true;
  el.className = "readerClipboard";
  el.value = text;
  // Elements outside a modal dialog are inert.
  holder.append(el);
  el.focus({ preventScroll: true });
  el.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {}
  el.remove();
  if (active instanceof HTMLElement) active.focus({ preventScroll: true });
  return ok;
}

export interface ReadingMessage {
  title: string;
  info: string;
  initialQuery: string;
  updated: boolean;
  reply?: (quote?: string) => void;
  pick?: () => void;
  render: (start: number, length: number) => React.ReactNode;
}

export function DocumentReader({
  item,
  close,
  message,
}: {
  item: Msg;
  close: () => void;
  message?: ReadingMessage;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    page = useRef<HTMLDivElement>(null),
    field = useRef<HTMLInputElement>(null);
  const [fileData, setData] = useState<Loaded>();
  const local = !!message;
  const data = useMemo(
    () =>
      local
        ? { text: item.text, parts: [0], lines: 1, encoding: "" }
        : fileData,
    [local, item.text, fileData],
  );
  const [error, setError] = useState("");
  const [legacy, setLegacy] = useState<Uint8Array>();
  const [retry, load] = useState(0);
  const [query, search] = useState(() => message?.initialQuery ?? "");
  const [cursor, move] = useState(0);
  const [zoom, setZoom] = useState(17);
  const [part, showPart] = useState(0);
  const [copied, feedback] = useState("");
  const [selected, select] = useState("");
  const selectedCount = Array.from(selected).length;
  const text = data?.text ?? "";
  const hits = useMemo(() => matches(text, query), [text, query]);
  const count = Math.min(hits.length, 10000);
  const index = count ? cursor % count : 0,
    start = hits[index] ?? -1;
  const step = (d: number) => {
    if (count) move((index + d + count) % count);
  };
  const first = data?.parts[part] ?? 0;
  const limit = data?.parts[part + 1] ?? text.length;
  const mark = start >= first && start < limit;
  const last = mark ? Math.max(limit, start + query.length) : limit;
  useLayoutEffect(() => {
    if (start >= 0 && data) {
      const next = data.parts.findIndex((offset) => offset > start);
      showPart(next < 0 ? data.parts.length - 1 : next - 1);
    }
  }, [start, data, query]);
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = 0;
  }, [part]);
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    d.focus({ preventScroll: true });
    return () => d.close();
  }, []);
  useViewerBack(close);
  useLayoutEffect(() => {
    if (!local) return;
    select("");
    feedback("");
    const selection = () => {
      const sel = window.getSelection();
      const content = page.current?.querySelector(".readerContent");
      const range =
        sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      const snippet =
        range && content?.contains(range.commonAncestorContainer)
          ? range.toString()
          : "";
      select(snippet.trim() && text.includes(snippet) ? snippet : "");
    };
    document.addEventListener("selectionchange", selection);
    return () => document.removeEventListener("selectionchange", selection);
  }, [local, text]);
  useEffect(() => {
    if (local) return;
    const ac = new AbortController();
    let limitReached = false;
    const timer = window.setTimeout(() => {
      limitReached = true;
      ac.abort();
    }, 20000);
    const device = c.device;
    (async () => {
      try {
        const response = await fetch(fileURL(item.file), {
          signal: ac.signal,
          cache: "no-store",
        });
        if (ac.signal.aborted || device !== c.device) return;
        if (response.status === 401) {
          c.exit(response.headers.get("X-XCN-Session") === "changed");
          return;
        }
        if (response.status === 403 || response.status === 404) {
          setError("Доступ к файлу закрыт");
          return;
        }
        if (!response.ok) throw new Error("Ошибка загрузки");
        const length = response.headers.get("Content-Length");
        if (length && Number(length) !== item.size) {
          ac.abort();
          setError("Размер файла изменился");
          return;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (ac.signal.aborted || device !== c.device) return;
        if (
          bytes.byteLength !== item.size ||
          bytes.byteLength > maxDocumentBytes
        ) {
          setError("Размер файла изменился");
          return;
        }
        try {
          setData(decode(bytes));
        } catch {
          if (
            !bytes.some(
              (n) => n < 9 || n === 11 || (n > 13 && n < 32) || n === 127,
            )
          )
            setLegacy(bytes);
          setError("Не удалось распознать текст");
        }
      } catch {
        if (limitReached || !ac.signal.aborted)
          setError("Не удалось загрузить файл");
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [item, retry, local]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => feedback(""), 2400);
    return () => clearTimeout(t);
  }, [copied]);
  useLayoutEffect(() => {
    const area = page.current;
    const hit = area?.querySelector("mark");
    if (!area || !hit) return;
    const reveal = () =>
      hit.scrollIntoView({ block: "center", inline: "nearest" });
    reveal();
    const resize = new ResizeObserver(() => {
      const frame = area.getBoundingClientRect(),
        box = hit.getBoundingClientRect();
      if (box.top < frame.top || box.bottom > frame.bottom) reveal();
    });
    resize.observe(area);
    return () => resize.disconnect();
  }, [start, text, zoom, query, part]);
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (e.isComposing) return;
      e.stopPropagation();
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && e.code === "KeyF") {
        e.preventDefault();
        field.current?.focus();
        field.current?.select();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (query) {
          search("");
          move(0);
        } else close();
      } else if (
        (e.key === "Enter" && document.activeElement === field.current) ||
        (cmd && e.code === "KeyG")
      ) {
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      } else if (cmd && ["Equal", "Minus", "Digit0"].includes(e.code)) {
        e.preventDefault();
        setZoom(
          e.code === "Digit0"
            ? 17
            : Math.max(13, Math.min(27, zoom + (e.code === "Equal" ? 2 : -2))),
        );
      }
    }
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  });
  const status = query
    ? count
      ? index + 1 + " / " + count + (hits.length > 10000 ? "+" : "")
      : "Нет совпадений"
    : "";
  return (
    <dialog
      ref={dialog}
      className={"documentReader" + (message ? " messageReader" : "")}
      aria-label={"Чтение · " + (message?.title ?? item.filename)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="readerPanel">
        <div className="readerHead">
          {message ? (
            <MessageSquareText size={24} className="readerSymbol" aria-hidden />
          ) : (
            <FileText size={24} className="readerSymbol" aria-hidden />
          )}
          <div>
            <strong title={message?.title ?? item.filename}>
              {message?.title ?? item.filename}
            </strong>
            <small aria-live="polite">
              {message
                ? message.info + (message.updated ? " · Изменено" : "")
                : data
                  ? data.encoding + " · Строк " + data.lines
                  : "Документ"}
            </small>
          </div>
          {message ? (
            message.pick && (
              <button
                aria-label="Выбрать цитату"
                title="Выбрать цитату"
                onClick={message.pick}
              >
                <Quote size={19} />
              </button>
            )
          ) : (
            <a
              aria-label="Скачать оригинал"
              title="Скачать оригинал"
              download
              href={fileURL(item.file)}
            >
              <Download size={19} />
            </a>
          )}
          <button
            aria-label={message ? "Закрыть сообщение" : "Закрыть документ"}
            title="Закрыть"
            onClick={close}
          >
            <X size={22} />
          </button>
        </div>
        {data && (
          <div className="readerFind">
            <Search size={17} aria-hidden />
            <input
              aria-label="Найти в тексте"
              placeholder="Найти в тексте"
              maxLength={256}
              ref={field}
              value={query}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                search(e.target.value);
                move(0);
              }}
            />
            {query && (
              <button
                className="readerClear"
                aria-label="Очистить поиск"
                onClick={() => {
                  search("");
                  move(0);
                  field.current?.focus();
                }}
              >
                <X size={16} />
              </button>
            )}
            <span role="status">{status}</span>
            <button
              aria-label="Предыдущее совпадение"
              disabled={!count}
              onClick={() => step(-1)}
            >
              <ChevronUp size={19} />
            </button>
            <button
              aria-label="Следующее совпадение"
              disabled={!count}
              onClick={() => step(1)}
            >
              <ChevronDown size={19} />
            </button>
          </div>
        )}
        {data ? (
          <div
            className="readerPage scroll"
            ref={page}
            tabIndex={0}
            aria-label={message ? "Текст сообщения" : "Текст документа"}
          >
            <div
              className="readerContent"
              style={{ fontSize: zoom }}
              dir="auto"
            >
              {message ? (
                message.render(start, query.length)
              ) : mark ? (
                <>
                  {text.slice(first, start)}
                  <mark>{text.slice(start, start + query.length)}</mark>
                  {text.slice(start + query.length, last)}
                </>
              ) : (
                text.slice(first, last)
              )}
            </div>
          </div>
        ) : (
          <div className="readerState" role="status">
            <FileText size={36} aria-hidden />
            <strong>{error || "Загрузка…"}</strong>
            {error && (
              <button
                onClick={() => {
                  setError("");
                  setLegacy(undefined);
                  load((n) => n + 1);
                }}
              >
                <RefreshCw size={16} />
                Повторить
              </button>
            )}
            {legacy && (
              <button
                onClick={() => {
                  try {
                    setData(decode(legacy, true));
                    setError("");
                  } catch {
                    setLegacy(undefined);
                    setError("Не удалось распознать текст");
                  }
                }}
              >
                Прочитать как Windows-1251
              </button>
            )}
          </div>
        )}
        {data && (
          <div className="readerFooter">
            <button
              aria-label="Уменьшить шрифт"
              disabled={zoom <= 13}
              onClick={() => setZoom(zoom - 2)}
            >
              <Minus size={17} />
            </button>
            <button
              aria-label="Сбросить размер шрифта"
              onClick={() => setZoom(17)}
            >
              {zoom}
            </button>
            <button
              aria-label="Увеличить шрифт"
              disabled={zoom >= 27}
              onClick={() => setZoom(zoom + 2)}
            >
              <Plus size={17} />
            </button>
            {data.parts.length > 1 && (
              <div className="readerParts">
                <button
                  aria-label="Предыдущая часть"
                  disabled={!part}
                  onClick={() => showPart(part - 1)}
                >
                  <ChevronLeft size={18} />
                </button>
                <span
                  aria-live="polite"
                  aria-label={
                    "Часть " + (part + 1) + " из " + data.parts.length
                  }
                >
                  {part + 1} / {data.parts.length}
                </span>
                <button
                  aria-label="Следующая часть"
                  disabled={part + 1 >= data.parts.length}
                  onClick={() => showPart(part + 1)}
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            )}
            <button
              className="copyFile"
              aria-label="Копировать весь текст"
              onClick={async () => {
                if (!dialog.current) return;
                const ok = await copyText(text, dialog.current);
                feedback(ok ? "Скопировано" : "Выделите текст");
              }}
            >
              {copied === "Скопировано" ? (
                <Check size={17} />
              ) : (
                <Copy size={17} />
              )}
              <span aria-live="polite">{copied || "Копировать"}</span>
            </button>
            {message?.reply && (
              <button
                className="readerReply"
                disabled={selectedCount > 500}
                title={
                  selectedCount > 500
                    ? "Выделите до 500 знаков"
                    : selected
                      ? "Цитировать выделенное"
                      : "Ответить"
                }
                aria-label={
                  selectedCount > 500
                    ? "Выделите до 500 знаков"
                    : selected
                      ? "Цитировать выделенное"
                      : "Ответить"
                }
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => message.reply?.(selected || undefined)}
              >
                {selected ? <Quote size={16} /> : <Reply size={17} />}
                <span>
                  {selectedCount > 500
                    ? selectedCount + " / 500"
                    : selected
                      ? "Цитировать"
                      : "Ответить"}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
