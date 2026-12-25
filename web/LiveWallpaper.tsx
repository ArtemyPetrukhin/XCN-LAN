import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Player } from "@remotion/player";
import {
  AbsoluteFill,
  interpolate,
  random,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { client } from "./client";

export type MotionFX = {
  kind: "fireflies" | "aurora" | "silk" | "dust" | "none";
  speed: number;
  amount: number;
  interact: boolean;
};
type Pointer = {
  x: number;
  y: number;
  goalX: number;
  goalY: number;
  power: number;
  active: boolean;
};
type Scene = { fx: MotionFX; pointer?: Pointer };
const TAU = Math.PI * 2;
const seeds = Array.from({ length: 180 }, (_, i) => ({
  x: random("xp" + i),
  y: random("yp" + i),
  phase: TAU * random("angle" + i),
  step: 1 + Math.floor(random("time" + i) * 3),
  depth: random("depth" + i),
  tint: random("color" + i),
}));
const glow = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rgb: string,
  strength: number,
) => {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, "rgba(" + rgb + "," + strength + ")");
  g.addColorStop(0.36, "rgba(" + rgb + "," + strength * 0.43 + ")");
  g.addColorStop(1, "rgba(" + rgb + ",0)");
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
};

// Frame math is periodic over the whole composition. Pointer coordinates never
// leave this player, and are absent when rendered as a standalone Remotion scene.
export function AmbientScene({ fx, pointer }: Scene) {
  const frame = useCurrentFrame();
  const { width: w, height: h, durationInFrames } = useVideoConfig();
  const el = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = el.current?.getContext("2d");
    if (!ctx) return;
    const t = interpolate(frame, [0, durationInFrames], [0, TAU]);
    const unit = Math.min(w, h),
      volume = Math.min(1, Math.max(0.1, fx.amount * 0.1));
    const p = pointer;
    if (p) {
      p.x += (p.goalX - p.x) * 0.095;
      p.y += (p.goalY - p.y) * 0.095;
      p.power += ((fx.interact && p.active ? 1 : 0) - p.power) * 0.12;
    }
    const a = p?.power ?? 0,
      x = (p?.x ?? 0.5) * w,
      y = (p?.y ?? 0.5) * h;
    const light = document.documentElement.dataset.theme === "light";
    const silk = fx.kind === "silk",
      dust = fx.kind === "dust",
      sky = fx.kind === "aurora";
    const hue = dust
      ? "255,199,119"
      : silk
        ? "190,170,255"
        : sky
          ? "107,217,197"
          : "230,242,151";
    ctx.clearRect(0, 0, w, h);
    if (a > 0.01) glow(ctx, x, y, unit * 0.28, hue, 0.22 * a * volume);
    if (silk || sky) {
      // Contours run along the same slowly oscillating curve at distinct depths.
      const lines = silk ? 23 : 9,
        stride = Math.max(6, w / 96);
      const power = (light ? 0.82 : 1) * (0.33 + 0.8 * volume);
      for (let i = 0; i < lines; i++) {
        const k = i / (lines - 1);
        ctx.beginPath();
        for (let j = -stride; j <= w + stride; j += stride) {
          const u = j / w;
          let v =
            h *
            (0.46 +
              0.19 * Math.sin(TAU * u + t + 0.74 * k) +
              0.11 * Math.sin(3 * u - 2 * t - 2 * k) +
              0.28 * (k - 0.5));
          const r = Math.hypot(j - x, v - y) / unit;
          v += a * (y - v) * 0.47 * Math.exp(-8 * r * r);
          if (j < 0) ctx.moveTo(j, v);
          else ctx.lineTo(j, v);
        }
        const line = ctx.createLinearGradient(0, 0, w, 0);
        const alpha = power * (0.55 + 0.45 * Math.sin(k * 3.14));
        line.addColorStop(0, "transparent");
        line.addColorStop(
          0.3 + Math.sin(t) * 0.12,
          "rgba(" + hue + "," + (silk ? 0.22 : 0.038) * alpha + ")",
        );
        line.addColorStop(
          0.74 + Math.cos(t) * 0.08,
          "rgba(" +
            (silk ? "154,204,253" : "99,165,220") +
            "," +
            (silk ? 0.28 : 0.055) * alpha +
            ")",
        );
        line.addColorStop(1, "transparent");
        ctx.strokeStyle = line;
        ctx.lineWidth = silk ? Math.max(0.65, unit * 0.0013) : unit * 0.07;
        ctx.stroke();
      }
      glow(
        ctx,
        w * (0.52 + 0.33 * Math.sin(t)),
        h * (0.38 + 0.18 * Math.sin(2 * t)),
        unit * 0.79,
        hue,
        0.18 * power,
      );
      glow(
        ctx,
        w * (0.52 - 0.35 * Math.cos(t)),
        h * (0.64 + 0.18 * Math.cos(t)),
        unit * 0.72,
        silk ? "139,155,247" : "90,140,207",
        0.16 * power,
      );
    }
    const n = Math.ceil((dust ? 156 : sky || silk ? 45 : 92) * volume);
    for (let i = 0; i < n; i++) {
      const dot = seeds[i],
        phase = t * dot.step + dot.phase;
      const r = dot.depth;
      let px = w * dot.x + unit * (dust ? 0.09 : 0.046) * Math.sin(phase);
      let py = dust
        ? h * (1 - ((dot.y + t / TAU) % 1))
        : h * dot.y + unit * 0.061 * Math.cos(phase);
      const dist = Math.hypot(px - x, py - y) / unit;
      const bend = a * Math.exp(-dist * dist * 32);
      px += (px - x) * bend * 0.5;
      py += (py - y) * bend * 0.5;
      const edge = Math.min(
        1,
        Math.max(0, (Math.min(px, w - px, py, h - py) / unit) * 12),
      );
      const s =
        (0.55 + 1.35 * r * r) *
        (dust || silk || sky ? 0.74 : 1.23) *
        (1 + bend * 0.8) *
        Math.min(1.4, Math.max(0.65, unit / 630));
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(2 * phase + dot.phase), 2);
      const color =
        fx.kind === "fireflies" && dot.tint < 0.35 ? "132,246,199" : hue;
      const q =
        edge * (0.23 + 0.62 * pulse + 0.2 * bend) * (sky || silk ? 0.6 : 1);
      if (r > 0.32) glow(ctx, px, py, s * (dust ? 5 : 8), color, q * 0.45);
      ctx.fillStyle = "rgba(" + color + "," + q + ")";
      ctx.beginPath();
      ctx.arc(px, py, s, 0, TAU);
      ctx.fill();
    }
    if (el.current) el.current.dataset.frame = String(frame);
  }, [frame, w, h, durationInFrames, fx, pointer]);
  return (
    <AbsoluteFill>
      <canvas
        ref={el}
        width={w}
        height={h}
        style={{ width: "100%", height: "100%" }}
      />
    </AbsoluteFill>
  );
}

