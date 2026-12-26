import type { Room, Msg, Row } from "./client";
type Send = (op: string, data: Row) => Promise<Row>;

// This is a transport-local delivery queue, never a read receipt. Every
// snapshot is authoritative on membership. A new session starts empty.
export class Deliveries {
  private lifetime = 0;
  private sending = false;
  private batched = false;
  private queued = new Map<string, number>();
  private confirmed = new Map<string, number>();
  constructor(private send: Send) {}
  clear() {
    this.lifetime++;
    this.sending = false;
    this.queued.clear();
    this.confirmed.clear();
  }
  update(rooms: Room[], messages: Msg[], batched: boolean) {
    this.batched = batched;
    const overview = new Map(rooms.map((r) => [r.id, r.got]));
    for (const [id, seq] of this.confirmed) {
      const got = overview.get(id);
      if (got === undefined || got >= seq) this.confirmed.delete(id);
    }
    const next = new Map<string, number>();
    // The timeline is ordered by server sequence. Visit it once for the
    // entire chat list, never once per room.
    for (let i = messages.length - 1; i >= 0 && overview.size; i--) {
      const { room, seq } = messages[i];
      const got = overview.get(room);
      if (got === undefined) continue;
      overview.delete(room);
      if (seq > got && seq > (this.confirmed.get(room) || 0))
        next.set(room, seq);
    }
    this.queued = next;
    if (next.size && !this.sending) void this.flush();
  }
  private async flush() {
    const lifetime = this.lifetime;
    this.sending = true;
    let attempt = 0;
    try {
      while (lifetime === this.lifetime && this.queued.size) {
        const batch = [...this.queued].slice(0, this.batched ? 128 : 1);
        try {
          if (this.batched)
            await this.send("delivered", { items: Object.fromEntries(batch) });
          else await this.send("ack", { room: batch[0][0], seq: batch[0][1] });
        } catch (e: any) {
          if (lifetime !== this.lifetime) return;
          if (++attempt <= 3 && (!e?.code || e.code >= 500)) {
            await new Promise((resolve) =>
              setTimeout(resolve, 250 * 2 ** (attempt - 1)),
            );
            continue;
          }
          // A bad legacy destination cannot strand other conversations.
          // A new snapshot reoffers any delivery still missing at the hub.
          for (const [id, seq] of batch)
            if (this.queued.get(id) === seq) this.queued.delete(id);
          attempt = 0;
          continue;
        }
        if (lifetime !== this.lifetime) return;
        attempt = 0;
        for (const [id, seq] of batch) {
          if (this.queued.get(id) === seq) {
            this.queued.delete(id);
            this.confirmed.set(id, seq);
          }
        }
      }
    } finally {
      if (lifetime === this.lifetime) this.sending = false;
    }
  }
}
