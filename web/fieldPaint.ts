// Shared by the Remotion composition and its still posters. All distances
// are local to the scene. Angle zero and 2π produce the same drawing.
export type FieldKind = "relief" | "wind";
export type FieldPointer = { x: number; y: number; power: number };
const tau = 2 * Math.PI;
const { sin, cos, exp, max, min } = Math;
const rgba = (rgb: string, a: number) => "rgba(" + rgb + "," + min(1, a) + ")";
function wash(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rgb: string,
  a: number,
) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(rgb, a));
  g.addColorStop(1, rgba(rgb, 0));
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}
export function paintField(
  c: CanvasRenderingContext2D,
  kind: FieldKind,
  t: number,
  volume: number,
  light: boolean,
  p: FieldPointer,
) {
  const { width: w, height: h } = c.canvas;
  const unit = min(w, h);
  if (unit < 1) return;
  const scale = unit < 210 ? 1.18 : max(0.65, min(1.7, unit / 550));
  const opacity = 0.34 + 0.66 * volume;
  const short = unit < 210;
  c.save();
  c.lineJoin = "round";
  c.lineCap = "round";
  if (kind === "relief") {
    const ranges = short ? 9 : Math.round(9 + 18 * volume);
    const samples = short ? 56 : 104;
    const inks = light
      ? ["19,110,123", "65,86,149"]
      : ["107,223,209", "139,181,255"];
    for (let i = 0; i < 2; i++) {
      const phase = t + i * 2.35;
      const cx = (i === 0 ? 0.15 : 0.88) * w + unit * 0.056 * sin(phase);
      const cy = (i === 0 ? 0.26 : 0.79) * h + unit * 0.06 * cos(phase);
      const tilt = (i === 0 ? -0.54 : -0.85) + 0.14 * sin(phase);
      const ct = cos(tilt),
        st = sin(tilt);
      const color = inks[i];
      wash(c, cx, cy, unit * 0.65, color, 0.165 * opacity);
      for (let layer = 0; layer < ranges; layer++) {
        const k = layer / (ranges - 1);
        const radius = unit * (0.052 + 0.55 * k);
        const alpha =
          (0.72 + 0.28 * cos(phase + 4 * k)) * (1 - k ** 3) * opacity;
        let dotX = 0,
          dotY = 0;
        c.beginPath();
        // Closed, nested coastlines. An extra analytic sample puts the light
        // exactly on its path, without jumping from vertex to vertex.
        for (let j = 0; j <= samples; j++) {
          const theta =
            j === samples ? phase + 1.7 * layer : (tau * j) / samples;
          const q =
            radius *
            (1 +
              0.137 * sin(3 * theta + phase + 0.8 * k) +
              0.07 * cos(5 * theta - 2 * phase + k) +
              0.028 * sin(8 * theta + phase));
          const u = q * cos(theta) * 1.29,
            v = q * sin(theta) * 0.78;
          let x = cx + ct * u - st * v,
            y = cy + st * u + ct * v;
          const dx = x - p.x,
            dy = y - p.y;
          const factor =
            p.power * 0.38 * exp((-16 * (dx * dx + dy * dy)) / (unit * unit));
          x += dx * factor;
          y += dy * factor;
          if (j === samples) {
            dotX = x;
            dotY = y;
          } else if (j === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        c.closePath();
        const marked = layer % 5 === 2;
        c.strokeStyle = rgba(color, alpha * (marked ? 0.67 : 0.38));
        c.lineWidth = scale * (marked ? 1.55 : 1);
        c.stroke();
        if (marked && k < 0.82) {
          wash(c, dotX, dotY, scale * 11, color, alpha * 0.43);
          c.fillStyle = rgba(color, alpha + 0.22);
          c.beginPath();
          c.arc(dotX, dotY, 2 * scale, 0, tau);
          c.fill();
        }
      }
    }
  } else {
    const colors = light
      ? ["137,77,46", "65,83,136"]
      : ["243,192,138", "158,187,240"];
    const step = max(
      short ? 13 : 18,
      Math.sqrt((w * h) / (short ? 108 : 290 + 620 * volume)),
    );
    const columns = Math.ceil(w / step),
      rows = Math.ceil(h / step);
    const paths = Array.from({ length: 16 }, () => new Path2D());
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const x = ((col + 0.5) * w) / columns,
          y = ((row + 0.5) * h) / rows;
        const u = x / w,
          v = y / h;
        const wave =
          sin(5 * u + 2.7 * v + t) + 0.56 * cos(8 * v - 2 * t + 3 * u);
        const spin = 0.47 * wave + 0.4 * cos(6 * u - 2 * v - t) - 0.48;
        const dx = (x - p.x) / unit,
          dy = (y - p.y) / unit;
        const influence = p.power * exp(-12 * (dx * dx + dy * dy));
        const angle = spin + influence * 2.1;
        const crest = 0.5 + 0.5 * cos(8 * v - 4 * u + wave - 2 * t);
        const length = step * (0.074 + 0.233 * crest + 0.07 * influence);
        const vx = length * cos(angle),
          vy = length * sin(angle);
        const level = Math.min(
          15,
          Math.floor(2 + 11.2 * crest + 5.2 * influence),
        );
        const path = paths[level];
        path.moveTo(x - vx, y - vy);
        path.lineTo(x + vx, y + vy);
      }
    }
    // One moving gradient avoids a sudden hue change as a stroke crosses
    // the boundary between the warm and cool halves of the field.
    const drift = 0.14 * w * sin(t);
    const ink = c.createLinearGradient(
      drift + 0.2 * w,
      h * 0.78,
      drift + 0.8 * w,
      h * 0.22,
    );
    ink.addColorStop(0, rgba(colors[0], 1));
    ink.addColorStop(1, rgba(colors[1], 1));
    // Stroke the alpha mask first. Applying the gradient to the field
    // once avoids a full-size temporary surface per stroke in WebKit.
    c.save();
    c.strokeStyle = "#fff";
    paths.forEach((path, i) => {
      c.globalAlpha = opacity * (0.13 + i * 0.0385);
      c.lineWidth = scale * (1.2 + i * 0.0585);
      c.stroke(path);
    });
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-in";
    c.fillStyle = ink;
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = "destination-over";
    wash(
      c,
      w * 0.83,
      h * (0.26 + 0.13 * cos(t)),
      unit * 0.68,
      colors[1],
      0.118 * opacity,
    );
    wash(
      c,
      w * 0.19,
      h * (0.65 + 0.13 * sin(t)),
      unit * 0.58,
      colors[0],
      0.125 * opacity,
    );
    c.restore();
  }
  if (p.power > 0.01)
    wash(
      c,
      p.x,
      p.y,
      unit * 0.28,
      light ? "79,142,180" : "165,237,245",
      opacity * p.power * 0.23,
    );
  c.restore();
}
