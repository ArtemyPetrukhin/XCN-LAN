export type Row = Record<string, any>;
export type Room = Row & {
  id: string;
  kind: string;
  title: string;
  people: Row[];
  unread: number;
};
export type Msg = Row & {
  seq: number;
  cid: string;
  uid: string;
  room: string;
  time: string;
  text: string;
};
export type Folder = {
  id: string;
  title: string;
  color: string;
  ids: string[];
  sort: number;
  hide: boolean;
};
export const defaultFolders: Folder[] = [
  "Все",
  "Личные",
  "Работа",
  "Семья",
].map((title, i) => ({
  id: ["all", "private", "work", "family"][i],
  title,
  ids: [],
  sort: 0,
  hide: false,
  color: ["#afb0b8", "#5faeff", "#b378ff", "#53d574"][i],
}));
export const uuid = () =>
  crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n, i) =>
    (i === 6 ? 64 + (n % 16) : i === 8 ? 128 + (n % 64) : n)
      .toString(16)
      .padStart(2, "0"),
  )
    .join("")
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
export const fileURL = (id: string, preview = false) =>
  "/api/v1/file/" + id + (preview ? "?preview" : "");
const db = new Promise<IDBDatabase>((resolve, reject) => {
  const q = indexedDB.open("xcn", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("account");
  q.onsuccess = () => resolve(q.result);
  q.onerror = () => reject(q.error);
});
async function disk(k: string, v?: Row | null) {
  const store = (await db)
    .transaction("account", v === undefined ? "readonly" : "readwrite")
    .objectStore("account");
  const q =
    v === undefined ? store.get(k) : v ? store.put(v, k) : store.delete(k);
  return new Promise<any>((ok, no) => {
    q.onsuccess = () => ok(q.result);
    q.onerror = () => no(q.error);
  });
}
let version = 0;
const listeners = new Set<() => void>();
export const update = () => {
  version++;
  listeners.forEach((f) => f());
};
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const snapshot = () => version;
let toastTimer: number;
export const say = (msg: any) => {
  client.tip = String(msg?.message ?? msg);
  update();
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    client.tip = "";
    update();
  }, 4000);
};
class Client {
  node = "";
  space = "";
  status = "Подключаемся…";
  tip = "";
  last = "";
  device = "";
  me = "";
  room = "";
  owner = "";
  cursor = 0;
  login = false;
  users: Row[] = [];
  rooms: Room[] = [];
  messages: Msg[] = [];
  tickets: Row[] = [];
  devices: Row[] = [];
  settings: Row = {};
  private pendingPrefs = new Map<string, unknown>();
  private prefTimers = new Map<string, number>();
  private writing = new Set<string>();
  drafts: Record<string, string> = {};
  queue: Row[] = [];
  typing = "";
  typingTimer = 0;
  together = false;
  wave?: (x: number) => void;
  ws?: WebSocket;
  retry = 0;
  timer = 0;
  heartbeat = 0;
  lastEvent = 0;
  generation = 0;
  syncing = false;
  dirty = false;
  flushing = false;
  reset = false;
  get key() {
    return this.node + ":" + this.me;
  }
  get folders(): Folder[] {
    return this.settings.folders ?? defaultFolders;
  }
  user(id: string) {
    return (
      this.users.find((x) => x.id === id) ?? { name: "Участник", nick: "" }
    );
  }
  chat(id: string) {
    return this.rooms.find((x) => x.id === id);
  }
  title(r?: Room) {
    return (
      r?.title || this.user(r?.people.find((x) => x.uid !== this.me)?.uid).name
    );
  }
  inRoom(id: string) {
    return this.messages.filter((x) => x.room === id && !x.deleted);
  }
  cache() {
    if (this.me)
      disk(this.key, { drafts: this.drafts, queue: this.queue }).catch(() =>
        say("Хранилище недоступно. Сохраните черновик перед перезагрузкой."),
      );
  }
  async api(op: string, data: Row = {}): Promise<Row> {
    const ac = new AbortController(),
      t = setTimeout(() => ac.abort(), 15000);
    try {
      const req = await fetch("/api/v1", {
        method: "POST",
        headers: { "X-XCN": this.node, "Content-Type": "application/json" },
        body: JSON.stringify({ op, ...data }),
        signal: ac.signal,
      });
      const result = await req.json();
      if (!req.ok) {
        if (req.status === 401) this.exit();
        throw Object.assign(new Error(result.error), { code: req.status });
      }
      return result;
    } finally {
      clearTimeout(t);
    }
  }
  action(op: string, data: Row = {}) {
    return this.api(op, data)
      .then((v) => {
        this.sync();
        return v;
      })
      .catch((e) => {
        say(e);
        return null;
      });
  }
  pref(key: string, value: any) {
    this.settings = { ...this.settings, [key]: value };
    update();
    // Keep live previews during sync, coalesce slider drags, serialize writes
    // per setting so an older response can never undo the last adjustment.
    this.pendingPrefs.set(key, value);
    if (this.writing.has(key)) return;
    clearTimeout(this.prefTimers.get(key));
    this.prefTimers.set(
      key,
      window.setTimeout(
        () => this.writePref(key),
        key === "size" || key === "chatStyle" ? 100 : 0,
      ),
    );
  }
  private async writePref(key: string) {
    const account = this.key;
    this.writing.add(key);
    try {
      while (this.pendingPrefs.has(key)) {
        const value = this.pendingPrefs.get(key);
        try {
          await this.api("prefs", { key, value });
        } catch (e) {
          say(e);
        }
        if (this.key !== account) return;
        if (this.pendingPrefs.get(key) === value) this.pendingPrefs.delete(key);
      }
    } finally {
      if (this.key === account) {
        this.writing.delete(key);
        this.sync();
      }
    }
  }
  exit() {
    if (this.me) disk(this.key, null).catch(() => {});
    this.generation++;
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
    this.ws?.close();
    this.me = "";
    this.room = "";
    this.cursor = 0;
    this.settings = {};
    this.prefTimers.forEach((timer) => clearTimeout(timer));
    this.prefTimers.clear();
    this.pendingPrefs.clear();
    this.writing.clear();
    this.messages = [];
    this.users = [];
    this.devices = [];
    this.rooms = [];
    this.tickets = [];
    this.queue = [];
    this.drafts = {};
    this.login = true;
    this.status = "Войдите в пространство";
    update();
  }
  async logout() {
    try {
      await this.api("logout");
      this.exit();
      location.replace("/");
    } catch (e) {
      say(e);
    }
  }
  async connect() {
    const g = ++this.generation;
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
    this.ws?.close();
    this.status = "Подключаемся…";
    this.together = false;
    update();
    const ac = new AbortController(),
      timeout = setTimeout(() => ac.abort(), 8000);
    try {
      const h = await (await fetch("/health", { signal: ac.signal })).json();
      if (g !== this.generation) return;
      if (h.version !== 1) {
        this.status = "Другая версия сервера";
        update();
        return;
      }
      if (this.node && this.node !== h.node) {
        this.exit();
        this.space = "";
        this.status = "Узел изменился. Перезагрузите страницу";
        update();
        return;
      }
      this.space = h.space;
      this.node = h.node;
      const data = await this.api("sync", { cursor: this.cursor });
      if (g !== this.generation) return;
      if (!this.me) {
        this.me = data.me;
        try {
          const local = await disk(this.key);
          if (local) {
            this.drafts = local.drafts;
            this.queue = local.queue;
          }
        } catch {
          say("Нет доступа к IndexedDB");
        }
      }
      this.login = false;
      this.merge(data);
      const ws = (this.ws = new WebSocket(
        (location.protocol === "https:" ? "wss:" : "ws:") +
          "//" +
          location.host +
          "/ws",
      ));
      ws.onopen = () => {
        if (g !== this.generation) return ws.close();
        this.lastEvent = Date.now();
        this.retry = 0;
        this.status = "В сети";
        this.last = new Date().toLocaleTimeString("ru");
        update();
        this.show(this.room);
        this.sync();
        this.flush();
        this.heartbeat = window.setInterval(() => {
          if (Date.now() - this.lastEvent > 37000) this.connect();
          else this.emit("ping");
        }, 12000);
      };
      ws.onmessage = (e) => {
        if (g !== this.generation) return;
        this.lastEvent = Date.now();
        const a = JSON.parse(e.data);
        if (a.op === "sync") {
          this.sync();
          return;
        }
        if (a.room !== this.room) return;
        if (a.op === "typing") {
          this.typing = this.user(a.uid).name + " печатает…";
          clearTimeout(this.typingTimer);
          this.typingTimer = window.setTimeout(() => {
            this.typing = "";
            update();
          }, 2600);
        }
        if (a.op === "together") this.together = a.value;
        if (a.op === "wave") this.wave?.(a.x);
        update();
      };
      ws.onclose = () => {
        if (g === this.generation) this.offline();
      };
    } catch (e: any) {
      if (g === this.generation && e.code !== 401) this.offline();
    } finally {
      clearTimeout(timeout);
    }
  }
  offline() {
    this.status = "Нет связи";
    this.together = false;
    update();
    clearInterval(this.heartbeat);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(
      () => this.connect(),
      Math.min(20000, 700 * 2 ** this.retry++) + Math.random() * 600,
    );
  }
  emit(op: string, x?: number) {
    if (this.ws?.readyState === 1)
      this.ws.send(JSON.stringify({ op, room: this.room, x }));
  }
  show(room: string) {
    this.room = room;
    this.typing = "";
    this.together = false;
    this.emit("open");
    update();
  }
  merge(d: Row) {
    const old = this.cursor,
      existing = this.rooms.map((r) => r.id),
      latest = this.messages.at(-1)?.seq || 0;
    const prev = this.settings.together;
    for (const k of [
      "owner",
      "me",
      "cursor",
      "settings",
      "tickets",
      "devices",
      "device",
      "users",
      "rooms",
    ] as const)
      (this as Row)[k] = d[k];
    for (const [key, value] of this.pendingPrefs) this.settings[key] = value;
    if (!d.full && this.rooms.some((r) => !existing.includes(r.id)))
      this.reset = true;
    if (d.full) this.messages = [];
    this.messages = this.messages.filter((m) => this.chat(m.room));
    this.mergeMessages(d.messages);
    if (prev !== this.settings.together) this.emit("open");
    for (const r of this.rooms) {
      const m = this.messages.findLast((x) => x.room === r.id);
      if (m && m.seq > r.got)
        this.api("ack", { room: r.id, seq: m.seq }).catch(() => {});
      if (
        old &&
        m &&
        m.seq > latest &&
        m.uid !== this.me &&
        !r.mute &&
        !m.silent &&
        r.id !== this.room &&
        this.settings.notify !== false
      )
        say(this.title(r) + (m.mentions?.includes(this.me) ? " · Вас упомянули" : " · Новое сообщение"));
    }
    update();
  }
  mergeMessages(list: Msg[]) {
    const index = new Map(this.messages.map((m) => [m.seq, m]));
    list.forEach((m) => {
      // A context-only refresh must not disqualify an ordinary history row
      // that this client already paged in.
      const previous = index.get(m.seq);
      index.set(m.seq, m.contextOnly && previous && !previous.contextOnly
        ? { ...m, contextOnly: false }
        : m);
    });
    this.messages = Array.from(index.values()).sort((a, b) => a.seq - b.seq);
    update();
  }
  async sync() {
    if (!this.me) return;
    if (this.syncing) {
      this.dirty = true;
      return;
    }
    const g = this.generation;
    this.syncing = true;
    try {
      do {
        this.dirty = false;
        const cursor = this.reset ? 0 : this.cursor;
        this.reset = false;
        const d = await this.api("sync", { cursor });
        if (g !== this.generation) return;
        this.merge(d);
      } while (this.dirty || this.reset);
    } catch {
      if (g === this.generation) this.ws?.close();
    } finally {
      this.syncing = false;
      if (this.dirty) this.sync();
    }
  }
  enqueue(data: Row) {
    this.queue.push({ ...data, cid: uuid() });
    this.cache();
    update();
    this.flush();
  }
  async flush() {
    if (this.flushing || !this.me || this.status !== "В сети") return;
    this.flushing = true;
    try {
      while (this.queue.length) {
        const item = this.queue.find((x) => !x.error);
        if (!item) break;
        try {
          await this.api("send", item);
          this.queue = this.queue.filter((x) => x.cid !== item.cid);
          this.sync();
        } catch (e: any) {
          if (!e.code || e.code < 100 || e.code >= 500) {
            this.ws?.close();
            break;
          }
          item.error = e.message;
        }
        this.cache();
        update();
      }
    } finally {
      this.flushing = false;
    }
  }
}
export const client = new Client();
addEventListener("online", () => client.connect());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (client.ws?.readyState === 1)
      client.ws.send(JSON.stringify({ op: "open", room: "" }));
  } else client.connect();
});
addEventListener("pageshow", (e) => {
  if (e.persisted) client.connect();
});
client.connect();
