import type { Msg, Room, Row } from "./client";

type Draft = { key: string; text: string; version?: string };
type Host = {
  me: string;
  device: string;
  node: string;
  room: string;
  messages: Msg[];
  chat(id: string): Room | undefined;
  title(room?: Room): string;
  snapshotDraft(key: string, text: string): Draft | undefined;
  enqueue(data: Row, clear?: Draft): boolean;
  cancelUpload(ticket: string): void;
  exit(changed: boolean): void;
};

// XHR progress can fire many times a second. Notify only the progress bars
// that show this file, without causing a relayout of the whole conversation.
class Meter {
  private value = 0;
  private listeners = new Set<() => void>();
  read = () => this.value;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  set(value: number) {
    if (this.value === value) return;
    this.value = value;
    this.listeners.forEach((fn) => fn());
  }
}

export const maxBatch = 10;
type Batch = {
  total: number;
  remaining: File[];
};

export type Transfer = {
  key: string;
  ticket: string;
  node: string;
  sender: string;
  device: string;
  data: Row;
  draft?: Draft;
  file?: File;
  error?: string;
  request?: XMLHttpRequest;
  timer?: number;
  meter: Meter;
  batch?: Batch;
};
type Delivered = (item: Transfer, cleared: boolean) => void;

// Files and pending encoders belong to this signed-in tab, never to a
// particular React view or a device-shared draft in IndexedDB.
export class Uploads {
  private items = new Map<string, Transfer>();
  private listeners = new Map<string, Delivered>();
  constructor(
    private host: Host,
    private update: () => void,
    private notice: (text: string, room?: string) => void,
    private uuid: () => string,
  ) {}
  subscribe(key: string, fn: Delivered) {
    this.listeners.set(key, fn);
    return () => {
      if (this.listeners.get(key) === fn) this.listeners.delete(key);
    };
  }
  get(key: string) {
    return this.items.get(key);
  }
  get pending() {
    return this.items.size > 0;
  }
  list(room?: string) {
    return [...this.items.values()].filter(
      (x) => !room || x.data.room === room,
    );
  }
  private valid(item: Transfer) {
    const { node, sender, device, data } = item;
    const c = this.host;
    return (
      node === c.node &&
      sender === c.me &&
      !!sender &&
      device === c.device &&
      !!device &&
      !!c.chat(data.room) &&
      !(
        data.thread &&
        c.messages.some(
          (m) => m.room === data.room && m.seq === data.thread && m.deleted,
        )
      )
    );
  }
  private remove(item: Transfer, cancel = false) {
    if (this.get(item.key) !== item) return;
    this.items.delete(item.key);
    clearTimeout(item.timer);
    const req = item.request;
    item.request = undefined;
    req?.abort();
    if (
      cancel &&
      item.file &&
      item.device === this.host.device &&
      item.node === this.host.node &&
      item.sender === this.host.me
    )
      this.host.cancelUpload(item.ticket);
  }
  cancel(item: Transfer) {
    this.remove(item, true);
    this.update();
  }
  clear(cancel = false) {
    for (const item of this.items.values()) this.remove(item, cancel);
  }
  prune() {
    for (const item of this.items.values()) {
      if (!this.valid(item)) this.remove(item, true);
    }
  }
  // Freeze the original destination and draft *before* the review sheet.
  // A newer draft, including one with the same caption, must survive.
  review(key: string, data: Row) {
    const { node, device, me: sender } = this.host;
    const draft = this.host.snapshotDraft(key, data.text);
    return (files: File[], caption: string) => {
      if (
        !files.length ||
        files.length > maxBatch ||
        files.some((file) => !file.size || file.size > 50 * 1024 * 1024)
      )
        return false;
      const item: Transfer = {
        key,
        ticket: this.uuid(),
        node,
        device,
        sender,
        data: { ...data, text: caption },
        draft,
        meter: new Meter(),
        batch:
          files.length > 1
            ? { total: files.length, remaining: files.slice(1) }
            : undefined,
      };
      if (this.host.room !== data.room || this.get(key) || !this.valid(item))
        return false;
      this.items.set(key, item);
      this.start(item, files[0]);
      return true;
    };
  }
  skip(item: Transfer) {
    if (
      this.get(item.key) !== item ||
      !item.error ||
      !item.batch?.remaining.length
    )
      return;
    this.remove(item, true);
    this.advance(item, true);
    this.update();
  }
  private advance(prev: Transfer, skipped = false) {
    const batch = prev.batch;
    if (!batch?.remaining.length || this.get(prev.key) || !this.valid(prev))
      return;
    const [source, ...remaining] = batch.remaining;
    const data = { ...prev.data };
    if (!skipped) {
      data.text = "";
      delete data.reply;
      delete data.quoteText;
    }
    // Only in-memory references to files that haven't started yet.
    // Never copy Files into the persisted outbox.
    const item: Transfer = {
      node: prev.node,
      sender: prev.sender,
      device: prev.device,
      key: prev.key,
      ticket: this.uuid(),
      meter: new Meter(),
      data,
      draft: skipped ? prev.draft : undefined,
      batch: { total: batch.total, remaining },
    };
    this.items.set(item.key, item);
    this.start(item, source);
  }
  begin(key: string, data: Row, source: File | Promise<File>) {
    const { node, device, me: sender } = this.host;
    const item: Transfer = {
      key,
      ticket: this.uuid(),
      node,
      device,
      sender,
      data,
      meter: new Meter(),
      draft: this.host.snapshotDraft(key, data.localText ?? data.text),
    };
    if (this.items.has(key) || !this.valid(item)) {
      // No longer authorized to publish this selection. A detached encoder
      // may still fail after navigation, so consume its final result.
      if (!(source instanceof File)) void source.catch(() => {});
      return;
    }
    this.items.set(key, item);
    if (source instanceof File) {
      this.start(item, source);
      return;
    }
    this.update();
    // The user already pressed Send. The encoder can finish after the
    // composer unmounts. Cancellation invalidates its ticket immediately.
    const failed = (text: string) => {
      if (this.get(key) !== item) return;
      this.remove(item);
      this.notice(text);
    };
    item.timer = window.setTimeout(
      () => failed("Запись не готова. Попробуйте ещё раз."),
      20_000,
    );
    source.then(
      (file) => {
        clearTimeout(item.timer);
        if (this.get(key) === item) this.start(item, file);
      },
      (e) => failed(e?.message || "Не удалось подготовить запись"),
    );
  }
  retry(item: Transfer) {
    if (item.error && item.file) this.start(item, item.file);
  }
  private start(item: Transfer, file: File) {
    if (item.request || this.get(item.key) !== item) return;
    if (!this.valid(item)) return this.cancel(item);
    if (file.size > 50 * 1024 * 1024 || !file.size) {
      this.remove(item);
      return this.notice("Выберите файл от 1 байта до 50 МБ");
    }
    const { data, device, node } = item;
    const room = data.room;
    const req = (item.request = new XMLHttpRequest());
    item.error = undefined;
    item.file = file;
    item.meter.set(0);
    this.update();
    const current = () => this.get(item.key) === item && item.request === req;
    const fail = (error: string) => {
      if (!current()) return;
      item.request = undefined;
      item.error = error;
      if (!this.listeners.has(item.key) && room !== this.host.room) {
        this.notice(
          "Не удалось загрузить файл · " +
            this.host.title(this.host.chat(room)),
          room,
        );
      }
      this.update();
    };
    req.upload.onprogress = (e) => {
      if (current())
        item.meter.set(Math.min(100, Math.round((100 * e.loaded) / file.size)));
    };
    req.ontimeout = () => fail("Сервер долго не отвечает");
    req.onerror = () => fail("Загрузка прервана");
    req.onabort = () => fail("Загрузка прервана");
    req.onload = () => {
      if (!current()) return;
      if (!this.valid(item)) return this.cancel(item);
      if (req.status === 401) {
        this.host.exit(req.getResponseHeader("X-XCN-Session") === "changed");
        return;
      }
      let result;
      try {
        result = JSON.parse(req.responseText);
      } catch {
        /* offer retry */
      }
      if (
        req.status !== 200 ||
        typeof result?.file !== "string" ||
        !result.file
      ) {
        fail(
          typeof result?.error === "string" && result.error
            ? result.error
            : "Загрузка прервана",
        );
        return;
      }
      item.request = undefined;
      this.remove(item);
      const cleared = this.host.enqueue(
        {
          ...data,
          file: result.file,
          filename: file.name,
          uploadTicket: item.ticket,
        },
        item.draft,
      );
      this.listeners.get(item.key)?.(item, cleared);
      this.advance(item);
    };
    try {
      req.open(
        "POST",
        "/api/v1/upload?room=" +
          encodeURIComponent(room) +
          "&name=" +
          encodeURIComponent(file.name),
      );
      req.timeout = 180000;
      req.setRequestHeader("X-XCN", node);
      req.setRequestHeader("X-XCN-Device", device);
      req.setRequestHeader("X-XCN-Upload", item.ticket);
      req.send(file);
    } catch {
      fail("Не удалось прочитать файл");
    }
  }
}
