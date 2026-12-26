import { useLayoutEffect, useRef } from "react";
import { type Folder } from "./client";

type Props = {
  folders: Folder[];
  current: string;
  choose: (id: string) => void;
};
export function FolderTabs({ folders, current, choose }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const labels = JSON.stringify(folders.map((f) => [f.id, f.title]));
  useLayoutEffect(() => {
    const row = strip.current;
    if (!row) return;
    const fade = () => {
      const more = row.scrollWidth - row.clientWidth - row.scrollLeft;
      row.style.setProperty("--fade-left", row.scrollLeft > 1 ? "14px" : "0px");
      row.style.setProperty("--fade-right", more > 1 ? "14px" : "0px");
    };
    const reveal = () => {
      const chip = row.querySelector<HTMLButtonElement>("[aria-pressed=true]");
      if (chip) {
        const rect = chip.getBoundingClientRect(),
          area = row.getBoundingClientRect();
        if (rect.left < area.left + 16)
          row.scrollLeft += rect.left - area.left - 16;
        else if (rect.right > area.right - 16)
          row.scrollLeft += rect.right - area.right + 16;
      }
      fade();
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY)
        return;
      const origin = row.scrollLeft;
      const step =
        event.deltaMode === 1
          ? 20
          : event.deltaMode === 2
            ? row.clientWidth
            : 1;
      row.scrollLeft += event.deltaY * step;
      if (row.scrollLeft !== origin) event.preventDefault();
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    row.addEventListener("scroll", fade, { passive: true });
    row.addEventListener("wheel", wheel, { passive: false });
    reveal();
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", fade);
      row.removeEventListener("wheel", wheel);
    };
  }, [labels, current]);
  return (
    <div
      className="chips chatFolders"
      ref={strip}
      role="group"
      aria-label="Папки списка чатов"
    >
      {folders.map((folder, index) => (
        <button
          key={folder.id}
          type="button"
          className={folder.id === current ? "chosen" : ""}
          aria-pressed={folder.id === current}
          title={folder.title}
          onClick={() => choose(folder.id)}
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            const delta =
              e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!delta && e.key !== "Home" && e.key !== "End") return;
            e.preventDefault();
            const next = delta
              ? (index + delta + folders.length) % folders.length
              : e.key === "Home"
                ? 0
                : folders.length - 1;
            strip.current
              ?.querySelectorAll("button")
              [next]?.focus({ preventScroll: true });
            choose(folders[next].id);
          }}
        >
          <span>{folder.title}</span>
        </button>
      ))}
    </div>
  );
}
