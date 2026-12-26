import {
  type CSSProperties,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ImagePlus,
  Eye,
  EyeOff,
  Trash2,
  LockKeyhole,
  RotateCcw,
} from "lucide-react";
import { client as c, say, uuid } from "./client";
import { initialWall, type PersonalWall } from "./RoomWall";
import "./personalWallpaper.css";

export function useRoomWall(room: string) {
  return useSyncExternalStore(c.wall.subscribe, () => c.wall.get(room));
}
export function hideRoomWall(room: string) {
  if (c.wall.get(room)?.options.visible)
    void c.wall
      .adjust(room, { visible: false })
      .catch(() =>
        say("Не удалось скрыть фото. Проверьте хранилище браузера."),
      );
}
export function wallProps(photo?: PersonalWall) {
  return photo?.options.visible
    ? { "data-wallpaper": "personal", "data-reading-surface": "" }
    : {};
}
export function WallPicture({ photo }: { photo?: PersonalWall }) {
  if (!photo?.options.visible) return null;
  const { brightness, blur, position } = photo.options;
  return (
    <div className="personalWallpaper" aria-hidden="true">
      <img
        src={photo.url}
        alt=""
        draggable={false}
        style={{
          objectPosition: position + "% " + position + "%",
          filter: "brightness(" + brightness + "%) blur(" + blur + "px)",
          inset: -blur * 2,
          width: "calc(100% + " + blur * 4 + "px)",
          height: "calc(100% + " + blur * 4 + "px)",
        }}
      />
    </div>
  );
}

class ImportError extends Error {}
// Decode into a local raster. No original filename, metadata, or source
// bytes are kept, and no upload endpoint participates in this operation.
async function decode(file: File) {
  if (file.size > 20 * 1024 * 1024)
    throw new ImportError("Выберите фото до 20 МБ.");
  if (!/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(file.type) || !file.size)
    throw new ImportError("Подойдёт фото JPG, PNG или WebP.");
  const source = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = source;
    try {
      await img.decode();
    } catch {
      throw new ImportError("Фото не открылось. Выберите JPG, PNG или WebP.");
    }
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h || w * h > 64_000_000)
      throw new ImportError("Выберите фотографию до 64 мегапикселей.");
    const scale = Math.min(1, 2048 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ImportError("Недостаточно памяти для этого фото.");
    ctx.fillStyle = "#19191e";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const result = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.86),
    );
    canvas.width = canvas.height = 1;
    if (!result) throw new ImportError("Не удалось подготовить фотографию.");
    return await result.arrayBuffer();
  } finally {
    img.removeAttribute("src");
    URL.revokeObjectURL(source);
  }
}

export function PhotoSettings({
  room,
  photo,
}: {
  room: string;
  photo?: PersonalWall;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [working, busy] = useState(false);
  const [confirm, ask] = useState(false);
  const [error, warn] = useState("");
  const o = photo?.options;
  useEffect(() => {
    ask(false);
    warn("");
  }, [o?.id, room]);
  const save = async (p: Promise<void>) => {
    warn("");
    try {
      await p;
    } catch (e) {
      warn(
        e instanceof ImportError ||
          (e instanceof Error &&
            e.message === "Фото уже изменили в другой вкладке")
          ? e.message
          : "Не удалось сохранить фон. Проверьте доступ к хранилищу браузера.",
      );
    }
  };
  const adjust = (patch: Partial<typeof initialWall>) => {
    void save(c.wall.adjust(room, patch));
  };
  const control = (
    title: string,
    key: "brightness" | "blur" | "position",
    low: number,
    high: number,
    unit: string,
  ) => {
    if (!o) return null;
    const value = o[key];
    return (
      <label className="personalRange">
        <span>
          {title}
          <small>
            {value}
            {unit}
          </small>
        </span>
        <div className="range">
          <input
            type="range"
            style={
              {
                "--progress": (100 * (value - low)) / (high - low) + "%",
              } as CSSProperties
            }
            aria-label={title}
            value={value}
            min={low}
            max={high}
            onChange={(e) => adjust({ [key]: Number(e.target.value) })}
          />
        </div>
      </label>
    );
  };
  return (
    <section
      className={"wallPicker" + (photo ? " hasPhoto" : "")}
      aria-label="Своё фото"
    >
      <input
        ref={input}
        hidden
        type="file"
        aria-label="Файл для фона"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          busy(true);
          ask(false);
          try {
            await save(c.wall.replace(room, uuid(), decode(file)));
          } finally {
            busy(false);
          }
        }}
      />
      <div className="wallActions">
        <button disabled={working} onClick={() => input.current?.click()}>
          {photo ? <img src={photo.url} alt="" /> : <ImagePlus size={17} />}
          {working
            ? "Обработка…"
            : photo
              ? "Сменить фото"
              : "Выбрать своё фото"}
        </button>
        {o && (
          <>
            <button
              aria-label={o.visible ? "Скрыть фото" : "Вернуть фото"}
              title={o.visible ? "Скрыть фото" : "Вернуть фото"}
              onClick={() => adjust({ visible: !o.visible })}
              disabled={working}
            >
              {o.visible ? <Eye size={18} /> : <EyeOff size={18} />}
            </button>
            <button
              aria-label="Убрать фото с устройства"
              title="Убрать фото с устройства"
              onClick={() => ask(!confirm)}
              disabled={working}
            >
              <Trash2 size={16} />
            </button>
          </>
        )}
      </div>
      {confirm ? (
        <div className="wallRemove">
          <span>Убрать фото из этого чата? Оригинал сохранится.</span>
          <button onClick={() => ask(false)}>Отмена</button>
          <button onClick={() => void save(c.wall.remove(room))}>
            Убрать фон
          </button>
        </div>
      ) : (
        o && (
          <>
            {o.visible ? (
              <>
                <div
                  className="wallSample"
                  aria-label="Предпросмотр фотографии"
                >
                  <WallPicture photo={photo} />
                  <span>Встретимся у окна?</span>
                </div>
                {control("Яркость фото", "brightness", 30, 120, "%")}
                {control("Размытие", "blur", 0, 18, "")}
                {control("Положение кадра", "position", 0, 100, "%")}
                <button
                  className="wallReset"
                  onClick={() => adjust(initialWall)}
                >
                  <RotateCcw size={13} />
                  Сбросить параметры фото
                </button>
              </>
            ) : (
              <button
                className="wallReset"
                onClick={() => adjust({ visible: true })}
              >
                Показать фото в чате
              </button>
            )}
            <div className="wallInfo">
              <LockKeyhole size={13} />
              <span>
                Только в этом браузере. Фото не передаётся вместе с темой.
              </span>
            </div>
          </>
        )
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  );
}
