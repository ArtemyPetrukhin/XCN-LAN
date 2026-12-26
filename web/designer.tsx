import {
  useSyncExternalStore,
  useId,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Check,
  CheckCheck,
  Circle,
  Palette,
  Shuffle,
  RefreshCw,
  Send,
  Square,
  ArrowUpRight,
  Paintbrush,
} from "lucide-react";
import { client as c, say, type Row, type Msg } from "./client";
import { PhotoSettings, hideRoomWall, useRoomWall, wallProps, WallPicture } from "./PersonalWallpaper";
import type { PersonalWall } from "./RoomWall";
import { ThemeLibrary } from "./ThemeLibrary";
import { FieldPoster } from "./FieldPoster";
import { LiveWallpaper, type MotionFX } from "./LiveWallpaper";
export const palette = [
  "#1ed760",
  "#83b9a5",
  "#51b4ff",
  "#b675ff",
  "#ff727c",
  "#ff983c",
  "#ff64ac",
];
export const lightPalette = [
  "#176d50",
  "#2a706e",
  "#006abb",
  "#8140bd",
  "#bb3544",
  "#a54905",
  "#b42c76",
];
export const accentNames = [
  "Зелёный",
  "Мятный",
  "Синий",
  "Фиолетовый",
  "Красный",
  "Оранжевый",
  "Розовый",
];
const motionNames = {
  none: "Нет",
  fireflies: "Светлячки",
  aurora: "Сияние",
  silk: "Шёлк",
  dust: "Пыль",
  relief: "Рельеф",
  wind: "Ветер",
} satisfies Record<MotionFX["kind"], string>;
const defaultMotion: MotionFX = {
  kind: "none",
  speed: 2,
  amount: 6,
  interact: true,
};
export const baseStyle = {
  motionFX: defaultMotion,
  background: "default",
  bubbles: "neutral",
  corners: 16,
  time: true,
  density: "normal",
  pattern: "none",
  intensity: 9,
  ink: "",
  shape: "round",
  font: "system",
};
export type Design = typeof baseStyle;
const illustrations = {
  sumi: "Тушь",
  chrome: "Ртуть",
  dune: "Дюны",
  grove: "Чаща",
};
const backgrounds = {
  default: "Стандарт",
  graphite: "Графит",
  ocean: "Океан",
  forest: "Лес",
  plum: "Слива",
};
const patterns = {
  none: "Без узора",
  dots: "Точки",
  grid: "Сетка",
  waves: "Волны",
  orbits: "Орбиты",
};
const shapes = { round: "Круглые", tail: "С уголком", outline: "Контур" };
const fonts = { system: "Системный", round: "Мягкий", mono: "Моно" };
const bubbles = { neutral: "Обычные", tint: "Оттенок", solid: "Акцент" };
const densities = { tight: "Меньше", normal: "Обычный", wide: "Больше" };
const allBackgrounds = { ...backgrounds, ...illustrations };
function wallpaper(background: string) {
  return Object.hasOwn(illustrations, background) ? background : undefined;
}
const presets: Record<string, Design> = {
  Тушь: {
    ...baseStyle,
    motionFX: { ...defaultMotion, kind: "aurora" },
    background: "sumi",
    ink: "#83b9a5",
    shape: "round",
    font: "round",
    bubbles: "solid",
    corners: 18,
    density: "wide",
  },
  Ртуть: {
    ...baseStyle,
    motionFX: { ...defaultMotion, kind: "silk" },
    background: "chrome",
    ink: "#b675ff",
    shape: "outline",
    font: "mono",
    bubbles: "tint",
    corners: 10,
    density: "normal",
  },
  Дюны: {
    ...baseStyle,
    motionFX: { ...defaultMotion, kind: "dust" },
    background: "dune",
    ink: "#ff983c",
    shape: "tail",
    font: "system",
    bubbles: "solid",
    corners: 16,
    density: "normal",
  },
  Чаща: {
    ...baseStyle,
    motionFX: { ...defaultMotion, kind: "fireflies" },
    background: "grove",
    ink: "#1ed760",
    shape: "round",
    font: "system",
    bubbles: "tint",
    corners: 21,
    density: "tight",
  },
  Атлас: {
    ...baseStyle,
    motionFX: { ...defaultMotion, kind: "relief", amount: 7, speed: 1 },
    background: "ocean",
    ink: "#83b9a5",
    bubbles: "tint",
    shape: "outline",
    corners: 15,
  },
  Бриз: {
    ...baseStyle,
    motionFX: { ...defaultMotion, kind: "wind", amount: 7 },
    background: "graphite",
    ink: "#51b4ff",
    bubbles: "solid",
    corners: 19,
    font: "round",
  },
  Мята: {
    motionFX: defaultMotion,
    background: "forest",
    bubbles: "tint",
    density: "normal",
    corners: 18,
    time: true,
    pattern: "dots",
    intensity: 10,
    ink: "#1ed760",
    shape: "tail",
    font: "round",
  },
  Лагуна: {
    motionFX: defaultMotion,
    background: "ocean",
    bubbles: "solid",
    density: "wide",
    corners: 20,
    time: true,
    pattern: "waves",
    intensity: 12,
    ink: "#51b4ff",
    shape: "round",
    font: "round",
  },
  Черника: {
    motionFX: defaultMotion,
    background: "plum",
    bubbles: "tint",
    density: "normal",
    corners: 17,
    time: true,
    pattern: "orbits",
    intensity: 13,
    ink: "#b675ff",
    shape: "tail",
    font: "system",
  },
  Чертёж: {
    motionFX: defaultMotion,
    background: "graphite",
    bubbles: "tint",
    density: "tight",
    corners: 8,
    time: true,
    pattern: "grid",
    intensity: 11,
    ink: "#83b9a5",
    shape: "outline",
    font: "mono",
  },
  Коралл: {
    motionFX: defaultMotion,
    background: "default",
    bubbles: "solid",
    density: "normal",
    corners: 16,
    time: true,
    pattern: "dots",
    intensity: 8,
    ink: "#ff727c",
    shape: "tail",
    font: "system",
  },
  Закат: {
    motionFX: defaultMotion,
    background: "plum",
    bubbles: "solid",
    density: "normal",
    corners: 22,
    time: false,
    pattern: "waves",
    intensity: 11,
    ink: "#ff983c",
    shape: "round",
    font: "round",
  },
};
function matchesPreset(d: Design, theme: Design) {
  return (Object.keys(theme) as (keyof Design)[]).every((k) =>
    k === "motionFX"
      ? (Object.keys(defaultMotion) as (keyof MotionFX)[]).every(
          (key) => d.motionFX[key] === theme.motionFX[key],
        )
      : d[k] === theme[k],
  );
}
const pick = <T,>(choices: T[]) =>
  choices[Math.floor(Math.random() * choices.length)];
