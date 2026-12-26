import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { PointerEvent as PointEvent } from "react";
import { Check, Minus, Plus, RotateCw, Undo2 } from "lucide-react";
import { client as c, say, subscribe, snapshot } from "./client";
import "./avatar-crop.css";

const colors = [
  ["Графитовый фон", "#25252C"],
  ["Белый фон", "#FFFFFF"],
  ["Мятный фон", "#BAECD9"],
  ["Голубой фон", "#B3D7FB"],
  ["Розовый фон", "#FFCECB"],
];

type Point = { x: number; y: number };
type Crop = Point & {
  fit: boolean;
  zoom: number;
  angle: number;
  background: string;
};
const origin: Crop = {
  x: 0,
  y: 0,
  fit: false,
  zoom: 1,
  angle: 0,
  background: colors[0][1],
};
const bound = (value: number, extent: number) =>
  Math.max(-extent, Math.min(extent, value));
function initialCrop({ width, height }: ImageBitmap): Crop {
  // A centre crop would remove most of a logo or panorama.
  return {
    ...origin,
    fit: Math.max(width, height) > 2.2 * Math.min(width, height),
  };
}
async function previewBitmap(file: Blob): Promise<ImageBitmap> {
  const full = await createImageBitmap(file);
  const ratio = Math.min(1, 2560 / Math.max(full.width, full.height));
  if (ratio === 1) return full;
  try {
    // Keep only the preview while dragging a large camera image. Older
    // WebKit builds can reject the resize options and still draw the source.
    const reduced = await createImageBitmap(full, {
      resizeWidth: Math.max(1, Math.round(ratio * full.width)),
      resizeHeight: Math.max(1, Math.round(ratio * full.height)),
      resizeQuality: "high",
    });
    full.close();
    return reduced;
  } catch {
    return full;
  }
}
function dimensions(image: ImageBitmap, crop: Crop) {
  const { width, height } = image;
  // Fit all four corners inside the circle, including wide transparent logos.
  const ratio =
    crop.zoom *
    (crop.fit ? 0.96 / Math.hypot(width, height) : 1 / Math.min(width, height));
  return { w: width * ratio, h: height * ratio };
}
function constrain(im: ImageBitmap, pose: Crop): Crop {
  const { w, h } = dimensions(im, pose);
  const [x, y] = pose.angle % 2 ? [h, w] : [w, h];
  return {
    ...pose,
    x: bound(pose.x, Math.max(0, (x - 1) / 2)),
    y: bound(pose.y, Math.max(0, (y - 1) / 2)),
  };
}
function draw(surface: HTMLCanvasElement, image: ImageBitmap, crop: Crop) {
  const size = surface.width,
    ctx = surface.getContext("2d", { alpha: false })!;
  ctx.save();
  ctx.fillStyle = crop.background;
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate((0.5 + crop.x) * size, (0.5 + crop.y) * size);
  ctx.rotate((Math.PI * crop.angle) / 2);
  const { w, h } = dimensions(image, crop);
  ctx.drawImage(image, (-w * size) / 2, (-h * size) / 2, w * size, h * size);
  ctx.restore();
}
function encoded(image: ImageBitmap, crop: Crop) {
  const canvas = document.createElement("canvas");
  for (const side of [384, 256]) {
    canvas.width = canvas.height = side;
    draw(canvas, image, crop);
    for (const quality of [0.86, 0.74, 0.58]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.startsWith("data:image/jpeg;base64,") && data.length < 165000)
        return data;
    }
  }
  throw new Error("Не удалось уменьшить изображение. Выберите другое фото.");
}

