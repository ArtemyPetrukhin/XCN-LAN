import { useEffect, useState, useSyncExternalStore } from "react";
import { observeViewer, viewerVisible } from "./viewer";
import { client } from "./client";

export type MotionFX = {
  kind: "fireflies" | "aurora" | "silk" | "dust" | "relief" | "wind" | "none";
  speed: number;
  amount: number;
  interact: boolean;
};
type Renderer = typeof import("./WallpaperPlayer");
let renderer: Renderer | undefined;

function AnimatedWallpaper({ fx, paused }: { fx: MotionFX; paused: boolean }) {
  const covered = useSyncExternalStore(observeViewer, viewerVisible);
  const [hidden, hide] = useState(document.hidden);
  const [active, setActive] = useState<Renderer | undefined>(() =>
    document.hidden ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? undefined
      : renderer,
  );
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false;
    let loading = false;
    const refresh = () => {
      if (disposed) return;
      hide(document.hidden);
      if (query.matches) {
        setActive(undefined);
        return;
      }
      // A covered tab can retain its last frame, but should not fetch the
      // player if it has never displayed an animation.
      if (document.hidden) return;
      if (renderer) {
        setActive(renderer);
        return;
      }
      if (loading) return;
      loading = true;
      // An open tab can outlive the host's release or lose Wi-Fi during
      // login. The wallpaper is optional; keep the static design and chat.
      void import("./WallpaperPlayer").then(
        (module) => {
          loading = false;
          renderer = module;
          refresh();
        },
        () => {
          loading = false;
        },
      );
    };
    query.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    refresh();
    return () => {
      disposed = true;
      query.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);
  return active ? (
    <active.ActiveWallpaper fx={fx} paused={paused || hidden || covered} />
  ) : null;
}

export function LiveWallpaper({
  fx,
  paused = false,
}: {
  fx?: MotionFX;
  paused?: boolean;
}) {
  if (!fx || fx.kind === "none" || client.settings.motion === false)
    return null;
  return <AnimatedWallpaper fx={fx} paused={paused} />;
}
