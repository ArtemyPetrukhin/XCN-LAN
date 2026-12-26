import type { Row } from "./client";

type Cached = {
  drafts: Record<string, string>;
  versions: Record<string, string>;
  queue: Row[];
  cancellations: string[];
};
type DraftKey = { key: string; version?: string };
export type Change =
  | ({ type: "draft"; text: string } & DraftKey)
  | { type: "clearDrafts" }
  | { type: "enqueue"; item: Row; clear?: DraftKey }
  | { type: "drop"; cid: string; ticket?: string }
  | { type: "cancelUpload"; ticket: string }
  | { type: "cleaned"; ticket: string }
  | { type: "retry"; cid: string }
  | { type: "error"; cid: string; reason: string };

type Entry =
  | Extract<Change, { type: "draft" | "error" | "cancelUpload" }>
  | { type: "message"; item: Row; order: number };
type Operation =
  | Change
  | "open"
  | "read"
  | "logout"
  | { type: "pause"; items: Row[] };
let db: IDBDatabase | undefined;
let opening: Promise<IDBDatabase> | undefined;
let lastOrder = 0;

function database() {
  // Defer access until login. If storage is disabled, the client continues
  // with in-memory drafts instead of failing during module initialization.
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const q = indexedDB.open("xcn", 1);
    q.onupgradeneeded = () => q.result.createObjectStore("account");
    q.onerror = () => reject(q.error);
    q.onsuccess = () => {
      db = q.result;
      const reset = () => {
        q.result.close();
        db = undefined;
        opening = undefined;
      };
      db.onversionchange = reset;
      db.onclose = reset;
      resolve(db);
    };
  }));
}

// Each room/thread and outgoing cid has its own key. Writes need no prior
// read, so a tab can commit a send and clear its draft in a single input
// event, even if the window is closed immediately afterwards.
const range = (prefix: string[]) => IDBKeyRange.bound(prefix, [...prefix, []]);
// A send deletes precisely the draft it used. Including the revision in
// the key allows one atomic write without waiting on a read at page close.
// Older, unversioned records remain readable and use the shorter key.
const draftKey = (scope: string[], ref: DraftKey) => [
  ...scope,
  "draft",
  ref.key,
  ...(ref.version ? [ref.version] : []),
];
function persist(
  store: IDBObjectStore,
  scope: string[],
  change: Exclude<Operation, "open" | "read">,
) {
  if (change === "logout") {
    store.delete(range(scope));
    store.delete(range(["wall", ...scope]));
    return;
  }
  switch (change.type) {
    case "draft": {
      if (change.text) {
        store.delete(range([...scope, "draft", change.key]));
        store.put(change, draftKey(scope, change));
      } else store.delete(draftKey(scope, change));
      break;
    }
    case "clearDrafts":
      store.delete(range([...scope, "draft"]));
      break;
    case "enqueue": {
      const item = change.item;
      lastOrder = Math.max(Date.now(), lastOrder + 0.001);
      store.put({ type: "message", item, order: lastOrder }, [
        ...scope,
        "message",
        item.cid,
      ]);
      if (change.clear) store.delete(draftKey(scope, change.clear));
      break;
    }
    case "drop":
      store.delete([...scope, "message", change.cid]);
      store.delete([...scope, "error", change.cid]);
      if (change.ticket)
        persist(store, scope, { type: "cancelUpload", ticket: change.ticket });
      break;
    case "cancelUpload":
      store.put(change, [...scope, "cancelUpload", change.ticket]);
      break;
    case "cleaned":
      store.delete([...scope, "cancelUpload", change.ticket]);
      break;
    case "retry":
      store.delete([...scope, "error", change.cid]);
      break;
    case "error":
      store.put(change, [...scope, "error", change.cid]);
      break;
    case "pause":
      for (const item of change.items)
        if (!item.error)
          persist(store, scope, {
            type: "error",
            cid: item.cid,
            reason: "После смены профиля подтвердите отправку",
          });
      break;
  }
}

function unpack(rows: Entry[]): Cached {
  const drafts: Record<string, string> = {};
  const versions: Record<string, string> = {};
  const issues = new Map<string, string>();
  const cancellations: string[] = [];
  const items: Extract<Entry, { type: "message" }>[] = [];
  for (const row of rows) {
    if (row.type === "draft") {
      drafts[row.key] = row.text;
      if (row.version) versions[row.key] = row.version;
    } else if (row.type === "error") issues.set(row.cid, row.reason);
    else if (row.type === "cancelUpload") cancellations.push(row.ticket);
    else if (row.type === "message") {
      lastOrder = Math.max(lastOrder, row.order);
      items.push(row);
    }
  }
  const queue = items
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => {
      const reason = issues.get(item.cid);
      return reason ? { ...item, error: reason } : item;
    });
  return { drafts, versions, queue, cancellations };
}

