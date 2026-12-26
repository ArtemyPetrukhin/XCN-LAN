import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  FileText,
  Paperclip,
  Send,
  Trash2,
} from "lucide-react";
import { messageBody, symbolCount, textLimit } from "./messageText";
import { maxBatch } from "./uploads";
import "./attachmentReview.css";

function size(bytes: number) {
  const units = ["Б", "КБ", "МБ", "ГБ"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return (
    bytes.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + " " + units[i]
  );
}
function fileProblem(file: File) {
  if (!file.size) return "Пустой файл";
  if (file.size > 50 * 1024 * 1024) return "Больше 50 МБ";
  return "";
}
function Thumb({ file }: { file: File }) {
  const [url, set] = useState("");
  useEffect(() => {
    if (
      !/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(file.type) ||
      fileProblem(file)
    )
      return;
    const object = URL.createObjectURL(file);
    set(object);
    return () => URL.revokeObjectURL(object);
  }, [file]);
  return (
    <span className="batchThumb" aria-hidden>
      {url ? (
        <img loading="lazy" src={url} alt="" onError={() => set("")} />
      ) : (
        <FileText size={18} />
      )}
    </span>
  );
}
type Props = {
  files: File[];
  title: string;
  draft: string;
  replying: boolean;
  commit: (files: File[], caption: string) => boolean;
  close: () => void;
};
export function AttachmentReview({
  files,
  title,
  draft,
  replying,
  commit,
  close,
}: Props) {
  const [list, set] = useState(() => files.map((file, id) => ({ file, id })));
  const [caption, write] = useState(draft);
  const [failure, report] = useState("");
  const total = list.reduce((sum, { file }) => sum + file.size, 0);
  const problem =
    list.length > maxBatch
      ? "Оставьте до 10 файлов за одну отправку."
      : list.some(({ file }) => fileProblem(file))
        ? "Уберите пустые файлы и файлы больше 50 МБ."
        : symbolCount(messageBody(caption)) > textLimit
          ? "Сократите подпись до 12 000 символов."
          : "";
  function move(index: number, offset: number) {
    const copy = list.slice();
    const [item] = copy.splice(index, 1);
    copy.splice(index + offset, 0, item);
    set(copy);
    requestAnimationFrame(() =>
      document
        .getElementById("attachment-" + item.id)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  function send() {
    if (problem || !list.length) return;
    if (
      commit(
        list.map(({ file }) => file),
        caption,
      )
    )
      close();
    else report("Чат изменился. Выберите файлы заново.");
  }
  return (
    <section className="batchEditor" aria-label="Перед отправкой">
      <header>
        <span>
          <Paperclip size={20} />
        </span>
        <div>
          <h2>Вложения · {list.length}</h2>
          <p title={title}>{title}</p>
        </div>
      </header>
      <ol className="batchItems scroll" aria-label="Порядок отправки">
        {list.map(({ file, id }, index) => (
          <li key={id} id={"attachment-" + id}>
            <Thumb file={file} />
            <div>
              <strong dir="auto" title={file.name}>
                {file.name}
              </strong>
              <small className={fileProblem(file) ? "danger" : ""}>
                {fileProblem(file) || size(file.size)}
              </small>
            </div>
            <button
              title="Выше"
              aria-label={"Выше · " + file.name}
              disabled={!index}
              onClick={() => move(index, -1)}
            >
              <ArrowUp size={17} />
            </button>
            <button
              title="Ниже"
              aria-label={"Ниже · " + file.name}
              disabled={index === list.length - 1}
              onClick={() => move(index, 1)}
            >
              <ArrowDown size={17} />
            </button>
            <button
              title="Убрать"
              aria-label={"Убрать · " + file.name}
              onClick={() =>
                list.length > 1 ? set(list.filter((f) => f.id !== id)) : close()
              }
            >
              <Trash2 size={16} />
            </button>
          </li>
        ))}
      </ol>
      <textarea
        aria-label="Подпись к первому файлу"
        placeholder="Подпись к первому файлу"
        rows={2}
        value={caption}
        onChange={(e) => write(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            (e.metaKey || e.ctrlKey) &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            e.stopPropagation();
            send();
          }
        }}
      />
      {problem || failure ? (
        <p role="alert" className="danger">
          {problem || failure}
        </p>
      ) : (
        <p>
          Файлы придут по очереди.
          {replying ? " Цитата и подпись будут у первого файла." : ""}
        </p>
      )}
      <button
        className="primary"
        disabled={!!problem || !!failure}
        onClick={send}
      >
        <Send size={17} />
        Отправить · {size(total)}
      </button>
    </section>
  );
}