const cursor = (): Pointer => ({
  x: 0.5,
  y: 0.5,
  goalX: 0.5,
  goalY: 0.5,
  power: 0,
  active: false,
});
function ActiveWallpaper({ fx }: { fx: MotionFX }) {
  const el = useRef<HTMLDivElement>(null);
  const ptr = useRef(cursor());
  const [bounds, resize] = useState([0, 0]);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    const target = el.current!;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = true;
    const activity = () =>
      setRunning(visible && !document.hidden && !query.matches);
    const sizes = new ResizeObserver(() => {
      const w = target.clientWidth,
        h = target.clientHeight;
      const scale = Math.min(1.6, 1200 / Math.max(1, w), 960 / Math.max(1, h));
      resize([Math.round(w * scale), Math.round(h * scale)]);
    });
    sizes.observe(target);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      activity();
    });
    observer.observe(target);
    const leave = () => {
      ptr.current.active = false;
    };
    const move = (e: PointerEvent) => {
      const r = target.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const x = (e.clientX - r.left) / r.width,
        y = (e.clientY - r.top) / r.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) {
        leave();
        return;
      }
      Object.assign(ptr.current, { goalX: x, goalY: y, active: true });
    };
    const surface = target.parentElement!;
    if (fx.interact) {
      surface.addEventListener("pointerdown", move, { passive: true });
      surface.addEventListener("pointermove", move, { passive: true });
      surface.addEventListener("pointerleave", leave);
      surface.addEventListener("pointercancel", leave);
      surface.addEventListener("pointerup", leave);
    } else leave();
    query.addEventListener("change", activity);
    document.addEventListener("visibilitychange", activity);
    activity();
    return () => {
      query.removeEventListener("change", activity);
      document.removeEventListener("visibilitychange", activity);
      sizes.disconnect();
      observer.disconnect();
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerdown", move);
      surface.removeEventListener("pointerleave", leave);
      surface.removeEventListener("pointercancel", leave);
      surface.removeEventListener("pointerup", leave);
    };
  }, [fx.interact]);
  const input = useMemo(
    () => ({ fx, pointer: ptr.current }),
    [fx.kind, fx.speed, fx.amount, fx.interact],
  );
  return (
    <div
      ref={el}
      aria-hidden="true"
      className="liveWallpaper"
      data-motion-kind={fx.kind}
    >
      {running && bounds[0] > 0 && bounds[1] > 0 && (
        <Player
          component={AmbientScene}
          compositionWidth={bounds[0]}
          compositionHeight={bounds[1]}
          fps={24}
          durationInFrames={24 * 32}
          inputProps={input}
          loop
          autoPlay
          allowFullscreen={false}
          clickToPlay={false}
          doubleClickToFullscreen={false}
          spaceKeyToPlayOrPause={false}
          numberOfSharedAudioTags={0}
          initiallyMuted
          playbackRate={[0.55, 1, 1.55][fx.speed - 1] ?? 1}
          style={{ width: "100%", height: "100%" }}
        />
      )}
    </div>
  );
}
export function LiveWallpaper({ fx }: { fx?: MotionFX }) {
  if (!fx || fx.kind === "none" || client.settings.motion === false)
    return null;
  return <ActiveWallpaper fx={fx} />;
}
