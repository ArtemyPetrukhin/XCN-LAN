import { useLayoutEffect, useRef } from "react";
import { paintField, type FieldKind } from "./fieldPaint";
export function FieldPoster({ kind }: { kind: FieldKind }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    paintField(c, kind, 0.73, 1, false, { x: 0, y: 0, power: 0 });
  }, [kind]);
  return (
    <canvas
      width={310}
      height={165}
      aria-hidden
      ref={ref}
      className="fieldPoster"
    />
  );
}