// A closing WebKit or Chrome tab can abandon an explicitly committed IDB
// transaction while a second tab still holds the store. Mirror only unsaved
// draft text, never a command that could be replayed to the server.
type Draft = Extract<Change, { type: "draft" }>;
type Rescue = { slot: string; raw: string; draft: Draft };
const rescuePrefix = (scope: string[]) =>
  "xcn.pending.draft.1:" + JSON.stringify(scope) + ":";
const rescueSlot = (scope: string[], key: string) => rescuePrefix(scope) + key;
const rescueAck = (scope: string[], draft: Draft) => [
  "draftAck",
  ...scope,
  draft.key,
];
const rescueVersion = (draft: Draft) =>
  (draft.text ? "edit:" : "erase:") + (draft.version ?? "");

function mirrorDraft(scope: string[], draft: Draft): Rescue | undefined {
  try {
    const slot = rescueSlot(scope, draft.key);
    const latest = !draft.text && localStorage.getItem(slot);
    if (latest && JSON.parse(latest).version !== draft.version) return;
    // If an uncommitted edit and its erase both disappear, deleting just
    // the newer revision would expose the older text on disk.
    const raw = JSON.stringify(
      latest ? { ...draft, clearPending: true } : draft,
    );
    localStorage.setItem(slot, raw);
    return { slot, raw, draft };
  } catch {
    return;
  }
}
function pendingDrafts(scope: string[]) {
  const result: Rescue[] = [];
  try {
    const prefix = rescuePrefix(scope);
    for (let i = 0; i < localStorage.length; i++) {
      const slot = localStorage.key(i);
      if (!slot?.startsWith(prefix)) continue;
      const raw = localStorage.getItem(slot);
      if (!raw) continue;
      try {
        const item = JSON.parse(raw);
        if (
          item?.type === "draft" &&
          typeof item.key === "string" &&
          slot === prefix + item.key &&
          typeof item.text === "string" &&
          (item.version === undefined || typeof item.version === "string")
        ) {
          result.push({
            slot,
            raw,
            draft: {
              type: "draft",
              key: item.key,
              text: item.text,
              version: item.version,
            },
          });
        }
      } catch {
        /* Ignore damaged values. The main store is independent. */
      }
    }
  } catch {
    /* Private browsing can disallow synchronous storage. */
  }
  return result;
}
function forgetMirror({ slot, raw }: Rescue) {
  try {
    if (localStorage.getItem(slot) === raw) localStorage.removeItem(slot);
  } catch {
    /* Already committed to IDB. */
  }
}
function hasMirror(scope: string[], key: string) {
  try {
    return localStorage.getItem(rescueSlot(scope, key)) !== null;
  } catch {
    return false;
  }
}

export async function localAccount(key: string, device: string, op: Operation) {
  const connection = db ?? (await database());
  const scope = [key, device];
  const reading = op === "open" || op === "read";
  const clearing =
    op === "logout" || (typeof op === "object" && op.type === "clearDrafts");
  const pending = reading || clearing ? pendingDrafts(scope) : [];
  if (clearing) pending.forEach(forgetMirror);
  const mirror =
    typeof op === "object" && op.type === "draft"
      ? mirrorDraft(scope, op)
      : undefined;
  const tx = connection.transaction(
    "account",
    op === "read" && !pending.length ? "readonly" : "readwrite",
  );
  const store = tx.objectStore("account");
  return new Promise<Cached | undefined>((resolve, reject) => {
    let data: Cached | undefined;
    tx.oncomplete = () => {
      if (mirror) forgetMirror(mirror);
      if (reading) pending.forEach(forgetMirror);
      resolve(data);
    };
    tx.onabort = () => reject(tx.error);
    if (op !== "read" && op !== "open") {
      if (clearing) store.delete(range(["draftAck", ...scope]));
      if (mirror)
        store.put(rescueVersion(mirror.draft), rescueAck(scope, mirror.draft));
      persist(store, scope, op);
      tx.commit?.();
      return;
    }
    // A commit can reach disk just before its page disappears. The small
    // receipt in that same transaction prevents a sent draft reappearing.
    if (pending.length) {
      let left = pending.length;
      for (const entry of pending) {
        const key = rescueAck(scope, entry.draft);
        const check = store.get(key);
        check.onsuccess = () => {
          const version = rescueVersion(entry.draft);
          let live = false;
          try {
            live = localStorage.getItem(entry.slot) === entry.raw;
          } catch {}
          if (live && check.result !== version) {
            if (
              !entry.draft.text &&
              JSON.parse(entry.raw).clearPending === true
            )
              store.delete(range([...scope, "draft", entry.draft.key]));
            else persist(store, scope, entry.draft);
            store.put(version, key);
          }
          if (!--left) readAll();
        };
      }
    } else readAll();
    function readAll() {
      // Earlier versions stored a single snapshot under the string key.
      // Migrate it once, in the same transaction, without losing failed sends.
      const old = op === "open" ? store.get(key) : undefined;
      const all = store.getAll(range(scope));
      all.onsuccess = () => {
        data = unpack(all.result);
        const row = old?.result;
        if (!row) return;
        if (!all.result.length && (!row.device || row.device === device)) {
          for (const [id, text] of Object.entries(row.drafts ?? {}))
            if (typeof text === "string") {
              data.drafts[id] = text;
              persist(store, scope, { type: "draft", key: id, text });
            }
          if (Array.isArray(row.queue))
            for (const item of row.queue) {
              if (!item?.cid) continue;
              const { error, ...message } = item;
              persist(store, scope, { type: "enqueue", item: message });
              if (error)
                persist(store, scope, {
                  type: "error",
                  cid: item.cid,
                  reason: error,
                });
              data.queue.push(item);
            }
        }
        store.delete(key);
      };
    }
  });
}

