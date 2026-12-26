import { AlertInbox, type AlertMode } from "./chatAlerts";
import { AvatarSync, withAvatar } from "./avatarSync";
import { RoomWall } from "./RoomWall";
import { EditSessions } from "./editSessions";
import { Uploads } from "./uploads";
import { Deliveries } from "./deliveries";
import { messageBody } from "./messageText";
import { localAccount, restoreFailure, type Change } from "./accountCache";
import { forgetEntry, forgetRequest } from "./entryLinks";
export type Row = Record<string, any>;

// Some WebKit failures (bad JSON, network interruption, timed-out fetch)
// carry a numeric DOMException code. Reserve .code for actual HTTP statuses
// so a lost response keeps the original request ID on an idempotent retry.
async function commandResult(response: Response): Promise<Row> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    // Keep the HTTP status for a denial, including a revoked session with
    // an unreadable body. A truncated successful body is not a refusal.
  }
  if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length)
    return value;
  if (!response.ok) return {};
  throw new Error("Не удалось прочитать ответ сервера. Проверьте соединение.");
}

function stopped(reason: string) {
  return Object.assign(new Error(reason), { name: "AbortError" });
}
export type StyleChange = { scope: string; values: Row; replace?: boolean };
type PendingPreference = {
  value: unknown;
  edits?: StyleChange[];
  writing?: boolean;
};

