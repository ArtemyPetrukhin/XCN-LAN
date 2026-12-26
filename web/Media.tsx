import { stamp } from "./chatTime";
import {
  useClipDuration,
  rememberDuration,
  clearDurations,
} from "./clipDuration";
import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  Download,
  X,
  Play,
  Pause,
  File,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCw,
  RotateCcw,
  ArrowUpRight,
} from "lucide-react";
import {
  client as c,
  fileURL,
  type Msg,
  say,
  subscribe,
  snapshot,
} from "./client";
import "./media.css";
import { useViewerBack } from "./viewer";
import {
  DocumentCard,
  DocumentReader,
  readableDocument,
  isDocumentName,
  maxDocumentBytes,
} from "./DocumentReader";

const seconds = (time: number) => {
  const n = Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0;
  return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
};
const clamp = (n: number, l: number, h: number) => Math.min(h, Math.max(l, n));
const shortDate = (m: Msg) => stamp(m.time).compact;
const account = (m: Msg) => c.user(m.uid)?.name || "Участник";
const size = (m: Msg) =>
  m.size > 1048576
    ? (m.size / 1048576).toFixed(1) + " МБ"
    : Math.ceil(m.size / 1024) + " КБ";
const fileIcon = (m: Msg) => (
  <a className="file" download href={fileURL(m.file)}>
    <File size={19} />
    <span>
      {m.filename}
      <small>
        {size(m)}
        {isDocumentName(m.filename) && m.size > maxDocumentBytes
          ? " · Просмотр до 2 МБ"
          : ""}
      </small>
    </span>
    <Download size={17} />
  </a>
);

// A single playhead stays alive as the user moves between rooms or opens a gallery.
const audio = new Audio();
audio.preload = "metadata";
let current: Msg | undefined,
  rate = 1,
  pending: number | undefined;
let version = 0,
  peaks: number[] = [],
  waveAbort: AbortController | undefined;
let viewed: Msg | undefined;
const listeners = new Set<() => void>();
const invalidate = () => {
  version++;
  listeners.forEach((f) => f());
};
const listen = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
// Inactive rows do not depend on timeupdate or seeking events.
const useMedia = (file?: string) =>
  useSyncExternalStore(listen, () =>
    !file || current?.file === file ? version : -rate,
  );
export function pausePlayback(except?: HTMLMediaElement) {
  if (audio !== except) audio.pause();
  document.querySelectorAll("video, audio").forEach((el) => {
    if (el instanceof HTMLMediaElement && el !== except) el.pause();
  });
}
function release() {
  current = undefined;
  waveAbort?.abort();
  pending = undefined;
  peaks = [];
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  invalidate();
}
async function analyze(item: Msg) {
  if (
    item.size > 10 * 1024 * 1024 ||
    !Number.isFinite(audio.duration) ||
    audio.duration > 600 ||
    !window.OfflineAudioContext
  )
    return;
  waveAbort?.abort();
  const ctrl = (waveAbort = new AbortController());
  try {
    const r = await fetch(fileURL(item.file, true), { signal: ctrl.signal });
    if (!r.ok) return;
    const buffer = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(
      await r.arrayBuffer(),
    );
    if (ctrl.signal.aborted || current?.file !== item.file) return;
    const x = buffer.getChannelData(0);
    const a = Array.from({ length: 60 }, (_, i) => {
      const end = Math.floor(((i + 1) * x.length) / 60);
      let peak = 0;
      for (let j = Math.floor((i * x.length) / 60); j < end; j += 2)
        peak = Math.max(peak, Math.abs(x[j]));
      return Math.sqrt(peak);
    });
    const max = Math.max(...a, 0.001);
    peaks = a.map((v) => v / max);
    invalidate();
  } catch {
    /* The seek bar remains usable when waveform decoding isn't supported. */
  }
}
const knownDuration = () =>
  Number.isFinite(audio.duration) && audio.duration > 0;