// Move a failed text only if it is still failed and the composer is empty
// in shared storage. A stale tab must never replace a newer draft or revive
// an item which another tab has already delivered or discarded.
export async function restoreFailure(
  account: string,
  device: string,
  cid: string,
  key: string,
  text: string,
  ticket?: string,
) {
  const connection = db ?? (await database());
  const scope = [account, device];
  const tx = connection.transaction("account", "readwrite");
  const store = tx.objectStore("account");
  return new Promise<boolean>((resolve, reject) => {
    let moved = false;
    tx.oncomplete = () => resolve(moved);
    tx.onabort = () => reject(tx.error);
    const message = store.get([...scope, "message", cid]);
    const error = store.get([...scope, "error", cid]);
    const draft = store.getKey(range([...scope, "draft", key]));
    draft.onsuccess = () => {
      const item = message.result?.item;
      if (
        draft.result ||
        hasMirror(scope, key) ||
        !error.result ||
        !item ||
        (item.localText ?? item.text) !== text ||
        (ticket && item.uploadTicket !== ticket)
      )
        return;
      persist(store, scope, { type: "draft", key, text, version: cid });
      persist(store, scope, { type: "drop", cid, ticket });
      moved = true;
    };
  });
}

// These keys are outside the draft/outbox range. Reading and synchronizing
// a draft must never copy wallpaper bytes into the outgoing queue.
export type WallOptions = {
  id: string;
  visible: boolean;
  brightness: number;
  blur: number;
  position: number;
};
type WallRecord = { options: WallOptions; bytes: ArrayBuffer };
type WallChange =
  | { kind: "delete"; expected?: string }
  | { kind: "put"; expected: string; data: WallRecord }
  | {
      kind: "adjust";
      expected: string;
      patch: Partial<Omit<WallOptions, "id">>;
    };

export async function wallCache(
  account: string,
  device: string,
  room: string,
  change?: WallChange,
  cachedId?: string,
) {
  const dbHandle = db ?? (await database());
  const tx = dbHandle.transaction("account", change ? "readwrite" : "readonly");
  const store = tx.objectStore("account");
  const key = ["wall", account, device, room];
  const image = [...key, "image"];
  return new Promise<{ options: WallOptions; bytes?: ArrayBuffer } | undefined>(
    (resolve, reject) => {
      let result: { options: WallOptions; bytes?: ArrayBuffer } | undefined;
      let conflict = false;
      tx.oncomplete = () =>
        conflict
          ? reject(new Error("Фото уже изменили в другой вкладке"))
          : resolve(result);
      tx.onabort = () => reject(tx.error);
      const meta = store.get(key);
      meta.onsuccess = () => {
        const old = meta.result as WallOptions | undefined;
        if (!change) {
          if (old) {
            if (cachedId === old.id) {
              result = { options: old };
              return;
            }
            const binary = store.get(image);
            binary.onsuccess = () => {
              if (binary.result instanceof ArrayBuffer)
                result = { options: old, bytes: binary.result };
            };
          }
          return;
        }
        if (
          change.expected !== undefined &&
          change.expected !== (old?.id || "")
        ) {
          conflict = true;
          return;
        }
        switch (change.kind) {
          case "delete":
            store.delete(key);
            store.delete(image);
            break;
          case "adjust":
            if (old) {
              result = { options: { ...old, ...change.patch, id: old.id } };
              store.put(result.options, key);
            }
            break;
          case "put":
            store.put(change.data.options, key);
            store.put(change.data.bytes, image);
            break;
        }
      };
    },
  );
}
