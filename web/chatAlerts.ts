import type { Msg, Room } from "./client";

export type AlertMode = "all" | "important" | "off";
export type AlertKind = "message" | "comment" | "reply" | "mention";
export interface ChatAlert {
  room: string;
  seq: number;
  thread: number;
  kind: AlertKind;
  until: number;
}

export function alertMode(room: Room): AlertMode {
  return room.alerts === "important" ? "important" : room.mute ? "off" : "all";
}

// Shared by the reading indicators and incoming alert filtering. A receipt
// from a different device in a discussion must not cover the main timeline.
export function readPosition(room: Room, thread: number) {
  if (!thread || !room.discussions) return Number(room.seen || 0);
  return Math.max(
    room.discussions[0]?.seen || 0,
    room.discussions[thread]?.seen || 0,
  );
}

const priority: Record<AlertKind, number> = {
  message: 0,
  comment: 1,
  reply: 2,
  mention: 3,
};
const prefer = (a: ChatAlert, b: ChatAlert) =>
  priority[a.kind] !== priority[b.kind]
    ? priority[a.kind] > priority[b.kind]
    : a.seq > b.seq;

function classify(
  m: Msg,
  room: Room,
  me: string,
  parent?: Msg,
): AlertKind | undefined {
  const mode = alertMode(room);
  if (
    mode === "off" ||
    room.kind === "saved" ||
    m.silent ||
    m.deleted ||
    m.uid === me ||
    m.seq <= readPosition(room, m.thread || 0) ||
    parent?.deleted
  )
    return;
  if (m.mentions?.includes(me)) return "mention";
  if (m.reply && m.author === me) return "reply";
  if (m.thread && parent?.room === m.room && parent.uid === me)
    return "comment";
  if (mode === "all") return "message";
}

// Keep only the highest-priority fresh event per chat. These entries are
// ephemeral and contain no message previews, names or attachment URLs.
export class AlertInbox {
  private pending = new Map<string, ChatAlert>();
  private highWater = 0;
  private room = "";
  private chatList = false;
  private thread = 0;
  private timer = 0;
  constructor(private refresh: () => void) {}
  get top() {
    let result: ChatAlert | undefined;
    for (const entry of this.pending.values()) {
      if (!result || prefer(entry, result)) result = entry;
    }
    return result;
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.pending.size) return;
    const next = Math.min(
      ...Array.from(this.pending.values(), (item) => item.until),
    );
    this.timer = window.setTimeout(
      () => {
        const now = Date.now();
        for (const [id, item] of this.pending)
          if (item.until <= now) this.pending.delete(id);
        this.schedule();
        this.refresh();
      },
      Math.max(0, next - Date.now()),
    );
  }
  clear(reset = false) {
    if (reset) {
      this.highWater = 0;
      this.room = "";
      this.chatList = false;
      this.thread = 0;
    }
    clearTimeout(this.timer);
    this.pending.clear();
  }
  dismiss(item: ChatAlert) {
    if (this.pending.get(item.room) !== item) return;
    this.pending.delete(item.room);
    this.schedule();
    this.refresh();
  }
  viewing(room: string, thread: number, list: boolean) {
    this.chatList = list;
    this.room = room;
    this.thread = thread;
    if (list) {
      let changed = false;
      for (const [id, item] of this.pending) {
        if (item.kind === "message") {
          this.pending.delete(id);
          changed = true;
        }
      }
      if (changed) {
        this.schedule();
        this.refresh();
      }
    }
    const item = this.pending.get(room);
    if (item?.thread === thread) this.dismiss(item);
  }
  merge(
    me: string,
    rooms: Room[],
    messages: Msg[],
    delta: Msg[],
    previous: Set<string>,
    active: boolean,
    enabled: boolean,
  ) {
    const before = this.highWater;
    for (const m of delta) this.highWater = Math.max(this.highWater, m.seq);
    if (!enabled || !active) {
      this.clear();
      return;
    }
    if (!delta.length && !this.pending.size) return;
    const byRoom = new Map(rooms.map((r) => [r.id, r]));
    // Only look up parents and outstanding notifications when needed.
    const affected = new Set<number>();
    const fresh: Msg[] = [];
    for (const m of delta) {
      if (
        m.seq <= before ||
        !previous.has(m.room) ||
        m.uid === me ||
        m.deleted ||
        m.silent
      )
        continue;
      if (m.room === this.room && (m.thread || 0) === this.thread) continue;
      fresh.push(m);
      if (m.thread) affected.add(m.thread);
    }
    for (const item of this.pending.values()) {
      affected.add(item.seq);
      if (item.thread) affected.add(item.thread);
    }
    const context = new Map<number, Msg>();
    if (affected.size)
      for (const m of messages) if (affected.has(m.seq)) context.set(m.seq, m);
    const now = Date.now();
    for (const [id, item] of this.pending) {
      const room = byRoom.get(id),
        message = context.get(item.seq);
      if (
        !room ||
        !message ||
        item.until <= now ||
        classify(message, room, me, context.get(item.thread)) !== item.kind
      )
        this.pending.delete(id);
    }
    for (const m of fresh) {
      const room = byRoom.get(m.room);
      if (!room) continue;
      const kind = classify(m, room, me, context.get(m.thread));
      if (!kind || (this.chatList && kind === "message")) continue;
      const incoming: ChatAlert = {
        room: m.room,
        seq: m.seq,
        thread: m.thread || 0,
        kind,
        until: now + 8000,
      };
      const current = this.pending.get(m.room);
      if (!current || prefer(incoming, current))
        this.pending.set(m.room, incoming);
    }
    this.schedule();
  }
}
