import React, { useEffect } from "react";
import { AtSign, ChevronRight, MessagesSquare } from "lucide-react";
import { client as c, type Msg, type Room } from "./client";
import { whenViewerCloses } from "./viewer";
import { watchReceipt } from "./receipt";
import "./threadInbox.css";

import { readPosition } from "./chatAlerts";
export { readPosition };
export function readByOthers(room: Room, message: Msg) {
  const root = message.thread;
  if (!root || !room.discussions)
    return room.people.some((p) => p.uid !== c.me && p.seen >= message.seq);
  return (
    Math.max(
      room.discussions[0]?.others || 0,
      room.discussions[root]?.others || 0,
    ) >= message.seq
  );
}
export function unreadRoots(room: Room, items: Msg[]) {
  if (!room.discussions)
    return new Set<number>(
      items
        .filter(
          (m) => !m.deleted && m.thread && m.seq > room.seen && m.uid !== c.me,
        )
        .map((m) => m.thread),
    );
  return new Set(
    Object.keys(room.discussions)
      .map(Number)
      .filter((root) => !!room.discussions?.[root]?.count),
  );
}

// A jump from the unread banner should acknowledge the selected row only
// after it is on screen. The last page preloaded by the thread is unrelated.
export function useReadTarget(
  room: string,
  seq: number,
  seen: number,
  through = 0,
) {
  const online = c.connected,
    generation = c.generation;
  useEffect(() => {
    if (!online || !seq || seq <= seen) return;
    const el = document.getElementById("m" + seq);
    const box = el?.closest<HTMLElement>(".messages");
    if (!el || !box) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const { read, stop: cancel } = watchReceipt(room, () => {
      if (!el.isConnected) return 0;
      const rect = el.getBoundingClientRect(),
        area = box.getBoundingClientRect();
      if (
        rect.bottom <= area.top ||
        rect.top >= area.bottom ||
        area.height <= 0 ||
        rect.height <= 0
      )
        return 0;
      let last = seq;
      if (through > seq && !el.hasAttribute("data-context-only")) {
        // The first pending row is on screen. Batch only its visible
        // neighbours. An extra root supplied for a thread can precede a gap.
        for (
          let row = el.nextElementSibling;
          row;
          row = row.nextElementSibling
        ) {
          if (row.tagName !== "ARTICLE") continue;
          const n = Number(row.id.slice(1));
          if (!n || n > through || row.hasAttribute("data-context-only")) break;
          const r = row.getBoundingClientRect();
          if (r.top >= area.bottom || r.bottom <= area.top || !r.height) break;
          last = n;
        }
      }
      return last;
    });
    const shown = () => {
      if (!through) return read();
      clearTimeout(settle);
      settle = setTimeout(read, 140);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) shown();
      },
      { root: box },
    );
    observer.observe(el);
    const stop = whenViewerCloses(shown);
    window.addEventListener("focus", shown);
    document.addEventListener("visibilitychange", shown);
    return () => {
      cancel();
      clearTimeout(settle);
      stop();
      observer.disconnect();
      window.removeEventListener("focus", shown);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [room, seq, seen, online, through, generation]);
}

const plural = new Intl.PluralRules("ru");
function threads(n: number) {
  const form = plural.select(n);
  return n + (form === "one" ? " ветка" : form === "few" ? " ветки" : " веток");
}

export function ThreadInbox({
  room,
  open,
}: {
  room: Room;
  open: (root: number, seq: number) => void;
}) {
  if (!room.discussions) return null;
  const unread = Object.entries(room.discussions).filter(
    ([, mark]) => mark.first && mark.count,
  );
  if (!unread.length) return null;
  const [root, first] = unread.sort(
    (a, b) => (a[1].first || 0) - (b[1].first || 0),
  )[0];
  const tagged = unread
    .filter(([, mark]) => mark.mention)
    .sort((a, b) => (a[1].mention || 0) - (b[1].mention || 0));
  const count = unread.reduce((sum, [, m]) => sum + (m.count || 0), 0);
  const tags = tagged.reduce((sum, [, m]) => sum + (m.mentions || 0), 0);
  const title =
    "Новых комментариев · " + count + " · " + threads(unread.length);
  return (
    <div className="threadInbox">
      <button
        type="button"
        className="inboxFirst"
        title={title}
        aria-label="Новые комментарии"
        aria-description={title}
        onClick={() => open(Number(root), first.first!)}
      >
        <MessagesSquare size={17} />
        <strong>Комментарии</strong>
        <span className="inboxCount">{count}</span>
        <span className="inboxGroups">{threads(unread.length)}</span>
        <ChevronRight className="inboxArrow" size={15} />
      </button>
      {tags > 0 && (
        <button
          type="button"
          title={"Упоминания в ветках · " + tags}
          aria-label="Упоминания в ветках"
          aria-description={"Упоминаний · " + tags}
          className="inboxTag"
          onClick={() => open(Number(tagged[0][0]), tagged[0][1].mention!)}
        >
          <AtSign size={15} />
          {tags}
          <ChevronRight size={13} />
        </button>
      )}
    </div>
  );
}
