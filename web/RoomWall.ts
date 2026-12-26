import { wallCache, type WallOptions } from "./accountCache";
type Scope = { account: string; device: string; room: string };
export type PersonalWall = { url: string; options: WallOptions };
export const initialWall = {
  visible: true,
  brightness: 65,
  blur: 0,
  position: 50,
};

// Only the current conversation retains a decoded image. Every operation
// belongs to the exact scope object that started it, even after A → B → A.
export class RoomWall {
  private scope?: Scope;
  private photo?: PersonalWall;
  private ticket = 0;
  private channel?: BroadcastChannel;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  get = (room: string) => (this.scope?.room === room ? this.photo : undefined);
  private show(photo?: PersonalWall) {
    if (this.photo && this.photo.url !== photo?.url)
      URL.revokeObjectURL(this.photo.url);
    this.photo = photo;
    for (const notify of this.listeners) notify();
  }
  private display(bytes: ArrayBuffer, options: WallOptions) {
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
    this.show({ url, options });
  }
  private signal(scope: Scope) {
    this.channel?.postMessage({ device: scope.device, room: scope.room });
  }
  open(account = "", device = "", room = "") {
    if (
      this.scope?.room === room &&
      this.scope.account === account &&
      this.scope.device === device
    )
      return;
    this.scope = undefined;
    this.ticket++;
    this.show();
    if (!room || !account || !device) {
      this.channel?.close();
      this.channel = undefined;
      return;
    }
    const scope = (this.scope = { account, device, room });
    if (!this.channel && typeof BroadcastChannel !== "undefined") {
      try {
        this.channel = new BroadcastChannel("xcn-room-wall");
        this.channel.onmessage = ({ data }) => {
          const s = this.scope;
          if (s && data?.device === s.device && data.room === s.room)
            void this.load(s);
        };
      } catch {}
    }
    void this.load(scope);
  }
  private async load(s: Scope) {
    const version = ++this.ticket;
    try {
      const data = await wallCache(
        s.account,
        s.device,
        s.room,
        undefined,
        this.photo?.options.id,
      );
      if (this.scope !== s || version !== this.ticket) return;
      if (data?.bytes) this.display(data.bytes, data.options);
      else if (data && this.photo?.options.id === data.options.id)
        this.show({ ...this.photo, options: data.options });
      else this.show();
    } catch {
      // A browser that blocks local storage can still open the chat.
    }
  }
  async replace(room: string, id: string, bytes: Promise<ArrayBuffer>) {
    const s = this.scope;
    const expected = this.photo?.options.id || "";
    const data = { options: { ...initialWall, id }, bytes: await bytes };
    if (!s || s !== this.scope || s.room !== room) return;
    const version = ++this.ticket;
    try {
      await wallCache(s.account, s.device, s.room, {
        kind: "put",
        expected,
        data,
      });
      this.signal(s);
      if (version === this.ticket) this.display(data.bytes, data.options);
    } catch (e) {
      if (s === this.scope) void this.load(s);
      throw e;
    }
  }
  async adjust(room: string, patch: Partial<typeof initialWall>) {
    const s = this.scope,
      photo = this.photo;
    if (!s || s.room !== room || !photo) return;
    const options = { ...photo.options, ...patch };
    const version = ++this.ticket;
    this.show({ ...photo, options });
    try {
      const stored = await wallCache(s.account, s.device, s.room, {
        kind: "adjust",
        expected: photo.options.id,
        patch,
      });
      if (version === this.ticket && stored) {
        this.show({ ...photo, options: stored.options });
        this.signal(s);
      }
    } catch (e) {
      if (version === this.ticket) void this.load(s);
      throw e;
    }
  }
  async remove(room: string) {
    const s = this.scope,
      photo = this.photo;
    if (!s || s.room !== room || !photo) return;
    const version = ++this.ticket;
    try {
      await wallCache(s.account, s.device, s.room, {
        kind: "delete",
        expected: photo.options.id,
      });
      this.signal(s);
      if (version === this.ticket) this.show();
    } catch (e) {
      if (version === this.ticket) void this.load(s);
      throw e;
    }
  }
  drop(account: string, device: string, room: string) {
    if (this.scope?.room === room) this.open();
    void wallCache(account, device, room, { kind: "delete" }).catch(() => {});
  }
}