function touch(points: Map<number, Point>) {
  const [a, b = a] = Array.from(points.values());
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

export function AvatarCrop({
  file,
  close,
}: {
  file: File | string;
  close: () => void;
}) {
  useSyncExternalStore(subscribe, snapshot);
  const [image, setImage] = useState<ImageBitmap>();
  const [session] = useState(c.device);
  const [initial] = useState(c.user(c.me).avatarVersion || "");
  const version = c.user(c.me).avatarVersion || "";
  const conflict = initial !== version;
  const [pose, setPose] = useState(origin);
  const unchanged =
    typeof file === "string" &&
    !pose.fit &&
    pose.angle === 0 &&
    pose.zoom === 1;
  const [saving, setSaving] = useState(false);
  const [warning, setWarning] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const open = useRef(false);
  const pointers = useRef(new Map<number, Point>());
  useEffect(() => {
    let active = true,
      bitmap: ImageBitmap | undefined;
    open.current = true;
    async function load() {
      try {
        const source =
          typeof file === "string"
            ? new Blob(
                [
                  Uint8Array.from(atob(file.split(",")[1]), (v) =>
                    v.charCodeAt(0),
                  ),
                ],
                { type: "image/jpeg" },
              )
            : file;
        if (source.size === 0 || source.type === "image/svg+xml") throw Error();
        const decoded = await previewBitmap(source);
        if (!active) {
          decoded.close();
          return;
        }
        bitmap = decoded;
        if (!bitmap.width || !bitmap.height) throw Error();
        setPose(initialCrop(bitmap));
        setImage(bitmap);
      } catch {
        if (active) {
          close();
          say("Не удалось открыть фото. Выберите JPEG или PNG.");
        }
      }
    }
    void load();
    return () => {
      active = false;
      open.current = false;
      bitmap?.close();
    };
  }, [file, close]);
  useLayoutEffect(() => {
    if (image && canvas.current) draw(canvas.current, image, pose);
  }, [image, pose]);
  const change = (fn: (current: Crop) => Crop) => {
    if (image && !saving) setPose((current) => constrain(image, fn(current)));
  };
  const zoom = (value: number) =>
    change((p) => {
      const n = Math.min(4, Math.max(1, value));
      return { ...p, zoom: n, x: (p.x * n) / p.zoom, y: (p.y * n) / p.zoom };
    });
  const point = (e: PointEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - box.left) / box.width - 0.5,
      y: (e.clientY - box.top) / box.height - 0.5,
    };
  };
  const drop = (e: PointEvent<HTMLCanvasElement>) =>
    pointers.current.delete(e.pointerId);
  const move = (e: PointEvent<HTMLCanvasElement>) => {
    const all = pointers.current;
    if (!all.has(e.pointerId)) return;
    const old = touch(all);
    all.set(e.pointerId, point(e));
    const next = touch(all);
    change((p) => {
      const z =
        old.distance > 0.001
          ? Math.min(4, Math.max(1, (p.zoom * next.distance) / old.distance))
          : p.zoom;
      return {
        ...p,
        x: next.x + ((p.x - old.x) * z) / p.zoom,
        y: next.y + ((p.y - old.y) * z) / p.zoom,
        zoom: z,
      };
    });
  };
  const save = async () => {
    if (!image || unchanged || saving || session !== c.device) return;
    setSaving(true);
    setWarning("");
    try {
      await c.setAvatar(encoded(image, pose), version);
      if (open.current && session === c.device) close();
    } catch (error: any) {
      if (open.current) {
        setSaving(false);
        setWarning(
          error?.code === 409
            ? "Снимок уже изменился. Проверьте выбор."
            : error?.code
              ? error.message
              : "Нет связи. Повторите сохранение.",
        );
      }
    }
  };
  return (
    <div className="avatarCrop">
      <div className="avatarTop">
        <h2>Фото профиля</h2>
        <button
          aria-label="Сбросить"
          title="Сбросить"
          disabled={saving}
          onClick={() => image && setPose(initialCrop(image))}
        >
          <Undo2 size={19} />
        </button>
        <button
          aria-label="Повернуть вправо"
          title="Повернуть вправо"
          disabled={saving}
          onClick={() =>
            change((p) => ({ ...p, x: -p.y, y: p.x, angle: (p.angle + 1) % 4 }))
          }
        >
          <RotateCw size={19} />
        </button>
      </div>
      {image ? (
        <div className="avatarWindow">
          <canvas
            width={720}
            height={720}
            ref={canvas}
            aria-label="Область фото. Перемещайте снимок мышью, пальцем или стрелками"
            tabIndex={0}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.15 : 0.035,
                delta: Record<string, Point> = {
                  ArrowLeft: { x: -step, y: 0 },
                  ArrowRight: { x: step, y: 0 },
                  ArrowUp: { x: 0, y: -step },
                  ArrowDown: { x: 0, y: step },
                };
              const direction = delta[e.key];
              if (!direction) return;
              e.stopPropagation();
              e.preventDefault();
              change((p) => ({
                ...p,
                x: p.x + direction.x,
                y: p.y + direction.y,
              }));
            }}
            onPointerDown={(e) => {
              if (saving || e.button !== 0 || pointers.current.size >= 2)
                return;
              pointers.current.set(e.pointerId, point(e));
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                /* The pointer may have already been released. */
              }
            }}
            onPointerMove={move}
            onPointerUp={drop}
            onPointerCancel={drop}
            onLostPointerCapture={drop}
          />
        </div>
      ) : (
        <p role="status">Открываем фото…</p>
      )}
      <div className="avatarZoom">
        <button
          aria-label="Уменьшить"
          disabled={saving || pose.zoom <= 1}
          onClick={() => zoom(pose.zoom - 0.2)}
        >
          <Minus size={17} />
        </button>
        <input
          type="range"
          aria-label="Масштаб"
          min="1"
          max="4"
          step="0.01"
          value={pose.zoom}
          onChange={(e) => zoom(+e.target.value)}
          disabled={saving}
        />
        <button
          aria-label="Увеличить"
          disabled={saving || pose.zoom >= 4}
          onClick={() => zoom(pose.zoom + 0.2)}
        >
          <Plus size={17} />
        </button>
      </div>
      <div className="avatarFit">
        {[false, true].map((fit) => (
          <button
            key={String(fit)}
            aria-pressed={pose.fit === fit}
            disabled={saving}
            onClick={() => change((p) => ({ ...p, x: 0, y: 0, zoom: 1, fit }))}
          >
            {fit ? "Целиком" : "Заполнить"}
          </button>
        ))}
      </div>
      <div className="avatarBackdrop">
        {colors.map(([label, color]) => (
          <button
            key={color}
            title={label}
            aria-label={label}
            aria-pressed={pose.background === color}
            disabled={saving}
            onClick={() => change((p) => ({ ...p, background: color }))}
          >
            <span style={{ backgroundColor: color }}>
              {pose.background === color && (
                <Check
                  size={16}
                  strokeWidth={3}
                  color={color === colors[0][1] ? "white" : "#15151A"}
                />
              )}
            </span>
          </button>
        ))}
      </div>
      {conflict && (
        <div className="avatarConflict" role="status">
          {c.user(c.me).avatar && (
            <img src={c.user(c.me).avatar} alt="Новое фото" />
          )}
          {warning || "Фото изменилось на другом устройстве."}
        </div>
      )}
      {warning && !conflict && <div role="alert">{warning}</div>}
      <div className="avatarBottom">
        <button className="link" onClick={close} disabled={saving}>
          Отмена
        </button>
        <button
          className="primary"
          disabled={saving || !image || unchanged}
          onClick={save}
        >
          {saving
            ? "Сохраняем…"
            : conflict
              ? "Сохранить мой вариант"
              : "Сохранить фото"}
        </button>
      </div>
    </div>
  );
}