function surprise(current: Design): Design {
  const seed = pick(
    Object.values(presets).filter((x) => x.background !== current.background),
  );
  const harmony: Record<string, number[]> = {
    default: [0, 4, 5, 6],
    graphite: [1, 2, 3],
    ocean: [1, 2, 6],
    forest: [0, 1, 5],
    plum: [3, 4, 5, 6],
    sumi: [1, 2],
    chrome: [1, 2, 3],
    dune: [4, 5],
    grove: [0, 1],
  };
  return {
    ...seed,
    time: current.time,
    ink: palette[pick(harmony[seed.background])],
    pattern: wallpaper(seed.background)
      ? "none"
      : pick([seed.pattern, "dots", "waves", "orbits"]),
    intensity: pick([7, 9, 11, 13]),
    corners:
      seed.font === "mono" ? pick([6, 8, 10]) : pick([14, 16, 18, 20, 22]),
    shape: pick([seed.shape, "tail", "round"]),
  };
}

export function stylePrefs(id = ""): Row {
  const global = { ...baseStyle, ...c.settings.chatStyle };
  return id ? { ...global, ...global.rooms?.[id] } : global;
}
export function updateStyle(id: string, change: Row) {
  const global = stylePrefs();
  const edit = { scope: id, values: change };
  if (id && change.background) hideRoomWall(id);
  if (!id) return c.pref("chatStyle", { ...global, ...change }, edit);
  const rooms = { ...global.rooms, [id]: { ...global.rooms?.[id], ...change } };
  c.pref("chatStyle", { ...global, rooms }, edit);
}
function resetRoom(id: string) {
  hideRoomWall(id);
  const global = stylePrefs(),
    rooms = { ...global.rooms };
  delete rooms[id];
  c.pref("chatStyle", { ...global, rooms }, { scope: id, replace: true, values: {} });
}
function limit(n: unknown, min: number, max: number, fallback: number) {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max
    ? n
    : fallback;
}
const choice = (value: unknown, allowed: object, fallback: string) =>
  typeof value === "string" && Object.hasOwn(allowed, value) ? value : fallback;