// Slider events arrive faster than a LAN round trip. Combine unsent
// edits per chat while keeping the affected keys and reset order.
function stageStyle(previous: StyleChange[] = [], action: StyleChange) {
  const edits = previous.filter((item) => item.scope !== action.scope);
  const old = previous.find((item) => item.scope === action.scope);
  edits.push(old && !action.replace
    ? { ...old, values: { ...old.values, ...action.values } }
    : action);
  return edits;
}
export type DiscussionMark = {
  seen?: number;
  others?: number;
  count?: number;
  first?: number;
  mention?: number;
  mentions?: number;
};
export type Room = Row & {
  id: string;
  kind: string;
  title: string;
  people: Row[];
  unread: number;
  alerts?: AlertMode;
  pinRank?: number;
  collectionVersion?: number;
  collectionKeys?: Record<string, string>;
  savedCounts?: { total: number; byName: Record<string, number> };
  messagePin?: { seq: number; thread: number; count: number; preview: string };
  later?: { seq: number; uid: string; thread: number; preview: string };
  laterVersion?: string;
  scheduled?: {count:number; paused:number; next:number; version:string};
  groupVersion?: number;
  rosterVersion?: number;
  about?: string;
  tone?: string;
  symbol?: string;
  unreadMain?: number;
  firstUnread?: number;
  lastUnread?: number;
  firstMention?: number;
  mentionsMain?: number;
  discussions?: Record<number,DiscussionMark>;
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
  color: ["#ababba", "#51b4ff", "#b675ff", "#1ed760"][i],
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
  "/api/v1/file/" +
  id +
  (preview ? "?preview&" : "?") +
  "device=" +
  encodeURIComponent(client.device);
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
  if (client.sessionChanged) return;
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
  alertAPI = 0;
  deviceAPI = 0;
  roomPinAPI = 0;
  messagePinAPI = 0;
  groupAPI = 0;
  leaveAPI = 0;
  messageLinkAPI = 0;
  scheduleAPI = 0;
  scheduleOffset = 0;
  laterAPI = 0;
  forwardAPI = 0;
  avatarAPI = 0;
  private avatarRevision = 0;
  alerts = new AlertInbox(update);
  recording = false;
  last = "";
  device = "";
  me = "";
  room = "";
  owner = "";
  hosted = false;
  invites: Row[] = [];
  passkeys: Row[] = [];
  cursor = 0;
  historyGeneration = 0;
  login = false;
  sessionChanged = false;
  users: Row[] = [];
  rooms: Room[] = [];
  messages: Msg[] = [];
  tickets: Row[] = [];
  devices: Row[] = [];
  settings: Row = {};
  private pendingPrefs = new Map<string, PendingPreference>();
  private confirmedSettings: Row = {};
  private preferenceRevision = 0;
  private prefTimers = new Map<string, number>();
  private writing = new Set<string>();
  edits = new EditSessions();
  uploads = new Uploads(this, update, say, uuid);
  private uploadAPI = 0;
  private deliveries = new Deliveries((op,data) => this.api(op,data));
  searchAPI = 0;
  calendarAPI = 0;
  aroundAPI = 0;
  globalSearchAPI = 0;
  private cancellations = new Set<string>();
  private cancelling = new Set<string>();
  private retryCleanupAt = 0;
  drafts: Record<string, string> = {};
  private draftVersions: Record<string, string> = {};
  queue: Row[] = [];
  typing = "";
  typingTimer = 0;
  together = false;
  wave?: (x: number) => void;
  ws?: WebSocket;
  retry = 0;
  retryAt = 0;
  timer = 0;
  heartbeat = 0;
  lastEvent = 0;
  generation = 0;
  private transport = new Set<AbortController>();
  private suspended = false;
  private incomingTimer = 0;
  syncing = false;
  dirty = false;
  flushing = false;
  reset = false;
  get key() {
    return this.node + ":" + this.me;
  }
  private navigating = false;
  private navigationTimer = 0;
  get pageSuspended() {
    return this.suspended || this.navigating;
  }
  get connected() {
    return this.status === "В сети";
  }
  presence(user: Row) {
    if (!this.connected) return "Статус неизвестен";
    return user.online ? "В сети" : "Не в сети";
  }
  get folders(): Folder[] {
    const list = this.settings.folders;
    return Array.isArray(list) && list.length ? list : defaultFolders;
  }
  get allChatsFolder() {
    return this.folders.find((f) => f.id === "all") ?? defaultFolders[0];
  }
  acceptFolders(folders: Folder[]) {
    this.confirmedSettings.folders = folders;
    this.preferenceRevision++;
    this.settings = { ...this.settings, folders };
    update();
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
  private cacheRevision = 0;
  private cacheAvailable = false;
  private cacheChannel?: BroadcastChannel;
  private cacheTimer = 0;
  private sharedQueueTimer = 0;
  get memoryOnly() {
    return !!this.me && !this.cacheAvailable;
  }
  private storageUnavailable() {
    this.cacheAvailable = false;
    say(
      "Хранилище недоступно. При закрытии вкладки черновики и очередь исчезнут.",
    );
  }
  private async loadCache(account: string, device: string, initial: boolean) {
    const revision = this.cacheRevision;
    const g = this.generation;
    if (!initial && !this.cacheAvailable) return;
    try {
      const data = await localAccount(
        account,
        device,
        initial ? "open" : "read",
      );
      if (g !== this.generation || !data) return;
      this.cacheAvailable = true;
      if (revision === this.cacheRevision) {
        this.drafts = data.drafts;
        this.draftVersions = data.versions;
        this.queue = data.queue;
        this.cancellations = new Set(data.cancellations);
        if (!initial) update();
      }
      if (
        initial &&
        !this.cacheChannel &&
        typeof BroadcastChannel !== "undefined"
      ) {
        try {
          this.cacheChannel = new BroadcastChannel("xcn-drafts-v1");
          this.cacheChannel.onmessage = (event) => {
            if (this.me && event.data === this.device)
              void this.refreshFromTab(false);
          };
        } catch {
          /* Reloading or reconnecting still reads shared storage. */
        }
      }
      return revision === this.cacheRevision;
    } catch {
      if (g === this.generation) this.storageUnavailable();
    }
  }
  private async refreshFromTab(takeOver: boolean) {
    // A sending tab can be suspended or closed just after persisting. Give
    // it time to finish a healthy request. Re-read before taking over so
    // cancellations, delivery and errors written in the meantime win.
    const g = this.generation;
    const fresh = await this.loadCache(this.key, this.device, false);
    if (g !== this.generation || !this.cacheAvailable || !this.connected)
      return;
    if (fresh && !this.queue.some((x) => !x.error)) {
      clearTimeout(this.sharedQueueTimer);
      this.sharedQueueTimer = 0;
      return;
    }
    if (fresh && takeOver) {
      void this.flush();
    } else if (!this.sharedQueueTimer) {
      this.sharedQueueTimer = window.setTimeout(() => {
        this.sharedQueueTimer = 0;
        void this.refreshFromTab(true);
      }, 1100);
    }
  }
  private changeCache(change: Change) {
    if (!this.me) return;
    switch (change.type) {
      case "draft":
        if (change.text) {
          this.drafts[change.key] = change.text;
          if (change.version) this.draftVersions[change.key] = change.version;
        } else {
          delete this.drafts[change.key];
          delete this.draftVersions[change.key];
        }
        break;
      case "clearDrafts":
        this.drafts = {};
        this.draftVersions = {};
        break;
      case "enqueue":
        this.queue.push({ ...change.item });
        if (change.clear) {
          delete this.drafts[change.clear.key];
          delete this.draftVersions[change.clear.key];
        }
        break;
      case "drop":
        this.queue = this.queue.filter((x) => x.cid !== change.cid);
        if (change.ticket) this.cancellations.add(change.ticket);
        break;
      case "cancelUpload":
        this.cancellations.add(change.ticket);
        break;
      case "cleaned":
        this.cancellations.delete(change.ticket);
        break;
      case "retry":
      case "error": {
        const item = this.queue.find((x) => x.cid === change.cid);
        if (!item) return;
        if (change.type === "retry") delete item.error;
        else item.error = change.reason;
        break;
      }
    }
    this.cacheRevision++;
    if (change.type !== "draft") update();
    if (!this.cacheAvailable) return;
    const device = this.device;
    localAccount(this.key, device, change)
      .then(() => {
        if (device !== this.device) return;
        clearTimeout(this.cacheTimer);
        // Send no message contents over the channel. The receiving tab reads
        // its own session from IndexedDB, including any concurrent changes.
        if (change.type === "draft") {
          this.cacheTimer = window.setTimeout(
            () => this.cacheChannel?.postMessage(device),
            160,
          );
        } else this.cacheChannel?.postMessage(device);
      })
      .catch(() => {
        if (device === this.device && this.cacheAvailable)
          this.storageUnavailable();
      });
  }
  setDraft(key: string, text: string) {
    this.changeCache({
      type: "draft",
      key,
      text,
      version: text ? uuid() : this.draftVersions[key],
    });
  }
  clearSentDraft(source?: {key: string; text: string; version?: string}) {
    if (!source) return;
    const active = this.snapshotDraft(source.key,source.text);
    if (active && active.version === source.version) this.setDraft(source.key,"");
  }
  clearDrafts() {
    this.edits.clear();
    this.changeCache({ type: "clearDrafts" });
  }
  discard(cid: string, manual = false) {
    const ticket = manual && this.uploadAPI >= 1
      ? this.queue.find((item) => item.cid === cid)?.uploadTicket
      : undefined;
    // Store a pending cancellation in the same transaction that removes
    // the outgoing message. Delivery receipts must never delete a file.
    this.changeCache({ type: "drop", cid, ticket });
    if (ticket) void this.cleanUpload(ticket);
  }
  cancelUpload(ticket: string) {
    if (!this.uploadAPI) return;
    this.changeCache({ type: "cancelUpload", ticket });
    void this.cleanUpload(ticket);
  }
  private async cleanUpload(ticket: string) {
    if (this.cancelling.has(ticket) || !this.device) return;
    const device = this.device;
    this.cancelling.add(ticket);
    try {
      const res = await this.api("cancelUpload", { ticket });
      if (device === this.device && typeof res?.cancelled === "boolean")
        this.changeCache({ type: "cleaned", ticket });
    } catch {
      // Retry on the next connection. Never place the deleted item back
      // into the delivery queue, even if the cancellation went offline.
      if (device === this.device) this.retryCleanupAt = Date.now() + 30_000;
    } finally {
      this.cancelling.delete(ticket);
      if (device === this.device && this.cancellations.size) update();
    }
  }
  get cleanup() {
    return {
      pending: this.cancellations.size,
      busy: this.cancelling.size > 0,
      supported: this.uploadAPI >= 1,
    };
  }
  retryCleanup() {
    this.retryCleanupAt = 0;
    this.resumeCleanup();
    update();
  }
  private resumeCleanup() {
    if (this.uploadAPI && Date.now() >= this.retryCleanupAt)
      for (const ticket of this.cancellations) void this.cleanUpload(ticket);
  }
  async returnText(cid: string) {
    const item = this.queue.find((x) => x.cid === cid);
    const text = item?.localText ?? item?.text;
    if (!item?.error || !text) return false;
    const ticket = item.localText && this.uploadAPI ? item.uploadTicket : undefined;
    const key = item.thread ? item.room + ":thread:" + item.thread : item.room;
    if (this.drafts[key]) return false;
    const device = this.device;
    if (this.cacheAvailable) {
      try {
        const moved = await restoreFailure(
          this.key,
          device,
          cid,
          key,
          text,
          ticket,
        );
        if (!moved || device !== this.device) {
          if (device === this.device)
            await this.loadCache(this.key, device, false);
          return false;
        }
      } catch {
        return false;
      }
    }
    this.queue = this.queue.filter((x) => x.cid !== cid);
    if (!this.drafts[key]) {
      this.drafts[key] = text;
      this.draftVersions[key] = cid;
    }
    if (ticket) {
      this.cancellations.add(ticket);
      void this.cleanUpload(ticket);
    }
    this.cacheRevision++;
    this.cacheChannel?.postMessage(device);
    update();
    return this.drafts[key] === text;
  }
  retrySend(cid: string) {
    if (!this.queue.some((item) => item.cid === cid)) return;
    this.changeCache({ type: "retry", cid });
    if (this.status === "Нет связи") void this.connect();
    else void this.flush();
  }
  async api(op: string, data: Row = {}, signal?: AbortSignal): Promise<Row> {
    const revision = this.preferenceRevision;
    const photoRevision = this.avatarRevision;
    const portraits = op === "sync" ? new AvatarSync(this.users) : undefined;
    if (portraits) data = { ...data, ...portraits.prepare() };
    if (this.sessionChanged)
      throw Object.assign(new Error("Сеанс изменился"), { code: 409 });
    const device = this.device,
      g = this.generation,
      bound = op === "sync" || op === "schedule" || op === "send" || op === "ack" || op === "delivered",
      expected = device || (op === "join" || op === "claim" || op === "cancelJoin" || op === "keyLogin" || op === "verifyKey" ? "guest" : ""),
      ac = new AbortController(),
      t = setTimeout(() => ac.abort(), 15000);
    const abort = () => ac.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    if (bound) this.transport.add(ac);
    try {
      const req = await fetch("/api/v1", {
        method: "POST",
        headers: {
          "X-XCN": this.node,
          "Content-Type": "application/json",
          ...(expected ? { "X-XCN-Device": expected } : {}),
        },
        body: JSON.stringify({ op, ...data }),
        keepalive: op === "cancelUpload",
        signal: ac.signal,
      }).catch(() => {
        if (signal?.aborted || (bound && g !== this.generation))
          throw stopped("Запрос отменён");
        throw new Error(ac.signal.aborted ? "Сервер не ответил вовремя." : "Нет связи с сервером.");
      });
      const result = await commandResult(req);
      if (signal?.aborted || (bound && g !== this.generation))
        throw stopped("Запрос отменён");
      if (device !== this.device || this.sessionChanged) {
        throw Object.assign(new Error("Сеанс изменился"), { code: 409 });
      }
      if (!req.ok) {
        if (req.status === 401)
          this.exit(req.headers.get("X-XCN-Session") === "changed");
        const reason = typeof result?.error === "string" && result.error.trim();
        throw Object.assign(
          new Error(reason || "Ошибка сервера · " + req.status),
          {
            code: req.status,
            rejected: req.status === 500 && !!reason,
            currentText: op === "edit" ? result.currentText : undefined,
          },
        );
      }
      if (
        op === "sync" &&
        device &&
        (result.device !== device || this.me !== result.me)
      ) {
        this.exit(true);
        throw Object.assign(new Error("В другой вкладке сменился профиль"), {
          code: 401,
        });
      }
      if (portraits) {
        portraits.restore(result);
        if (photoRevision !== this.avatarRevision) {
          const current = this.user(this.me);
          result.users = result.users.map((u: Row) =>
            u.id === this.me ? withAvatar(u, current.avatar, current.avatarVersion) : u,
          );
        }
      }
      // A sync request can be older than a successful settings POST.
      // Its messages remain useful, but its profile snapshot is stale.
      if (op === "sync" && revision !== this.preferenceRevision) {
        result.settings = { ...this.confirmedSettings };
        this.dirty = true;
      }
      return result;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (bound) this.transport.delete(ac);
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
  async setAvatar(value: string, previousAvatar: string) {
    const device = this.device;
    try {
      const ack = await this.api("prefs", { key: "avatar", value, previousAvatar });
      if (device !== this.device) return;
      const current = this.user(this.me).avatarVersion || "";
      // A newer photo can arrive while the acknowledgement is in transit.
      if (current === previousAvatar || current === ack.avatarVersion) {
        this.avatarRevision++;
        this.preferenceRevision++;
        this.users = this.users.map((u) =>
          u.id === this.me ? withAvatar(u, value, ack.avatarVersion) : u,
        );
        delete this.confirmedSettings.avatar;
        delete this.settings.avatar;
        update();
      }
    } finally {
      if (device === this.device) this.sync();
    }
  }
  pref(key: string, value: any, style?: StyleChange) {
    if (key === "notify" && value === false) this.alerts.clear();
    this.settings = { ...this.settings, [key]: value };
    update();
    // Keep live previews during sync, coalesce slider drags, serialize writes
    // per setting so an older response can never undo the last adjustment.
    const previous = this.pendingPrefs.get(key);
    const edits = style && stageStyle(previous?.writing ? undefined : previous?.edits, style);
    this.pendingPrefs.set(key, { value, edits });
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
    const device = this.device;
    this.prefTimers.delete(key);
    this.writing.add(key);
    try {
      while (this.pendingPrefs.has(key)) {
        const pending = this.pendingPrefs.get(key)!;
        try {
          pending.writing = true;
          const result = await this.api("prefs", {
            key, value: pending.value, styleChanges: pending.edits,
          });
          if (this.device !== device) return;
          const accepted = pending.edits && result.style ? result.style : pending.value;
          this.confirmedSettings[key] = accepted;
          if (pending.edits && this.pendingPrefs.get(key) === pending) {
            this.settings = { ...this.settings, [key]: accepted };
            update();
          }
          this.preferenceRevision++;
        } catch (e: any) {
          if (this.device !== device) return;
          if (this.pendingPrefs.get(key) !== pending) {
            // A different scope may already be queued. Don't let a
            // rejection in this batch disappear behind unrelated edits.
            if (pending.edits) say(e?.code ? e.message : "Не все изменения темы сохранились.");
            continue;
          }
          // The latest user choice failed. Show exactly the last server
          // value, even if we can't fetch another sync while offline.
          const previous = { ...this.settings };
          if (Object.hasOwn(this.confirmedSettings, key))
            previous[key] = this.confirmedSettings[key];
          else delete previous[key];
          this.settings = previous;
          say(e?.code ? e.message : "Не удалось сохранить настройку. Проверьте соединение.");
        }
        if (this.pendingPrefs.get(key) === pending) this.pendingPrefs.delete(key);
      }
    } finally {
      if (this.device === device) {
        this.writing.delete(key);
        this.sync();
      }
    }
  }
  readonly wall = new RoomWall();
  exit(changed = false) {
    this.wall.open();
    this.uploads.clear();
    this.cancellations.clear();
    this.cancelling.clear();
    this.uploadAPI = this.retryCleanupAt = 0;
    this.searchAPI = this.calendarAPI = this.aroundAPI = this.globalSearchAPI = 0;
    if (this.me)
      localAccount(
        this.key,
        this.device,
        changed ? { type: "pause", items: this.queue } : "logout",
      ).catch(() => {});
    this.cacheRevision++;
    this.cacheAvailable = false;
    clearTimeout(this.cacheTimer);
    this.cacheChannel?.close();
    this.cacheChannel = undefined;
    this.sessionChanged = changed;
    this.closeTransport();
    clearTimeout(this.typingTimer);
    clearTimeout(toastTimer);
    this.together = false;
    this.alerts.clear(true);
    this.alertAPI = 0;
    this.deviceAPI = 0;
    this.roomPinAPI = 0;
    this.messagePinAPI = 0;
    this.groupAPI = 0;
    this.leaveAPI = 0;
    this.messageLinkAPI = 0;
    this.scheduleAPI = this.scheduleOffset = 0;
    this.laterAPI = 0;
    this.forwardAPI = 0;
    this.avatarAPI = 0;
    this.typing = this.tip = this.last = "";
    this.device = this.owner = "";
    this.me = "";
    this.room = "";
    this.retry = 0;
    this.dirty = this.reset = false;
    this.cursor = 0;
    this.settings = {};
    this.confirmedSettings = {};
    this.preferenceRevision++;
    this.prefTimers.forEach((timer) => clearTimeout(timer));
    this.prefTimers.clear();
    this.pendingPrefs.clear();
    this.writing.clear();
    this.messages = [];
    this.users = [];
    this.devices = [];
    this.rooms = [];
    this.tickets = [];
    this.passkeys = this.invites = [];
    this.queue = [];
    this.drafts = {};
    this.draftVersions = {};
    this.edits.clear();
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
  private closeTransport() {
    // Retire only repeatable operations. An edit, vote, or upload is bound
    // to the account, not the lifetime of one WebSocket.
    this.generation++;
    this.deliveries.clear();
    for (const ac of this.transport) ac.abort();
    this.transport.clear();
    this.syncing = this.flushing = this.dirty = false;
    clearTimeout(this.incomingTimer);
    this.incomingTimer = 0;
    clearTimeout(this.sharedQueueTimer);
    this.sharedQueueTimer = 0;
    this.retryAt = 0;
    clearTimeout(this.typingTimer);
    this.typing = "";
    this.together = false;
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
    this.ws?.close();
    this.ws = undefined;
  }
  // WebKit may stop accepting fetches before pagehide closes the socket.
  // Pause reads without cancelling writes if navigation is later cancelled.
  prepareNavigation() {
    this.navigating = true;
    clearTimeout(this.navigationTimer);
    this.navigationTimer = window.setTimeout(() => {
      this.navigating = false;
      if (!this.suspended) {
        update();
        void this.sync();
      }
    }, 500);
  }
  suspend() {
    clearTimeout(this.navigationTimer);
    this.navigating = false;
    this.suspended = true;
    this.uploads.clear(true);
    this.closeTransport();
    if (this.me) this.status = "Подключаемся…";
    update();
  }
  restorePage() {
    this.suspended = false;
    void this.connect();
  }
  async connect() {
    if (this.sessionChanged || this.suspended) return;
    this.closeTransport();
    const g = this.generation;
    this.status = "Подключаемся…";
    update();
    const ac = new AbortController(),
      timeout = setTimeout(() => ac.abort(), 8000);
    this.transport.add(ac);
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
      this.hosted = h.hosted === true;
      this.space = h.space;
      this.node = h.node;
      const data = await this.api("sync", {
        cursor: this.reset ? 0 : this.cursor,
      });
      if (g !== this.generation) return;
      await this.loadCache(this.node + ":" + data.me, data.device, !this.me);
      if (g !== this.generation) return;
      this.login = false;
      if (this.hosted) {forgetRequest(this.node);forgetEntry()}
      if (data.full) this.reset = false;
      this.retryCleanupAt = 0;
      this.merge(data);
      const ws = (this.ws = new WebSocket(
        (location.protocol === "https:" ? "wss:" : "ws:") +
          "//" +
          location.host +
          "/ws?device=" +
          encodeURIComponent(this.device),
      ));
      this.timer = window.setTimeout(() => {
        if (this.ws === ws && ws.readyState === WebSocket.CONNECTING)
          this.offline();
      }, 9000);
      ws.onopen = () => {
        if (g !== this.generation) return ws.close();
        clearTimeout(this.timer);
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
          // Joins, acks and a burst of messages often invalidate the
          // same snapshot. Coalesce them and let pagehide retire the
          // transport before starting a request during navigation.
          if (!this.incomingTimer)
            this.incomingTimer = window.setTimeout(() => {
              this.incomingTimer = 0;
              if (g === this.generation) void this.sync();
            }, 32);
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
      this.transport.delete(ac);
      clearTimeout(timeout);
    }
  }
  offline() {
    this.closeTransport();
    this.status = "Нет связи";
    const delay = Math.min(20000, 700 * 2 ** this.retry) + Math.random() * 600;
    this.retry = Math.min(5, this.retry + 1);
    this.retryAt = Date.now() + delay;
    this.timer = window.setTimeout(() => this.connect(), delay);
    update();
  }
  resume() {
    // Fast tab switches do not require a handshake. Revalidate the browser
    // session and consume updates while keeping an active send in flight.
    if (
      this.ws?.readyState === WebSocket.OPEN &&
      Date.now() - this.lastEvent < 15000
    ) {
      this.emit("open");
      void this.sync();
      if (this.cacheAvailable) void this.refreshFromTab(true);
      else void this.flush();
    } else void this.connect();
  }
  emit(op: string, x?: number) {
    if (this.ws?.readyState === 1)
      this.ws.send(
        JSON.stringify({
          op,
          room: op === "open" && document.hidden ? "" : this.room,
          x,
        }),
      );
  }
  show(room: string) {
    this.room = room;
    this.wall.open(this.key, this.device, room === this.me ? "" : room);
    this.typing = "";
    this.together = false;
    this.emit("open");
    update();
  }
  merge(d: Row) {
    const old = this.cursor,
      existing = new Set(this.rooms.map((r) => r.id));
    const prev = this.settings.together;
    const roster = this.chat(this.room)?.rosterVersion;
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
    this.invites = d.invites || [];
    this.passkeys = d.passkeys || [];
    this.alertAPI = d.alertAPI || 0;
    this.deviceAPI = d.deviceAPI || 0;
    this.roomPinAPI = d.roomPinAPI || 0;
    this.messagePinAPI = d.messagePinAPI || 0;
    this.groupAPI = d.groupAPI || 0;
    this.leaveAPI = d.leaveAPI || 0;
    this.messageLinkAPI = d.messageLinkAPI || 0;
    this.scheduleAPI = d.scheduleAPI || 0;
    this.scheduleOffset = d.serverNow ? d.serverNow * 1000 - Date.now() : 0;
    this.laterAPI = d.laterAPI || 0;
    this.forwardAPI = d.forwardAPI || 0;
    this.avatarAPI = d.avatarAPI || 0;
    this.uploadAPI = d.uploadAPI || 0;
    this.searchAPI = d.searchAPI || 0;
    this.calendarAPI = d.calendarAPI || 0;
    this.aroundAPI = d.aroundAPI || 0;
    this.globalSearchAPI = d.globalSearchAPI || 0;
    this.resumeCleanup();
    this.confirmedSettings = { ...this.settings };
    for (const [key, pending] of this.pendingPrefs) this.settings[key] = pending.value;
    if (!d.full && this.rooms.some((r) => !existing.has(r.id)))
      this.reset = true;
    if (d.full) {
      this.historyGeneration++;
      this.messages = [];
    }
    const allowed = new Set(this.rooms.map((r) => r.id));
    this.edits.prune(allowed);
    for (const removed of existing)
      if (!allowed.has(removed)) this.wall.drop(this.key, this.device, removed);
    this.messages = this.messages.filter((m) => allowed.has(m.room));
    this.mergeMessages(d.messages);
    if (prev !== this.settings.together || roster !== this.chat(this.room)?.rosterVersion)
      this.emit("open");
    this.deliveries.update(this.rooms, this.messages, d.deliveryAPI >= 1);
    this.alerts.merge(
      this.me, this.rooms, this.messages, d.messages, existing, !!old, this.settings.notify !== false,
    );
    update();
  }
  // A late page can complete a gap, but must never overwrite a newer edit
  // or revive a tombstone already observed on the socket. A parent fetched
  // earlier as context becomes a regular row once its page arrives.
  historyRows(room: string, page: Msg[], revision: number) {
    if (!this.chat(room)) return [];
    const rows = page.filter((m) => m.room === room);
    if (revision >= this.cursor) return rows;
    const known = new Map(this.messages.filter((m) => m.room === room).map((m) => [m.seq, m]));
    return rows.map((m) => {
      const current = known.get(m.seq);
      if (!current) return m;
      return current.contextOnly && !m.contextOnly
        ? { ...current, contextOnly: false } : current;
    });
  }
  mergeMessages(list: Msg[]) {
    const index = new Map(this.messages.map((m) => [m.seq, m]));
    list.forEach((m) => {
      // A context-only refresh must not disqualify an ordinary history row
      // that this client already paged in.
      const previous = index.get(m.seq);
      index.set(
        m.seq,
        m.contextOnly && previous && !previous.contextOnly
          ? { ...m, contextOnly: false }
          : m,
      );
    });
    this.messages = Array.from(index.values()).sort((a, b) => a.seq - b.seq);
    this.uploads.prune();
    // A sync can confirm delivery before the POST finishes (or if its reply
    // never arrives). The server's idempotency key is (uid, cid).
    if (this.queue.length) {
      const receipts = new Map<string, string>();
      for (const m of this.messages)
        if (m.uid === this.me) receipts.set(m.cid, m.room);
      for (const item of this.queue)
        if (receipts.get(item.cid) === item.room) this.discard(item.cid);
    }
    update();
  }
  async sync() {
    if (this.pageSuspended || !this.me || this.status !== "В сети") return;
    clearTimeout(this.incomingTimer);
    this.incomingTimer = 0;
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
        const d = await this.api("sync", { cursor });
        if (g !== this.generation) return;
        if (d.full) this.reset = false;
        this.merge(d);
      } while (this.dirty || this.reset);
    } catch {
      if (g === this.generation) this.offline();
    } finally {
      if (g === this.generation) {
        this.syncing = false;
        if (this.dirty) this.sync();
      }
    }
  }
  snapshotDraft(key: string, text: string) {
    if (text && this.drafts[key] === text)
      return { key, text, version: this.draftVersions[key] };
  }
  enqueue(data: Row, clear?: { key: string; text: string; version?: string }) {
    const current = clear && this.snapshotDraft(clear.key, clear.text);
    const used =
      clear && current && (!("version" in clear) || clear.version === current.version)
        ? { key: current.key, version: current.version }
        : undefined;
    this.changeCache({
      type: "enqueue",
      item: { ...data, cid: uuid() },
      clear: used,
    });
    this.flush();
    return !!used;
  }
  async flush() {
    if (this.flushing || !this.me || this.status !== "В сети") return;
    const g = this.generation;
    this.flushing = true;
    try {
      while (this.queue.length) {
        const item = this.queue.find((x) => !x.error);
        if (!item) break;
        try {
          // A text document has already been uploaded. Its local recovery
          // copy must not also travel in the bounded JSON message.
          const { localText, ...payload } = item;
          if (typeof payload.text === "string") payload.text = messageBody(payload.text);
          const receipt = await this.api("send", payload);
          if (g !== this.generation) return;
          if (!Number.isSafeInteger(receipt?.seq) || receipt.seq < 1)
            throw Object.assign(new Error("Сервер не подтвердил отправку"), {
              rejected: true,
            });
          if (this.queue.some((x) => x.cid === item.cid))
            this.discard(item.cid);
          if (receipt.unfiled) say("Подборка удалена. Запись осталась в «Избранном».");
          this.sync();
        } catch (e: any) {
          if (g !== this.generation) return;
          if (!this.queue.some((x) => x.cid === item.cid)) continue;
          // A structured XCN write rejection belongs to this one item.
          // Network failures still use backoff and an idempotent replay.
          if (!e.rejected && (!e.code || e.code < 100 || e.code >= 500)) {
            this.offline();
            break;
          }
          this.changeCache({ type: "error", cid: item.cid, reason: e.message });
        }
      }
    } finally {
      if (g === this.generation) this.flushing = false;
    }
  }
}
export const client = new Client();
addEventListener("online", () => client.connect());
addEventListener("offline", () => {
  if (client.me) client.offline();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    client.together = false;
    client.emit("open");
    update();
  } else client.resume();
});
addEventListener("beforeunload", () => client.prepareNavigation());
addEventListener("pagehide", () => client.suspend());
addEventListener("pageshow", (e) => {
  if (e.persisted) client.restorePage();
});
client.connect();