audio.onloadedmetadata = () => {
  if (!current) return;
  rememberDuration(audio.getAttribute("src"), audio.duration);
  if (knownDuration() && pending !== undefined) {
    audio.currentTime = pending * audio.duration;
    pending = undefined;
  }
  void analyze(current);
  invalidate();
};
audio.ondurationchange = () => {
  if (current && pending !== undefined && knownDuration()) {
    audio.currentTime = pending * audio.duration;
    pending = undefined;
  }
  invalidate();
};
audio.onerror = () => {
  if (current && audio.getAttribute("src")) {
    say("Этот формат аудио недоступен в браузере. Можно скачать оригинал.");
    release();
  }
};
for (const event of [
  "pause",
  "play",
  "playing",
  "timeupdate",
  "seeking",
  "seeked",
  "ended",
  "waiting",
])
  audio.addEventListener(event, invalidate);
function play(m: Msg, fraction?: number) {
  if (current?.file !== m.file) {
    waveAbort?.abort();
    peaks = [];
    pending = fraction;
    current = m;
    audio.src = fileURL(m.file, true);
    audio.playbackRate = rate;
  } else if (fraction !== undefined) {
    if (knownDuration()) audio.currentTime = fraction * audio.duration;
    else pending = fraction;
    invalidate();
    return;
  } else if (!audio.paused) {
    audio.pause();
    return;
  }
  if (audio.ended) audio.currentTime = 0;
  pausePlayback(audio);
  audio.play().catch((e) => {
    if (current?.file === m.file && e.name !== "AbortError")
      say(
        "Не удалось воспроизвести. Попробуйте ещё раз или скачайте оригинал.",
      );
  });
  invalidate();
}
function Skip({ seconds: delta }: { seconds: -10 | 10 }) {
  const Icon = delta > 0 ? RotateCw : RotateCcw;
  const label = delta > 0 ? "Вперёд на 10 секунд" : "Назад на 10 секунд";
  return (
    <button
      className="voiceSkip"
      title={label}
      aria-label={label}
      onClick={() => {
        if (current && knownDuration())
          play(
            current,
            clamp((audio.currentTime + delta) / audio.duration, 0, 1),
          );
      }}
    >
      <Icon size={21} aria-hidden />
      <span aria-hidden>10</span>
    </button>
  );
}
type PlaybackLink = { reveal?: (recording: Msg) => void };
function AudioCard({ m, reveal }: { m: Msg } & PlaybackLink) {
  const compact = !!reveal;
  useMedia(m.file);
  const active = current?.file === m.file,
    running = active && !audio.paused;
  const [card, duration] = useClipDuration(
    fileURL(m.file, true),
    !compact && !active,
  );
  const real = active && knownDuration() ? audio.duration : duration;
  const t = active ? audio.currentTime : 0;
  const fraction =
    active && pending !== undefined
      ? pending
      : real
        ? clamp(t / real, 0, 1)
        : 0;
  const hasWave = active && !!peaks.length;
  const skip = compact && real > 10;
  const room = compact
    ? m.room === c.me
      ? "Избранное"
      : c.title(c.chat(m.room))
    : "";
  const from = compact ? (m.uid === c.me ? "Вы" : account(m)) : "";
  const caption =
    from === room ? from : [from, room].filter(Boolean).join(" · ");
  return (
    <div
      ref={card}
      className={"voiceCard" + (compact ? " miniVoice" : "")}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        className="playVoice"
        onClick={() => play(m)}
        aria-label={running ? "Пауза" : "Воспроизвести"}
      >
        {running ? (
          <Pause size={18} fill="currentColor" />
        ) : (
          <Play size={18} fill="currentColor" />
        )}
      </button>
      {skip && <Skip seconds={-10} />}
      <div className="voiceCenter">
        <div
          className="voiceSeek"
          style={{ "--played": fraction * 100 + "%" } as React.CSSProperties}
        >
          {hasWave ? (
            peaks.map((n, i) => (
              <i
                key={i}
                style={{
                  height: Math.max(3, n * 26),
                  opacity: i / peaks.length < fraction ? 1 : 0.36,
                }}
              />
            ))
          ) : (
            <div className="voiceProgress" />
          )}
          <input
            type="range"
            aria-label="Перемотка аудио"
            min={0}
            max={1000}
            value={Math.round(fraction * 1000)}
            onChange={(e) => play(m, +e.target.value / 1000)}
            aria-valuetext={seconds(t) + " из " + seconds(real)}
          />
        </div>
        <div className="voiceInfo">
          {reveal && (
            <button
              className="voiceSource"
              title={caption}
              aria-label={"К записи · " + caption}
              disabled={!c.aroundAPI || !c.connected}
              onClick={() => reveal(m)}
            >
              <span>
                {from}
                {room && from !== room && (
                  <span className="voiceSourceRoom"> · {room}</span>
                )}
              </span>
              <ArrowUpRight size={12} aria-hidden />
            </button>
          )}
          <span>
            {active ? seconds(t) + (real ? " / " : "") : ""}
            {real ? seconds(real) : !active ? size(m) : ""}
          </span>
          {!compact && <small>{m.filename}</small>}
        </div>
      </div>
      {skip && <Skip seconds={10} />}
      <button
        className="voiceSpeed"
        aria-label={"Скорость " + rate + "×"}
        onClick={() => {
          rate = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
          audio.playbackRate = rate;
          invalidate();
        }}
      >
        {rate}×
      </button>
      {compact ? (
        <button
          className="voiceDownload"
          aria-label="Остановить аудио"
          onClick={release}
        >
          <X size={17} />
        </button>
      ) : (
        <a
          className="voiceDownload"
          aria-label="Скачать аудио"
          download
          href={fileURL(m.file)}
        >
          <Download size={16} />
        </a>
      )}
    </div>
  );
}
const show = (m?: Msg) => {
  viewed = m;
  invalidate();
};
export function Attachment({ m }: { m: Msg }) {
  let url = fileURL(m.file, true);
  return (
    <div className="attachment">
      {m.mime?.startsWith("image/") ? (
        <button
          className="photo"
          aria-label={"Открыть фото · " + m.filename}
          onClick={() => show(m)}
        >
          <img
            loading="lazy"
            decoding="async"
            src={url + "&thumb"}
            alt={m.filename}
          />
        </button>
      ) : m.mime?.startsWith("audio/") ? (
        <AudioCard m={m} />
      ) : readableDocument(m) ? (
        <DocumentCard item={m} open={() => show(m)} size={size(m)} />
      ) : (
        <>
          {m.mime?.startsWith("video/") && (
            <video
              controls
              playsInline
              preload="metadata"
              src={url}
              onPlay={(e) => pausePlayback(e.currentTarget)}
            />
          )}
          {fileIcon(m)}
        </>
      )}
    </div>
  );
}
async function fetchItems(
  room: string,
  filter: string,
  before = 0,
): Promise<Msg[]> {
  return (await c.api("media", { room, filter, before })).messages;
}
const filters = [
  ["photo", "Фото"],
  ["video", "Видео"],
  ["audio", "Аудио"],
  ["file", "Файлы"],
];
export function Media({ room }: { room: string }) {
  useSyncExternalStore(subscribe, snapshot);
  const hidden = new Set(c.messages.filter((m) => m.deleted).map((m) => m.seq));
  const [filter, F] = useState("photo");
  const [list, L] = useState<Msg[]>([]),
    [state, S] = useState("busy"),
    [before, B] = useState(0),
    [reload, R] = useState(0);
  useEffect(() => {
    let live = true;
    S("busy");
    fetchItems(room, filter, before)
      .then((result) => {
        if (!live) return;
        L((prev) => (before ? [...prev, ...result] : result));
        S(result.length === 100 ? "more" : "ok");
      })
      .catch(() => {
        if (live) S("err");
      });
    return () => {
      live = false;
    };
  }, [filter, room, before, reload]);
  return (
    <div className="roomGallery">
      <h2>Вложения</h2>
      <div className="segment">
        {filters.map(([id, title]) => (
          <button
            key={id}
            aria-pressed={id === filter}
            onClick={() => {
              if (filter !== id) {
                F(id);
                B(0);
                L([]);
                S("busy");
              }
            }}
          >
            {title}
          </button>
        ))}
      </div>
      <div className={filter === "photo" ? "photoTiles" : "mediaRows"}>
        {list
          .filter((m) => !hidden.has(m.seq))
          .map((m) => (
            <div key={m.seq}>
              {filter !== "photo" && (
                <small>
                  {account(m)} · {shortDate(m)}
                </small>
              )}
              <Attachment m={m} />
            </div>
          ))}
      </div>
      {state === "busy" ? (
        <p>Загрузка…</p>
      ) : state === "err" ? (
        <button className="link" onClick={() => R((n) => n + 1)}>
          Загрузить ещё раз
        </button>
      ) : !list.some((m) => !hidden.has(m.seq)) && state !== "more" ? (
        <p>Здесь пока ничего нет</p>
      ) : (
        state === "more" && (
          <button className="link" onClick={() => B(list.at(-1)!.seq)}>
            Загрузить ещё
          </button>
        )
      )}
    </div>
  );
}
export function MediaStage({ reveal }: Required<PlaybackLink>) {
  useMedia();
  useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    const revoked = (item: Msg) =>
      !c.chat(item.room) ||
      c.messages.some((m) => m.seq === item.seq && m.deleted);
    if (current && revoked(current)) release();
    if (
      viewed &&
      (!c.chat(viewed.room) ||
        viewed.room !== c.room ||
        (readableDocument(viewed) && revoked(viewed)))
    )
      show();
  }, [c.rooms, c.messages, c.room, viewed]);
  useEffect(
    () => () => {
      viewed = undefined;
      release();
      clearDurations();
      rate = 1;
    },
    [],
  );
  return (
    <>
      {current && !audio.ended && (
        <div className="playingDock">
          <AudioCard m={current} reveal={reveal} />
        </div>
      )}
      {viewed &&
        (readableDocument(viewed) ? (
          <DocumentReader
            key={viewed.file}
            item={viewed}
            close={() => show()}
          />
        ) : (
          <PhotoViewer initial={viewed} />
        ))}
    </>
  );
}
function PhotoViewer({ initial }: { initial: Msg }) {
  useViewerBack(() => show());
  const [photos, L] = useState<Msg[]>(() => [initial]);
  const [m, M] = useState(initial);
  const list = useMemo(() => {
    const hidden = new Set(
      c.messages
        .filter((message) => message.deleted)
        .map((message) => message.seq),
    );
    return photos.filter((photo) => !hidden.has(photo.seq));
  }, [photos, c.messages]);
  const [scale, Z] = useState(1),
    [pan, P] = useState([0, 0]),
    [turn, T] = useState(0);
  const [bad, failed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const points = useRef(new Map<number, number[]>());
  const drag = useRef<number[]>([]),
    pinch = useRef<number[]>([]),
    tap = useRef(0);
  const idx = list.findIndex((x) => x.seq === m.seq);
  useEffect(() => {
    if (idx < 0) show();
  }, [idx]);
  const reset = () => {
    Z(1);
    P([0, 0]);
  };
  const move = (dir: number) => {
    const next = list[idx + dir];
    if (!next) return;
    M(next);
    reset();
    T(0);
    failed(false);
  };
  function zoom(value: number) {
    const z = clamp(value, 1, 6);
    Z(z);
    if (z === 1) P([0, 0]);
    else if (z < scale) P((p) => p.map((v) => (v * (z - 1)) / (scale - 1)));
  }
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      let before = 0;
      const all = new Map([[initial.seq, initial]]);
      while (live) {
        const rows = await fetchItems(initial.room, "photo", before);
        if (!live) return;
        for (const row of rows) all.set(row.seq, row);
        L(Array.from(all.values()).sort((a, b) => a.seq - b.seq));
        if (rows.length < 100 || before === rows.at(-1)!.seq) return;
        before = rows.at(-1)!.seq;
      }
    })().catch(() => {
      if (live) say("Не удалось загрузить остальные фото");
    });
    return () => {
      live = false;
    };
  }, [initial]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        show();
      } else if (e.key === "ArrowRight") move(1);
      else if (e.key === "ArrowLeft") move(-1);
      else if (e.key === "+" || e.key === "=") zoom(scale + 0.5);
      else if (e.key === "-") zoom(scale - 0.5);
      else if (e.key === "0") reset();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const distance = () => {
    const [a, b] = Array.from(points.current.values());
    return Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
  };
  const position = (e: React.PointerEvent) => [e.clientX, e.clientY];
  return (
    <dialog
      ref={dialog}
      className="photoViewer"
      aria-label="Просмотр фото"
      onCancel={() => show()}
    >
      <div className="viewerTitle">
        <button aria-label="Закрыть" onClick={() => show()}>
          <X />
        </button>
        <div>
          <b>{account(m)}</b>
          <small>
            {shortDate(m)} · {size(m)}
          </small>
        </div>
        <span>
          {idx + 1} / {list.length}
        </span>
        <a href={fileURL(m.file)} download aria-label="Скачать оригинал">
          <Download size={20} />
          <span>Скачать оригинал</span>
        </a>
      </div>
      <div
        className="viewerCanvas"
        style={{ cursor: scale > 1 ? "grab" : "zoom-in" }}
        onWheel={(e) => zoom(scale * Math.exp(-e.deltaY * 0.002))}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          points.current.set(e.pointerId, position(e));
          if (points.current.size === 1)
            drag.current = [...position(e), ...pan];
          else {
            pinch.current = [distance(), scale];
            drag.current = [];
          }
        }}
        onPointerMove={(e) => {
          if (!points.current.has(e.pointerId)) return;
          points.current.set(e.pointerId, position(e));
          if (points.current.size >= 2)
            zoom((pinch.current[1] * distance()) / pinch.current[0]);
          else if (scale > 1 && drag.current.length) {
            const [x, y, a, b] = drag.current;
            const dx = (e.currentTarget.clientWidth * (scale - 1)) / 2,
              dy = (e.currentTarget.clientHeight * (scale - 1)) / 2;
            P([
              clamp(a + e.clientX - x, -dx, dx),
              clamp(b + e.clientY - y, -dy, dy),
            ]);
          }
        }}
        onPointerUp={(e) => {
          points.current.delete(e.pointerId);
          if (!drag.current.length || points.current.size) return;
          const dx = e.clientX - drag.current[0],
            dy = e.clientY - drag.current[1];
          drag.current = [];
          if (
            scale === 1 &&
            Math.abs(dx) > 55 &&
            Math.abs(dx) > Math.abs(dy) * 1.3
          )
            move(dx < 0 ? 1 : -1);
          else if (scale === 1 && dy > 100 && dy > Math.abs(dx) * 1.3) show();
          else if (Math.hypot(dx, dy) < 7) {
            const now = Date.now();
            if (e.pointerType === "mouse" || now - tap.current < 330)
              zoom(scale === 1 ? 2 : 1);
            tap.current = now;
          }
        }}
        onPointerCancel={(e) => {
          points.current.delete(e.pointerId);
          drag.current = [];
        }}
      >
        {bad ? (
          <p>Фото недоступно для просмотра</p>
        ) : (
          <img
            key={m.seq}
            src={fileURL(m.file, true)}
            alt={m.filename}
            draggable={false}
            onError={() => failed(true)}
            style={{
              transform:
                "translate(" +
                pan[0] +
                "px," +
                pan[1] +
                "px) scale(" +
                scale +
                ") rotate(" +
                turn * 90 +
                "deg)",
              ...(turn % 2
                ? {
                    width: "calc(100dvh - 145px)",
                    height: "100vw",
                    flexShrink: 0,
                  }
                : {}),
            }}
          />
        )}
      </div>
      <div className="viewerBar">
        <button
          disabled={idx === 0}
          aria-label="Предыдущее фото"
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </button>
        <button
          disabled={scale <= 1}
          aria-label="Уменьшить"
          onClick={() => zoom(scale - 0.5)}
        >
          <ZoomOut size={19} />
        </button>
        <button
          className="viewerPercent"
          aria-label="Сбросить масштаб"
          onClick={reset}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          disabled={scale >= 6}
          aria-label="Увеличить"
          onClick={() => zoom(scale + 0.5)}
        >
          <ZoomIn size={19} />
        </button>
        <button
          aria-label="Повернуть"
          onClick={() => {
            reset();
            T(turn + 1);
          }}
        >
          <RotateCw size={19} />
        </button>
        <button
          disabled={idx === list.length - 1}
          aria-label="Следующее фото"
          onClick={() => move(1)}
        >
          <ChevronRight />
        </button>
      </div>
    </dialog>
  );
}