const accent = () =>
  palette[
    Math.max(0, palette.indexOf(String(c.settings.accent || "").toLowerCase()))
  ];
function readMotion(raw?: Row): MotionFX {
  const kind = choice(raw?.kind, motionNames, "none") as MotionFX["kind"];
  if (kind === "none") return defaultMotion;
  return {
    kind,
    speed: limit(raw?.speed, 1, 3, defaultMotion.speed),
    amount: limit(raw?.amount, 1, 10, defaultMotion.amount),
    interact: raw?.interact !== false,
  };
}
// Never forward the preference object. It can also hold other chats' overrides.
export function designOf(source: Row): Design {
  const color = String(source.ink || "").toLowerCase();
  return {
    motionFX: readMotion(source.motionFX),
    background: choice(source.background, allBackgrounds, "default"),
    bubbles: choice(source.bubbles, bubbles, "neutral"),
    corners: limit(source.corners, 6, 22, 16),
    time: source.time !== false,
    density: choice(source.density, densities, "normal"),
    pattern: choice(source.pattern, patterns, "none"),
    intensity: limit(source.intensity, 1, 25, 9),
    ink: palette.includes(color) ? color : accent(),
    shape: choice(source.shape, shapes, "round"),
    font: choice(source.font, fonts, "system"),
  };
}
export function designProps(d: Design, preview = false) {
  const ink = palette.indexOf(d.ink),
    wall = wallpaper(d.background);
  return {
    "data-background": d.background,
    "data-wallpaper": wall,
    "data-reading-surface": wall || d.motionFX.kind !== "none" ? "" : undefined,
    "data-motion-fx": d.motionFX.kind,
    "data-density": d.density,
    "data-pattern": d.pattern,
    "data-bubbles": d.bubbles,
    "data-shape": d.shape,
    "data-font": d.font,
    "data-ink": d.ink,
    "data-time": String(d.time),
    style: {
      "--wallImage": wall ? "url(/" + (preview ? "preview-" : "") + "wall-" + wall + ".jpg)" : undefined,
      "--inkDark": d.ink,
      "--inkLight": lightPalette[ink],
      "--corners": d.corners + "px",
      "--tintDark": d.ink + "26",
      "--tintLight": lightPalette[ink] + "1b",
      "--edgeDark": d.ink + "70",
      "--edgeLight": lightPalette[ink] + "66",
      "--gap": ({ tight: 7, normal: 13, wide: 21 } as Row)[d.density] + "px",
    } as CSSProperties,
  };
}

export function Texture({
  kind,
  strength,
}: {
  kind: string;
  strength: number;
}) {
  const seed = "tex" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (kind === "none") return null;
  const dims =
    kind === "dots"
      ? [28, 28]
      : kind === "grid"
        ? [42, 42]
        : kind === "waves"
          ? [108, 52]
          : [156, 118];
  return (
    <svg
      className="designTexture"
      width="100%"
      height="100%"
      aria-hidden="true"
      focusable="false"
      style={{ opacity: strength / 100 }}
    >
      <defs>
        <pattern
          id={seed}
          width={dims[0]}
          height={dims[1]}
          patternUnits="userSpaceOnUse"
        >
          {kind === "dots" ? (
            <g fill="currentColor">
              <circle cx="5" cy="5" r="1.3" />
              <circle cx="19" cy="19" r="1" />
            </g>
          ) : kind === "grid" ? (
            <g fill="none" stroke="currentColor">
              <path d="M0 21H42M21 0V42" strokeWidth=".68" />
              <path d="M18 21h6M21 18v6" strokeWidth="1.5" />
            </g>
          ) : kind === "waves" ? (
            <g stroke="currentColor" fill="none">
              <path
                d="M0 14 Q13.5 -3 27 14T54 14T81 14T108 14 M0 40 Q13.5 23 27 40T54 40T81 40T108 40"
                strokeWidth="1.25"
              />
              <path
                d="M0 19 Q13.5 2 27 19T54 19T81 19T108 19"
                opacity=".56"
                strokeWidth=".8"
              />
            </g>
          ) : (
            <g fill="none" stroke="currentColor" strokeWidth="1.15">
              <ellipse
                cx="56"
                cy="60"
                rx="53"
                ry="18"
                transform="rotate(-32 56 60)"
              />
              <ellipse
                cx="56"
                cy="60"
                rx="45"
                ry="14"
                transform="rotate(43 56 60)"
                opacity=".7"
              />
              <circle cx="56" cy="60" r="10" />
              <circle cx="127" cy="22" r="4" fill="currentColor" />
              <path d="M133 77v14M126 84h14M13 11v8M9 15h8" />
            </g>
          )}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={"url(#" + seed + ")"} />
    </svg>
  );
}
function Preview({
  design: d,
  compact = false,
  photo,
}: {
  design: Design;
  photo?: PersonalWall;
  compact?: boolean;
}) {
  return (
    <div
      className={"designPreview" + (compact ? " miniature" : "")}
      {...designProps(d, compact)}
      {...wallProps(photo)}
      aria-label="Предпросмотр оформления"
    >
      <WallPicture photo={photo} />
      <Texture kind={d.pattern} strength={d.intensity} />
      {!compact && <LiveWallpaper fx={d.motionFX} />}
      <div className="sampleIncoming">
        <strong>ХСН</strong>
        <span>Встретимся в парке?</span>
        {d.time && <small>12:30</small>}
      </div>
      <div className="sampleMine">
        У фонтана
        {d.time && (
          <small>
            12:31 <CheckCheck size={13} />
          </small>
        )}
      </div>
    </div>
  );
}

export function DesignCard({ m }: { m: Msg }) {
  const d = designOf(m.design),
    saved = m.room === c.me;
  const apply = () => {
    updateStyle(saved ? "" : m.room, d);
    say(
      saved
        ? "Общая тема обновлена. Настройки отдельных чатов сохранены."
        : "Тема применена только у вас в этом чате",
    );
  };
  return (
    <div className="designCard">
      <div className="designCardTitle">
        <Palette size={17} />
        <strong>Оформление чата</strong>
      </div>
      <Preview design={d} compact />
      {d.motionFX.kind !== "none" && (
        <small className="designMotionLabel">
          Движение · {motionNames[d.motionFX.kind]}
        </small>
      )}
      <button onClick={apply}>
        <Paintbrush size={15} />
        {saved ? "Применить ко всем чатам" : "Применить в этом чате"}
      </button>
    </div>
  );
}
export function shareDesign(id: string, design: Row) {
  if (!c.chat(id)) return say("Чат недоступен");
  // Static themes retain the original ten-field wire format. Applying one
  // still explicitly clears any room or global effect via designOf.
  const { motionFX, ...plain } = designOf(design);
  c.enqueue({
    room: id,
    design: motionFX.kind === "none" ? plain : { ...plain, motionFX },
  });
}

function Range({
  title,
  value,
  onChange,
  min,
  max,
  suffix = "",
}: {
  title: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  suffix?: string;
}) {
  return (
    <div className="designRange">
      <div className="sectionLabel">
        {title}{" "}
        <small>
          {value}
          {suffix}
        </small>
      </div>
      <div className="range">
        {title === "Размер текста" ? (
          <span>А</span>
        ) : title === "Скругление" ? (
          <Square size={16} />
        ) : (
          <span>−</span>
        )}
        <input
          aria-label={title}
          type="range"
          min={min}
          max={max}
          style={
            {
              "--progress": ((value - min) * 100) / (max - min) + "%",
            } as CSSProperties
          }
          value={value}
          onChange={(e) => onChange(+e.target.value)}
        />
        {title === "Размер текста" ? (
          <span>А</span>
        ) : title === "Скругление" ? (
          <Circle size={16} />
        ) : (
          <span>+</span>
        )}
      </div>
    </div>
  );
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function watchReduction(notify: () => void) {
  reducedMotion.addEventListener("change", notify);
  return () => reducedMotion.removeEventListener("change", notify);
}

function MotionControls({
  fx,
  change,
}: {
  fx: MotionFX;
  change: (next: MotionFX) => void;
}) {
  const reduced = useSyncExternalStore(watchReduction, () => reducedMotion.matches);
  return (
    <div className="designGroup motionControls">
      <div className="motionTitle">
        <div className="sectionLabel">Движение</div>
        <button aria-pressed={fx.kind === "none"} onClick={() => change(defaultMotion)}>
          {fx.kind === "none" && <Check size={14} aria-hidden />}
          Без движения
        </button>
      </div>
      <div className="motionChoices" role="group" aria-label="Движение">
        {(Object.keys(motionNames) as MotionFX["kind"][]).filter((kind) => kind !== "none").map((kind) => (
          <button
            key={kind}
            aria-pressed={fx.kind === kind}
            onClick={() => change({ ...fx, kind })}
          >
            <span data-effect={kind} aria-hidden="true">
              {(kind === "relief" || kind === "wind") && <FieldPoster kind={kind} />}
              {fx.kind === kind && <Check size={15} />}
            </span>
            {motionNames[kind]}
          </button>
        ))}
      </div>
      {fx.kind !== "none" && (
        <>
          <div className="sectionLabel">Скорость</div>
          <div className="segment" role="group" aria-label="Скорость">
            {["Медленно", "Обычно", "Быстро"].map((name, index) => (
              <button
                key={name}
                aria-pressed={fx.speed === index + 1}
                onClick={() => change({ ...fx, speed: index + 1 })}
              >
                {name}
              </button>
            ))}
          </div>
          <Range
            title="Насыщенность"
            min={1}
            max={10}
            value={fx.amount}
            onChange={(amount) => change({ ...fx, amount })}
          />
          <label className="row">
            <span>
              {matchMedia("(pointer: coarse)").matches
                ? "Отклик на касание"
                : "Отклик на курсор"}
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={fx.interact}
              onChange={(e) => change({ ...fx, interact: e.target.checked })}
            />
          </label>
          {reduced ? (
            <p>В настройках устройства включено уменьшение движения.</p>
          ) : c.settings.motion === false ? (
            <p>
              Для живых фонов включите «Анимации» в общих настройках оформления.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

const wideDesigner = matchMedia("(min-width: 741px) and (min-height: 590px)");
function subscribeToLayout(listener: () => void) {
  wideDesigner.addEventListener("change", listener);
  return () => wideDesigner.removeEventListener("change", listener);
}
export function Designer({
  id = "",
  onShare,
  done,
  children,
}: {
  id?: string;
  onShare: () => void;
  done?: () => void;
  children?: ReactNode;
}) {
  const p = stylePrefs(id),
    d = designOf(p);
  const photo = useRoomWall(id);
  const set = (change: Row) => updateStyle(id, change);
  const options = (
    key: keyof Design,
    variants: Record<string, string>,
    label: string,
  ) => (
    <div className="segment" role="group" aria-label={label}>
      {Object.entries(variants).map(([v, name]) => (
        <button
          key={v}
          aria-pressed={d[key] === v}
          data-font={key === "font" ? v : undefined}
          onClick={() => set({ [key]: v })}
        >
          {name}
        </button>
      ))}
    </div>
  );
  const selectInk = (v: string) =>
    set({
      ink: v,
      ...(v && d.bubbles === "neutral" ? { bubbles: "tint" } : {}),
    });
  const wide = useSyncExternalStore(
    subscribeToLayout,
    () => wideDesigner.matches,
  );
  const sideBySide = !!id && wide;
  const themes = (
    <>
      <ThemeLibrary
        current={d}
        normalize={designOf}
        matches={matchesPreset}
        apply={set}
        poster={(theme) => (
          <div className="presetArt" {...designProps(theme, true)}>
            <Texture kind={theme.pattern} strength={32} />
            <i />
            <b />
          </div>
        )}
      />
      <div className="sectionLabel">Готовые темы</div>
      <div className="designPresets">
        {Object.entries(presets).map(([name, theme]) => {
          const kind = theme.motionFX.kind;
          const drawn = kind === "relief" || kind === "wind";
          const art = drawn || !!wallpaper(theme.background);
          return (
          <button
            key={name}
            className={drawn ? "artPreset fieldPreset" : art ? "artPreset" : undefined}
            aria-pressed={!photo?.options.visible && matchesPreset(d, theme)}
            onClick={() => set(theme)}
          >
            <div className="presetArt" {...designProps(theme, true)}>
              <Texture kind={theme.pattern} strength={32} />
              {drawn && <FieldPoster kind={kind} />}
              {art ? (
                <span>{name}</span>
              ) : (
                <>
                  <i />
                  <b />
                </>
              )}
            </div>
            {!art && name}
          </button>
          );
        })}
      </div>
    </>
  );
  return (
    <div className={"designer" + (id ? " roomDesigner" : "")}>
      <div className="designStage">
        <Preview design={d} photo={photo} />
        <div className="designStageTools">
          <button className="surprise" onClick={() => set(surprise(d))}>
            <Shuffle size={16} />
            Удивить меня
          </button>
          <button className="shareDesign" onClick={onShare}>
            {id ? <Send size={15} /> : <ArrowUpRight size={17} />}
            {id ? "Отправить тему" : "Поделиться темой"}
          </button>
        </div>
        {sideBySide && themes}
      </div>
      <div className="designSettings">
        {!sideBySide && themes}{" "}
        {!id && (
          <Range
            title="Размер текста"
            value={c.settings.size || 15}
            onChange={(v) => c.pref("size", v)}
            min={13}
            max={23}
            suffix=" пт"
          />
        )}
        <div className="designGroup">
          <div className="sectionLabel">Фон чата</div>
          <div className="backgrounds baseColors">
            {Object.entries(backgrounds).map(([v, label]) => (
              <button
                key={v}
                aria-pressed={!photo?.options.visible && d.background === v}
                onClick={() => set({ background: v })}
              >
                <span data-background={v}>
                  {!photo?.options.visible && d.background === v && <Check size={18} />}
                </span>
                {label}
              </button>
            ))}
          </div>
          <div
            className="backgrounds wallChoices"
            role="group"
            aria-label="Иллюстрированные фоны"
          >
            {Object.entries(illustrations).map(([v, label]) => (
              <button
                key={v}
                aria-label={"Фон · " + label}
                title={"Фон · " + label}
                aria-pressed={!photo?.options.visible && d.background === v}
                onClick={() => set({ background: v })}
              >
                <span data-wallpaper={v}>
                  <img src={"/preview-wall-" + v + ".jpg"} alt="" draggable={false} />
                  {!photo?.options.visible && d.background === v && <Check size={17} />}
                </span>
              </button>
            ))}
          </div>
          {id && <PhotoSettings room={id} photo={photo} />}
          <div className="sectionLabel">Узор</div>
          <div
            className="backgrounds patternChoices"
            data-background={d.background}
            style={designProps(d).style}
          >
            {Object.entries(patterns).map(([v, label]) => (
              <button
                key={v}
                aria-pressed={d.pattern === v}
                onClick={() => set({ pattern: v })}
              >
                <span>
                  <Texture kind={v} strength={50} />
                  {v === "none" && <i />}
                </span>
                {label}
              </button>
            ))}
          </div>
          {d.pattern !== "none" && (
            <Range
              title="Интенсивность узора"
              value={d.intensity}
              min={1}
              max={25}
              suffix="%"
              onChange={(intensity) => set({ intensity })}
            />
          )}
        </div>
        <MotionControls
          fx={d.motionFX}
          change={(motionFX) => set({ motionFX })}
        />
        <div className="designGroup">
          <div className="sectionLabel">Мои сообщения</div>
          {options("bubbles", bubbles, "Заливка")}
          <div className="sectionLabel">
            Цвет сообщений{" "}
            <small>
              {p.ink ? accentNames[palette.indexOf(d.ink)] : "Как в приложении"}
            </small>
          </div>
          <div className="inkChoices">
            <button
              aria-label="Как в приложении"
              title="Как в приложении"
              aria-pressed={!p.ink}
              onClick={() => selectInk("")}
            >
              <Palette size={19} />
            </button>
            {palette.map((ink, i) => (
              <button
                key={ink}
                aria-label={"Цвет сообщений · " + accentNames[i]}
                title={accentNames[i]}
                style={{ "--swatch": ink } as CSSProperties}
                aria-pressed={ink === p.ink}
                onClick={() => selectInk(ink)}
              >
                {ink === p.ink && <Check size={17} />}
              </button>
            ))}
          </div>
          <div className="sectionLabel">Форма</div>
          {options("shape", shapes, "Форма сообщений")}
          <Range
            title="Скругление"
            value={d.corners}
            min={6}
            max={22}
            suffix=" пт"
            onChange={(corners) => set({ corners })}
          />
        </div>
        <div className="designGroup">
          <div className="sectionLabel">Шрифт</div>
          {options("font", fonts, "Шрифт")}
          <div className="sectionLabel">Интервал между сообщениями</div>
          {options("density", densities, "Интервал между сообщениями")}
          <label className="row">
            <span>Время сообщений</span>
            <input
              role="switch"
              type="checkbox"
              checked={d.time}
              onChange={(e) => set({ time: e.target.checked })}
            />
          </label>
        </div>
        {children}
      </div>
      {id && (
        <div className="designFooter">
          <button
            className="restoreDesign"
            disabled={!p.rooms?.[id] && !photo?.options.visible}
            onClick={() => resetRoom(id)}
          >
            <RefreshCw size={15} />
            Использовать общее оформление
          </button>
          <button className="doneDesign" onClick={done}>
            Готово
          </button>
        </div>
      )}
    </div>
  );
}
