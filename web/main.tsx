/// <reference types="vite/client" />
import React, {
  useEffect as effect,
  useLayoutEffect as layout,
  useState as state,
  useRef as ref,
  useSyncExternalStore,
  ReactNode,
} from "react";
import { JoinChallenge } from "./JoinChallenge";
import { Devices } from "./Devices";
import { Scheduled } from "./Scheduled";
import { ScheduledButton, ScheduleOverview } from "./ScheduleOverview";
import { hold } from "./hold";
import { stamp, when, useLocalDay } from "./chatTime";
import { addressFor, messageReference, useMessageLinks } from "./MessageLinks";
import { FolderTabs } from "./FolderTabs";
import { CollectionEditor } from "./CollectionEditor";
import { useRoomWall, wallProps, WallPicture } from "./PersonalWallpaper";
import { SavedHeading } from "./SavedHeading";
import { MessagePin } from "./MessagePin";
import { LaterBar, laterTab, chatTabs, needsAttention, laterPreview, laterTitle, changeLater } from "./Later";
import { ForwardLabel, ForwardSheet } from "./Forward";
import { GroupLeave } from "./GroupLeave";
import { GroupBadge, GroupEditor } from "./GroupProfile";
import { GroupMember } from "./GroupMember";
import { AvatarCrop } from "./AvatarCrop";
import { PendingMessage, PendingDetails } from "./outbox";
import { createRoot } from "react-dom/client";
import {
  MessageCircle,
  CalendarClock,
  Flag,
  FlagOff,
  Link2,
  Bookmark,
  Folder as FolderIcon,
  Settings,
  SquarePen,
  Search,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Plus,
  ArrowUp,
  Smile,
  Paperclip,
  Image as Picture,
  SmilePlus,
  Keyboard,
  UserPlus,
  UsersRound,
  CircleCheck,
  CircleAlert,
  Circle,
  CirclePlus,
  Scale,
  Sparkles,
  CloudRain,
  ChartNoAxesColumn,
  ListChecks,
  Mic,
  Pin,
  PinOff,
  ArrowUpToLine,
  Copy,
  Columns2,
  Reply,
  Forward,
  Quote,
  MessagesSquare,
  Trash2,
  Pencil,
  BellOff,
  Bell,
  Archive,
  Users,
  UserRoundPlus,
  User,
  Shield,
  Paintbrush,
  Laptop,
  Database,
  Wifi,
  WifiOff,
  Info,
  Check,
  CheckCheck,
  Download,
  X,
  Layers,
  Link,
  LogOut,
  VolumeX,
  RefreshCw,
  AtSign,
  ArrowDown,
  Square,
  BookmarkPlus,
  type LucideIcon,
} from "lucide-react";
import { loginHint, linking } from "./loginHint";
import { Invitation } from "./Invitation";
import { HostedLogin } from "./HostedLogin";
import { AccessQueue,KeyHint } from "./HostedAccess";
import { captureEntry,forgetEntry } from "./entryLinks";
import { MessageAlert, RoomAlerts } from "./MessageAlerts";
import {
  client as c,
  subscribe,
  snapshot,
  Row,
  Msg,
  Room,
  Folder,
  uuid,
  fileURL,
  say,
} from "./client";
import { Attachment, Media, MediaStage } from "./Media";
import { backFromMedia, viewerVisible } from "./viewer";
import { useTailReceipt } from "./receipt";
import { AttachmentReview } from "./AttachmentReview";
import { roomTransfer, TransferBar, UploadSummary, ThreadTransfer, UploadsList, useMediaExitWarning } from "./transfers";
import { useRecording } from "./recording";
import { PollEditor, Poll } from "./polls";
import { EditComparison, useMessageEdit } from "./edits";
import { MessageLength } from "./messageLength";
import { useLargePaste } from "./largePaste";
import { messageBody, symbolCount, textDocument, textLimit } from "./messageText";
import { TaskCard, TaskEditor } from "./tasks";
import stickerPacks from "./sticker-packs.json";
import "./style.css";
import "./experience.css";
import { Folders, FolderEdit } from "./folders";
import {
  palette, lightPalette, accentNames, baseStyle, stylePrefs, updateStyle,
  designOf, designProps, Texture, Designer, DesignCard, shareDesign,
} from "./designer";
import "./designer.css";
import { LiveWallpaper } from "./LiveWallpaper";
import { useMentionCompletion } from "./mentions";
import { useMessageJump, backFromJump, JumpHeader, JumpNotice, JumpEdge, ContextLink, type JumpTarget } from "./MessageJump";
import { DaySearch } from "./DaySearch";
import { SearchControls, SearchNotice, SearchPageButton, useConversationSearch, type SearchBookmark } from "./ConversationSearch";
import { useGlobalSearch, GlobalResults, SearchScopes, type Hit } from "./GlobalSearch";
import { ThreadInbox, readPosition, readByOthers, unreadRoots, useReadTarget } from "./ThreadInbox";
import { MainInbox, readTimeline } from "./MainInbox";
import { MessageBody, MessageReader, type ReadingSource, needsReading } from "./Reading";
import {
  commentCount, removedRoot, useDiscussion, QuotePicker, QuoteShortcut,
  ThreadButton, ThreadRoot, selectedFor,
} from "./discussion";
const names = [
  "#66caff",
  "#ff8985",
  "#80e19e",
  "#e8b771",
  "#c49dff",
  "#f893c5",
];
const color = (s: string) =>
  names[
    Array.from(String(c.user(s).nick || s)).reduce(
      (a, x) => a + x.codePointAt(0)!,
      0,
    ) % names.length
  ];
const peopleRules = new Intl.PluralRules("ru");
const countPeople = (n: number) =>
  n +
  " " +
  ({ one: "участник", few: "участника", many: "участников" } as Row)[
    peopleRules.select(n)
  ];
const preview = (m?: Msg) => m?.text || m?.filename || "Нет сообщений";
const chatPreview = (text: string) =>
  text.length > 360 ? text.slice(0, 360).replace(/[\uD800-\uDBFF]$/, "") + "…" : text;
function Btn({
  icon: I,
  label,
  on,
  cls = "",
  children,
  ...props
}: {
  icon: LucideIcon;
  label: string;
  on?: () => void;
  cls?: string;
  children?: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={"icon " + cls}
      onClick={on}
      title={label}
      aria-label={label}
      {...props}
    >
      <I size={23} />
      {children}
    </button>
  );
}
function RowBtn({ icon: I, children, on, cls = "", end, pressed }: any) {
  return (
    <button className={"row " + cls} onClick={on} aria-pressed={pressed}>
      <I size={21} />
      <span>{children}</span>
      {end ?? <ChevronRight size={17} />}
    </button>
  );
}
function Logo({ sample = -1 }: { sample?: number } = {}) {
  return (
    <img
      alt="ХСН"
      className="logo"
      src={
        "/wordmark-" +
        ((
          sample === -1
            ? document.documentElement.dataset.theme === "light"
            : sample !== 1
        )
          ? "graphite"
          : c.settings.accent === palette[1]
            ? "mint"
            : "green") +
        ".svg"
      }
    />
  );
}
function Avatar({
  uid,
  room: r,
  size = 48,
}: {
  uid?: string;
  room?: Room;
  size?: number;
}) {
  if (r) {
    if (r.kind === "group" && r.tone) return <GroupBadge room={r} size={size} />;
    let ids = r.people.map((x) => x.uid).filter((id) => id !== c.me);
    if (r.kind === "group" && ids.length) {
      const group = [...ids, c.me].slice(0, 3);
      return (
        <span className="cluster" style={{ width: size, height: size }}>
          {group.map((id) => (
            <Avatar key={id} size={size * 0.65} uid={id} />
          ))}
        </span>
      );
    }
    uid = ids[0] || c.me;
  }
  let u = c.user(uid || "");
  const initials = String(u.name)
    .trim()
    .split(/\s+/)
    .slice(0, size > 32 ? 2 : 1)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: size * (initials.length > 1 ? 0.33 : 0.37),
        background: color(u.id || ""),
      }}
    >
      {u.avatar ? <img src={u.avatar} /> : initials}
    </span>
  );
}
function SearchBox({
  value,
  set,
  hint = "Поиск",
  autoFocus = false,
  onEnter,
  onStep,
}: any) {
  return (
    <label className="search">
      <Search size={20} />
      <input
        value={value}
        type="search"
        autoFocus={autoFocus}
        onKeyDown={(e) => {
          if (
            onStep &&
            !e.nativeEvent.isComposing &&
            !e.altKey &&
            !e.metaKey &&
            !e.ctrlKey &&
            !e.shiftKey &&
            (e.key === "ArrowDown" || e.key === "ArrowUp")
          ) {
            e.preventDefault();
            onStep(e.key === "ArrowDown" ? 1 : -1);
          }
          if (e.key === "Enter" && !e.nativeEvent.isComposing) onEnter?.();
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            e.preventDefault();
            set("");
          }
        }}
        placeholder={hint}
        aria-label={hint}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
let sheet: (n: ReactNode, anchor?: Element | null) => void,
  go: (r: string, target?: JumpTarget) => void,
  tab: (i: number, p?: string) => void;
const close = () => sheet(null);


const mobileQuery =
  "(max-width: 740px), (max-height: 500px) and (pointer: coarse)";
function Modal({
  children,
  anchor,
}: {
  children: ReactNode;
  anchor?: Element | null;
}) {
  const panel = ref<HTMLDivElement>(null);
  layout(() => {
    const el = panel.current!,
      holder = el.parentElement!;
    const position = () => {
      if (!anchor || matchMedia(mobileQuery).matches) {
        el.style.removeProperty("left");
        el.style.removeProperty("top");
        return;
      }
      const a = anchor.getBoundingClientRect(),
        bounds = holder.getBoundingClientRect();
      const x = a.x - bounds.x,
        y = a.y - bounds.y;
      let left =
        x + a.width / 2 > bounds.width / 2 ? x + a.width - el.offsetWidth : x;
      let top = y + a.height + 7;
      if (top + el.offsetHeight > bounds.height - 10) {
        top = y - el.offsetHeight - 7;
        // Tall messages leave room on either side.
        if (top < 10) {
          if (x > el.offsetWidth + 16) left = x - el.offsetWidth - 8;
          else if (x + a.width + el.offsetWidth + 16 < bounds.width)
            left = x + a.width + 8;
          top = y + (a.height - el.offsetHeight) / 2;
        }
      }
      el.style.left =
        Math.max(10, Math.min(bounds.width - el.offsetWidth - 10, left)) + "px";
      el.style.top =
        Math.max(10, Math.min(bounds.height - el.offsetHeight - 10, top)) +
        "px";
    };
    // A new sheet can reuse the desktop dialog or mobile bottom sheet.
    // Reset the old panel's position without disturbing an autofocus field.
    if (!el.querySelector("input:focus,textarea:focus")) el.scrollTop = 0;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    position();
    const observer = new ResizeObserver(position);
    observer.observe(el);
    observer.observe(holder);
    return () => observer.disconnect();
  }, [children, anchor]);
  return (
    <div
      className={"overlay" + (anchor ? " contextual" : "")}
      onClick={close}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div
        className="sheet scroll"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={anchor ? "Действия" : "ХСН"}
        ref={panel}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== "Tab") return;
          const nodes = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled),textarea,select,a[href]",
            ),
          ).filter((x) => x.offsetWidth);
          const first = nodes[0],
            last = nodes[nodes.length - 1];
          if (!first) {
            e.preventDefault();
            return;
          }
          if (
            document.activeElement === e.currentTarget ||
            document.activeElement === (e.shiftKey ? first : last)
          ) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          }
        }}
      >
        <Btn icon={X} label="Закрыть" cls="close" on={close} />
        {children}
      </div>
    </div>
  );
}
function confirmAction(
  title: string,
  detail: string,
  label: string,
  action: () => void,
  destructive = true,
) {
  sheet(
    <>
      <h2>{title}</h2>
      <p>{detail}</p>
      <button
        className={destructive ? "primary destructive" : "primary"}
        onClick={() => {
          close();
          action();
        }}
      >
        {label}
      </button>
      <button className="link" onClick={close}>
        Отмена
      </button>
    </>,
  );
}
function Login() {
  const [name, N] = state(""),
    [nick, K] = state(() => loginHint(location.hash)),
    [recovery, Recover] = state(""),
    [link, L] = state(() => linking(location.hash) || location.hash.startsWith("#m/")),
    [withCode, useCode] = state(false),
    [q, Q] = state<Row>(),
    [busy, B] = state(false);
  const suggested = ref(loginHint(location.hash));
  effect(() => {
    const useLink = () => {
      if ((!linking(location.hash) && !location.hash.startsWith("#m/")) || q || busy) return;
      const next = loginHint(location.hash);
      const was = suggested.current;
      suggested.current = next;
      K(value => !value || value === was ? next : value);
      L(true);
      Recover("");
      useCode(false);
    };
    window.addEventListener("hashchange", useLink);
    return () => window.removeEventListener("hashchange", useLink);
  }, [q, busy]);
  if (c.hosted && c.space && c.login && !c.sessionChanged) return <HostedLogin logo={<Logo/>}/>;
  if (c.sessionChanged)
    return (
      <div className="login">
        <form onSubmit={(e) => { e.preventDefault(); location.reload(); }}>
          <Logo />
          <h1>В другой вкладке сменился профиль</h1>
          <p>Мы остановили отправку из этой вкладки, чтобы сообщения не ушли от чужого имени.</p>
          <button className="primary">Открыть текущий профиль</button>
        </form>
      </div>
    );
  return (
    <div className="login">
      {c.login && c.space && (
        <LiveWallpaper fx={{kind:"aurora",speed:1,amount:4,interact:true}}/>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if(busy || q)return;
          const assisted = (e.nativeEvent as SubmitEvent).submitter?.id === "withHost";
          B(true);
          try {
            Q(
              await c.api("join", {
                assisted,
                name,
                nick,
                link,
                recovery: link && !assisted && withCode ? recovery.trim() : "",
              }),
            );
          } catch (e) {
            say(e);
          } finally {
            B(false);
          }
        }}
      >
        <Logo />
        {!q && <div className="privateSpace"><Shield size={14} /> {location.hash.startsWith("#m/") ? "Сообщение для участников чата" : "Закрытый чат для своих"}</div>}
        <h1>{q ? (q.assisted ? "Вернуть доступ" : "Сверьте код") : c.space || "Вход в ХСН"}</h1>
        {!c.login || !c.space ? (
          <>
            <p>{c.status}</p>
            <button
              type="button"
              className="secondary"
              onClick={() => location.reload()}
            >
              Повторить
            </button>
          </>
        ) : q ? (
          <JoinChallenge
            ticket={q}
            personal={link && !withCode}
            link={link}
            back={() => Q(undefined)}
          />
        ) : (
          <>
            {!link && (
              <label>
                <User />
                <input
                  placeholder="Имя"
                  disabled={busy}
                  required
                  maxLength={48}
                  value={name}
                  onChange={(e) => N(e.target.value)}
                />
              </label>
            )}
            <label>
              <AtSign />
              <input
                required
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="Ник"
                disabled={busy}
                value={nick}
                onChange={(e) => K(e.target.value)}
              />
            </label>
            {link && !withCode && <p className="linkHelp">{suggested.current && nick === suggested.current
              ? "Проверьте ник из ссылки. Запросите привязку и сверьте коды на двух устройствах."
              : "Введите прежний ник. Подтвердите вход на своём устройстве или обратитесь к организатору."}</p>}
            {link && withCode && (
              <label>
                <Shield />
                <input
                  autoCapitalize="none"
                  autoComplete="off"
                  type="password" disabled={busy} placeholder="Код восстановления" aria-label="Код восстановления"
                  value={recovery}
                  onChange={(e) => Recover(e.target.value)}
                />
              </label>
            )}
            <button disabled={busy || (withCode && !recovery.trim())} className="primary">
              {link ? (withCode ? "Войти по коду" : "Запросить привязку") : "Продолжить"}
            </button>
            {link && <>
              <button type="submit" id="withHost" disabled={busy} className="secondary">Восстановить через организатора</button>
              <button type="button" disabled={busy} className="link switchMethod" onClick={()=>{Recover(""); useCode(!withCode)}}>{withCode ? "У меня есть активное устройство" : "У меня есть сохранённый код"}</button>
            </>}
            {!link && <div className="or">или</div>}
            <button
              type="button"
              disabled={busy}
              className={link ? "link switchMethod" : "secondary"}
              onClick={() => { if (link && nick === suggested.current) K(""); else if (!link && !nick) K(suggested.current); L(!link); useCode(false); Recover(""); }}
            >
              {link ? "Новый участник" : "У меня есть профиль"}
            </button>
          </>
        )}
        <p>{!q && !link ? "Интернет лёг? Хрен с ним. Свои на связи." : "Остальное — хрен с ним."}</p>
        {location.protocol === "http:" && (
          <small>
            Тестовая сеть · без шифрования
            <br />
            Данные и сессии могут быть перехвачены.
          </small>
        )}
      </form>
    </div>
  );
}

function contacts(q: string) {
  const term = q.trim().toLowerCase();
  return c.users
    .filter(
      (u) =>
        u.id !== c.me && (u.name + " @" + u.nick).toLowerCase().includes(term),
    )
    .sort((a, b) => Number(!!b.online) - Number(!!a.online));
}
async function openChat(ids: string[], title = "") {
  const direct =
    !title &&
    c.rooms.find(
      (r) => r.kind === "direct" && r.people.some((p) => p.uid === ids[0]),
    );
  const room = direct || (await c.action("chat", { ids, title }));
  if (room) {
    close();
    go(room.id);
  }
}
function Contact({
  u,
  selected,
  on,
}: {
  u: Row;
  selected?: boolean;
  on: () => void;
}) {
  return (
    <button className="row person" onClick={on} aria-pressed={selected}>
      <span className={"portrait" + (c.connected && u.online ? " online" : "")}>
        <Avatar uid={u.id} size={39} />
      </span>
      <span>
        {u.name}
        <small>
          @{u.nick}
          {c.connected && u.online && " · В сети"}
        </small>
      </span>
      {selected === undefined ? (
        <MessageCircle size={18} />
      ) : selected ? (
        <CircleCheck className="green" size={21} />
      ) : (
        <Circle size={21} />
      )}
    </button>
  );
}
function NewChat({ group = false }: { group?: boolean } = {}) {
  useSyncExternalStore(subscribe, snapshot);
  const [isGroup, G] = state(group),
    [title, T] = state(""),
    [q, Q] = state(""),
    [ids, S] = state<string[]>([]),
    [busy, B] = state(false);
  const list = contacts(q);
  const choose = async (id: string) => {
    if (isGroup) {
      S(ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]);
      return;
    }
    if (busy) return;
    B(true);
    await openChat([id]);
    B(false);
  };
  return (
    <>
      <h2>{isGroup ? "Новая группа" : "Новый чат"}</h2>
      <div className="segment">
        <button aria-pressed={!isGroup} onClick={() => G(false)}>
          <User size={16} />
          Личный чат
        </button>
        <button aria-pressed={isGroup} onClick={() => G(true)}>
          <UsersRound size={17} />
          Группа
        </button>
      </div>
      {isGroup && (
        <input
          className="groupName"
          autoFocus
          maxLength={64}
          placeholder="Название группы"
          value={title}
          onChange={(e) => T(e.target.value)}
        />
      )}
      <SearchBox
        value={q}
        set={Q}
        hint="Имя или ник"
        autoFocus={!group}
        onEnter={() => list[0] && choose(list[0].id)}
      />
      {isGroup && !!ids.length && (
        <div className="picked">
          {ids.map((id) => (
            <button key={id} onClick={() => choose(id)}>
              {c.user(id).name}
              <X size={14} />
            </button>
          ))}
        </div>
      )}
      <div className="peopleList scroll">
        {list.map((u) => (
          <Contact
            key={u.id}
            u={u}
            selected={isGroup ? ids.includes(u.id) : undefined}
            on={() => choose(u.id)}
          />
        ))}
        {!list.length && (
          <p>
            {q
              ? "Никого не нашли. Проверьте имя или ник."
              : "Здесь появятся участники вашего пространства."}
          </p>
        )}
      </div>
      {isGroup && (
        <button
          className="primary"
          disabled={!ids.length || !title.trim() || busy}
          onClick={async () => {
            B(true);
            await openChat(ids, title.trim());
            B(false);
          }}
        >
          Создать группу{ids.length > 0 && " · " + (ids.length + 1)}
        </button>
      )}
      <button className="inlineAction" onClick={() => sheet(<Invite />)}>
        <UserPlus size={17} />
        Пригласить участников
      </button>
    </>
  );
}
function copy(t: string, success: string | (() => void) = "Скопировано") {
  const done = () => typeof success === "string" ? say(success) : success();
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(t).then(done, () => prompt("Скопируйте текст", t));
    return;
  }
  const target = document.activeElement;
  const el = document.createElement("textarea");
  el.readOnly = true;
  el.style.cssText = "position:fixed;inset:0;opacity:0;pointer-events:none";
  document.body.append(el);
  let ok = false;
  try {
    el.value = t;
    el.select();
    el.setSelectionRange(0,t.length);
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    el.remove();
    if (target instanceof HTMLElement) target.focus({preventScroll:true});
  }
  if (ok) done();
  else prompt("Скопируйте текст",t);
}
function Invite({device = false}: {device?: boolean}) {
  return <Invitation copyLink={copy} device={device} />;
}
// Build this once for both ordering and row previews. Avoid a full
// history filter on each comparison when the list has many conversations.
function latestPosts() {
  const byRoom = new Map<string, Msg>();
  for (const message of c.messages) {
    if (!message.deleted) byRoom.set(message.room, message);
  }
  return byRoom;
}
function sorted(folder: Folder, arch = false, latest = latestPosts()) {
  let list = c.rooms.filter(
    (r) =>
      r.kind !== "saved" &&
      !!r.archive === arch &&
      (folder.id === "all" ||
        (folder.id === "private" && r.kind === "direct") ||
        (folder.id === laterTab && !!r.later) ||
        folder.ids.includes(r.id)) &&
      (!folder.hide || needsAttention(r)),
  );
  return list.sort((a, b) => {
    const pinned = (b.pinRank || 0) - (a.pinRank || 0);
    if (pinned) return pinned;
    if (folder.sort === 1 && needsAttention(a) !== needsAttention(b)) return needsAttention(b) ? 1 : -1;
    if (folder.sort !== 2) {
      const recent = (latest.get(b.id)?.seq || 0) - (latest.get(a.id)?.seq || 0);
      if (recent) return recent;
    }
    return c.title(a).localeCompare(c.title(b), "ru", { numeric: true });
  });
}
function ChatList({
  active,
  shortcutRooms,
  browsingResults,
}: {
  active: string;
  shortcutRooms: React.RefObject<Room[] | null>;
  browsingResults: boolean;
}) {
  let [q, Q] = state(""),
    [folder, F] = state("all"),
    [arch, A] = state(false);
  const tabs = chatTabs();
  const f = tabs.find((x) => x.id === folder) ?? c.allChatsFolder;
  const laterList = !q.trim() && f.id === laterTab;
  const find = useGlobalSearch(q);
  const chooseHit = (hit: Hit) => {
    if (!c.chat(hit.room)) return;
    find.setChoice(hit);
    go(hit.room, {
      seq: hit.seq,
      thread: hit.thread,
      via: "global",
      phrase: q.trim(),
    });
  };
  const listView = ref<HTMLDivElement>(null);
  layout(() => {
    if (listView.current) listView.current.scrollTop = 0;
  }, [q, find.scope, find.kind, find.number, f.id, arch]);
  effect(() => {
    if (folder !== f.id) F(f.id);
  }, [folder, f.id]);
  effect(() => {
    if (active && !browsingResults) Q("");
  }, [active, browsingResults]);
  const users = q.trim() && find.showPeople ? contacts(q) : [];
  const latest = latestPosts();
  const allRooms = !find.showChats
    ? []
    : q.trim()
      ? c.rooms.filter((r) => r.kind !== "saved")
      : sorted(f, arch, latest);
  const term = q.trim().toLowerCase();
  const list = !term
    ? allRooms
    : allRooms.filter(
        (r) =>
          c.title(r).toLowerCase().includes(term) ||
          (!find.launch &&
            c.inRoom(r.id).some((m) => m.text?.toLowerCase().includes(term))),
      );
  layout(() => {
    shortcutRooms.current = list;
    return () => {
      shortcutRooms.current = null;
    };
  }, [list, shortcutRooms]);
  return (
    <>
      <SearchBox
        value={q}
        set={(value: string) => {
          find.reset();
          Q(value);
        }}
        hint={
          c.globalSearchAPI ? "Чаты, люди, сообщения" : "Поиск чатов и людей"
        }
        onStep={find.items.length ? find.step : undefined}
        onEnter={() => {
          if (find.selected) chooseHit(find.selected);
          else if (users[0]) openChat([users[0].id]);
          else if (list[0]) go(list[0].id);
          else if (find.items[0]) chooseHit(find.items[0]);
        }}
      />
      {find.launch ? (
        <SearchScopes find={find} />
      ) : (
        <div className="between">
          <FolderTabs
            folders={tabs}
            current={arch ? "" : f.id}
            choose={(id) => { Q(""); F(id); A(false); }}
          />
          <Btn icon={FolderIcon} label="Папки чатов" on={() => tab(2)} />
        </div>
      )}
      <div className="list scroll" ref={listView}>
        {users.length > 0 && (
          <>
            <h3 className="listLabel">Люди</h3>
            {users.map((u) => (
              <Contact key={u.id} u={u} on={() => openChat([u.id])} />
            ))}
          </>
        )}
        {q.trim() && !!list.length && (
          <h3 className="listLabel">
            {find.launch ? "Чаты" : "Чаты и сообщения"}
          </h3>
        )}
        {arch && !q.trim() && (
          <RowBtn icon={ChevronLeft} on={() => A(false)}>
            Из архива к чатам
          </RowBtn>
        )}
        {list.map((r) => {
          const last = latest.get(r.id);
          const mark = laterList ? r.later : undefined;
          const showInfo = () => sheet(<InfoView id={r.id} onPromote={() => {
            if (listView.current && !term) listView.current.scrollTop = 0;
          }} />);
          const upload = roomTransfer(r.id);
          return (
            <button
              key={r.id}
              {...hold(showInfo)}
              aria-keyshortcuts="Shift+F10"
              onKeyDown={(e) => {
                if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                  e.preventDefault();
                  showInfo();
                }
              }}
              onClick={() => go(r.id, mark ? {seq:mark.seq,thread:mark.thread,via:"later"} : undefined)}
              className={"chat " + (r.id === active ? "selected" : "")}
            >
              <span
                className={
                  "portrait" +
                  (c.connected &&
                  r.kind === "direct" &&
                  c.user(r.people.find((p) => p.uid !== c.me)?.uid).online
                    ? " online"
                    : "")
                }
              >
                <Avatar room={r} size={46} />
              </span>
              <span className="pair">
                <span className="chatName">
                  <strong>{c.title(r)}</strong>
                  {r.later && <Flag size={13} className="laterFlag" aria-label="Вернуться позже" />}
                  {!!r.pinRank && <Pin size={13} aria-label="Закреплённый чат" />}
                </span>
                <span>
                  {mark ? laterPreview(r) : upload ? (
                    <UploadSummary item={upload} />
                  ) : c.drafts[r.id] ? (
                    <>
                      <em>Черновик · </em>
                      {chatPreview(c.drafts[r.id])}
                    </>
                  ) : (
                    <>
                      {last?.uid === c.me
                        ? "Вы · "
                        : last && r.kind === "group"
                          ? c.user(last.uid).name.split(" ")[0] + " · "
                          : ""}
                      {last?.thread
                        ? "Комментарий · "
                        : last?.options
                          ? "Опрос · "
                          : last?.tasks
                            ? "Список дел · "
                            : ""}
                      {messageReference(last?.text) ? "Ссылка на сообщение" : chatPreview(preview(last))}
                    </>
                  )}
                </span>
              </span>
              <span className="meta">
                {c.queue.some((x) => x.room === r.id && x.error) ? (
                  <span
                    className="outboxAlert"
                    title="Есть неотправленные сообщения"
                  >
                    <CircleAlert
                      size={14}
                      aria-label="Есть неотправленные сообщения"
                    />
                    {when(last, true)}
                  </span>
                ) : (
                  when(last, true)
                )}
                {r.unread > 0 || r.mentions > 0 ? (
                  <span className="roomCounts">
                    {r.mentions > 0 && (
                      <b
                        className="mentionBadge"
                        aria-label={"Упоминания · " + r.mentions}
                        title={"Упоминания · " + r.mentions}
                      >
                        @{r.mentions > 1 ? r.mentions : ""}
                      </b>
                    )}
                    {r.unread > 0 && <b className="badge">{r.unread}</b>}
                  </span>
                ) : r.alerts === "important" ? (
                  <AtSign size={14} aria-label="Только важные уведомления" />
                ) : !!r.mute ? (
                  <BellOff size={14} aria-label="Уведомления выключены" />
                ) : (
                  <i />
                )}
              </span>
            </button>
          );
        })}
        <GlobalResults
          find={find}
          open={chooseHit}
          portrait={(room) => <Avatar room={room} size={36} />}
          when={(hit) => when(hit, true)}
          showEmpty={!list.length && !users.length}
        />
        {!find.enabled && !list.length && !users.length && (
          <p className="empty">
            {q ? "Ничего не найдено" : "В этой папке нет чатов"}
          </p>
        )}
        {!arch && !q.trim() && c.rooms.some((r) => r.archive) && (
          <RowBtn icon={Archive} on={() => {
            if (f.id === laterTab) F("all");
            A(true);
          }}>
            Архив
          </RowBtn>
        )}
      </div>
    </>
  );
}
function RoomPinActions({ room, onPromote }: { room: Room; onPromote?: () => void }) {
  if (!c.roomPinAPI || room.kind === "saved") return null;
  const rank = room.pinRank || 0;
  const canPromote = rank > 0 && c.rooms.some(
    (item) => !!item.archive === !!room.archive && (item.pinRank || 0) > rank,
  );
  const choose = async (mode: "pin" | "unpin" | "first") => {
    close();
    const result = await c.action("roomPin", { room: room.id, mode });
    if (!result) return;
    if (mode !== "unpin" && !result.same) onPromote?.();
    if (!onPromote) say(mode === "unpin" ? "Чат откреплён" : mode === "pin" ? "Чат закреплён у вас" : "Чат на первом месте");
  };
  return (
    <>
      <RowBtn icon={rank ? PinOff : Pin} on={() => choose(rank ? "unpin" : "pin")} end={false}>
        {rank ? "Открепить чат" : "Закрепить чат"}
      </RowBtn>
      {canPromote && (
        <RowBtn icon={ArrowUpToLine} cls="pinRise" on={() => choose("first")} end={false}>
          Поднять на первое место
        </RowBtn>
      )}
    </>
  );
}
function InfoView({ id, onPromote }: { id: string; onPromote?: () => void }) {
  useSyncExternalStore(subscribe, snapshot);
  const [q, Q] = state(""),
    [adding, A] = state(false);
  const r = c.chat(id);
  effect(() => { if (!r) close(); }, [!!r]);
  const manageable = r?.kind === "group" && r.role === "admin" && id !== "general";
  effect(() => { if (adding && !manageable) { A(false); Q(""); } }, [adding, manageable]);
  if (!r) return null;
  const admin = r.kind === "group" && r.role === "admin";
  const matching = contacts(q).filter(
    (u) => r.people.some((p) => p.uid === u.id) !== adding,
  );
  return (
    <>
      <div className="chatProfileHead">
        <Avatar room={r} size={47} />
        <div>
          <h2>{c.title(r)}</h2>
          <small>{r.kind === "group" ? countPeople(r.people.length)
            : "@" + c.user(r.people.find((p) => p.uid !== c.me)?.uid).nick}</small>
        </div>
        {!adding && manageable && c.groupAPI > 0 && (
          <Btn icon={Pencil} label="Изменить группу" on={() => sheet(
            <GroupEditor initial={r}
              preview={(room) => <Avatar room={room} size={52} />}
              done={() => c.chat(id) ? sheet(<InfoView id={id} onPromote={onPromote} />) : close()} />
          )} />
        )}
      </div>
      {!adding && (
        <>
          {r.about && <p className="chatAbout">{r.about}</p>}
          <div className="chatProfileQuick">
            <RoomPinActions room={r} onPromote={onPromote} />
            <RowBtn icon={Archive} end={false} on={() => {
              c.action("archive", { room: id, value: !r.archive });
              close();
            }}>
              {r.archive ? "Вернуть в чаты" : "В архив"}
            </RowBtn>
            <RowBtn icon={Paperclip} end={false} on={() => sheet(<Media room={id} />)}>
              Вложения
            </RowBtn>
          </div>
          <RoomAlerts room={r} />
          <RowBtn icon={Paintbrush} on={() => {
            if (c.room !== id) go(id);
            sheet(<RoomAppearance id={id} />);
          }}>
            Оформление чата
          </RowBtn>
          <RowBtn icon={Link} on={() => sheet(<Invite />)}>
            Пригласить в пространство
          </RowBtn>
        </>
      )}
      <div className="chatMembersTitle">
        <h3>{adding ? "Выберите участников" : "Участники · " + r.people.length}</h3>
        {manageable && <Btn icon={adding ? ChevronLeft : UserPlus} cls="green"
          label={adding ? "К списку участников" : "Добавить участников"}
          on={() => { Q(""); A(!adding); }} />}
      </div>
      {(adding || r.people.length > 4) && (
        <SearchBox value={q} set={Q} hint="Имя или ник" />
      )}
      {matching.length === 0 && (q || adding) && (
        <p>
          {q
            ? "Никого не нашли. Проверьте имя или ник."
            : "Все участники пространства уже в группе."}
        </p>
      )}
      {!adding && !q && (
        <div className="row">
          <Avatar uid={c.me} size={36} />
          <span>
            Вы<small>@{c.user(c.me).nick}{r.role === "admin" && " · Админ"}</small>
          </span>
          {c.leaveAPI > 0 && r.kind === "group" && id !== "general" && r.people.length > 1 && (
            <button className="leaveAction" aria-label="Выйти из группы" onClick={() =>
              sheet(<GroupLeave initial={r} portrait={(uid) => <Avatar uid={uid} size={36} />}
                close={close} cancel={() => sheet(<InfoView id={id} onPromote={onPromote} />)} />)
            }>
              <LogOut size={16} />Выйти
            </button>
          )}
        </div>
      )}
      {matching.map((u) => {
        let p = r.people.find((x) => x.uid === u.id);
        if (adding)
          return p ? null : (
            <button
              className="row person groupAddMember"
              key={u.id}
              onClick={() =>
                c.action("member", { id: u.id, room: id, role: "member", previous: "" })
              }
            >
              <Avatar uid={u.id} size={36} />
              <span>
                <strong>{u.name}</strong>
                <small>@{u.nick}</small>
              </span>
              <Plus className="green" size={19} />
            </button>
          );
        if (!p) return null;
        if (r.kind === "group") {
          return (
            <GroupMember key={u.id + ":" + p.role + ":" + admin}
              room={id} member={u} role={p.role}
              canManage={admin && (id !== "general" || u.id !== c.owner)}
              avatar={<Avatar uid={u.id} size={36} />}
              message={() => openChat([u.id])}
            />
          );
        }
        return (
          <div className="row" key={u.id}>
            <Avatar uid={u.id} size={36} />
            <span>{u.name}<small>@{u.nick}</small></span>
          </div>
        );
      })}
    </>
  );
}
const quickReactions = ["❤️", "👍", "🔥", "🤣", "👏", "😮"];
const otherReactions = [
  "👌",
  "👎",
  "😍",
  "💯",
  "✨",
  "🥳",
  "😢",
  "🤝",
  "🫶",
  "💔",
  "😁",
  "🤔",
  "😡",
  "😎",
  "🙏",
  "🤗",
  "💚",
  "🚀",
];
const packs = stickerPacks.map(({ id, title, labels }) => ({
  id,
  title,
  items: labels.map((label, index) => ({
    id: id + "-" + (index + 1),
    pack: id,
    text: "Стикер · " + label,
  })),
}));
type Sticker = (typeof packs)[number]["items"][number];
const stickerIndex = new Map(
  packs.flatMap((p) => p.items).map((item) => [item.id, item]),
);
// This is a local picker preference. Keep it scoped to this profile and space.
const lastPack = new Map<string, string>();
const packKey = () => "xcn.stickerPack." + c.key;
function selectedPack() {
  let id = lastPack.get(packKey());
  try {
    id ??= localStorage.getItem(packKey()) ?? undefined;
  } catch {}
  return packs.find((pack) => pack.id === id) ?? packs[0];
}
const editable = (m: Msg) =>
  m.uid === c.me && !m.deleted && !m.options && !m.frozen && !m.sticker && !m.design;

function EmojiPicker({
  insert,
  sendSticker,
}: {
  insert: (emoji: string) => void;
  sendSticker?: (sticker: Sticker) => void;
}) {
  const [pack, showPack] = state(false);
  const [selected, select] = state(selectedPack);
  const switchPack = (item: (typeof packs)[number]) => {
    select(item);
    lastPack.set(packKey(), item.id);
    try {
      localStorage.setItem(packKey(), item.id);
    } catch {}
  };
  return (
    <div className="emojiPicker">
      {sendSticker && (
        <div className="segment">
          <button aria-pressed={!pack} onClick={() => showPack(false)}>
            Эмодзи
          </button>
          <button aria-pressed={pack} onClick={() => showPack(true)}>
            Стикеры
          </button>
        </div>
      )}
      {pack && sendSticker ? (
        <>
          <div
            className="packSwitcher"
            role="group"
            aria-label="Наборы стикеров"
          >
            {packs.map((item) => (
              <button
                key={item.id}
                aria-pressed={item === selected}
                onClick={() => switchPack(item)}
              >
                {item.id === "law" ? (
                  <Scale size={16} aria-hidden="true" />
                ) : (
                  <Sparkles size={16} aria-hidden="true" />
                )}
                {item.title}
              </button>
            ))}
          </div>
          <div
            className="stickerGrid scroll"
            key={selected.id}
            data-pack={selected.id}
          >
            {selected.items.map((sticker) => (
              <button
                key={sticker.id}
                aria-label={sticker.text}
                title={sticker.text}
                onClick={() => sendSticker(sticker)}
              >
                <img
                  src={"/preview-" + sticker.id + ".png"}
                  alt={sticker.text}
                  draggable={false}
                />
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="emojis">
          {[
            ...quickReactions,
            ...otherReactions,
            "🙂",
            "😊",
            "😂",
            "😅",
            "🥹",
            "🥰",
          ].map((x) => (
            <button key={x} onClick={() => insert(x)}>
              {x}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function forwardSelection(message: Msg, nearby: Msg[]) {
  // Feedback from the previous delivery would cover the new recipient on a short screen.
  c.tip = "";
  sheet(<ForwardSheet message={message} nearby={nearby} close={close}
    portrait={(room, uid) => <Avatar room={room} uid={uid} size={38} />} />);
}

function MessageMenu({
  m,
  nearby,
  reply,
  edit,
  quote,
  openThread,
  readOnly,
}: {
  nearby: Msg[];
  quote?: () => void;
  openThread?: () => void;
  readOnly: boolean;
  m: Msg;
  reply: () => void;
  edit: () => void;
}) {
  const [expanded, expand] = state(false),
    [remove, askRemove] = state(false);
  const chat = c.chat(m.room);
  const address = addressFor(m);
  const act = (op: string, x = {}) => {
    c.action(op, { room: m.room, seq: m.seq, ...x });
    close();
  };
  if (remove)
    return (
      <div className="removeConfirm">
        <strong>Удалить сообщение{m.room === c.me ? "" : " у всех"}?</strong>
        <p>{preview(m).slice(0, 90)}</p>
        <div className="voteActions">
          <button className="danger" onClick={() => act("delete")}>
            Удалить
          </button>
          <button onClick={close}>Отмена</button>
        </div>
      </div>
    );
  return (
    <>
      {!readOnly && <div className={"quickReactions" + (expanded ? " expanded" : "")}>
        {(expanded
          ? [...quickReactions, ...otherReactions]
          : quickReactions
        ).map((emoji) => (
          <button
            key={emoji}
            aria-pressed={m.reactions?.[c.me] === emoji}
            title={
              m.reactions?.[c.me] === emoji
                ? "Убрать реакцию"
                : "Реакция " + emoji
            }
            onClick={() => act("react", { emoji })}
          >
            {emoji}
          </button>
        ))}
        {!expanded && (
          <button onClick={() => expand(true)} aria-label="Другие реакции">
            <CirclePlus size={19} />
          </button>
        )}
      </div>}
      {!readOnly && <RowBtn
        icon={Reply}
        on={() => {
          reply();
          close();
        }}
      >
        Ответить
      </RowBtn>}
      {!readOnly && quote && <RowBtn icon={Quote} on={quote}>Цитировать</RowBtn>}
      {openThread && <RowBtn icon={MessagesSquare} on={openThread}>Открыть ветку</RowBtn>}
      {c.forwardAPI > 0 && (
        <RowBtn icon={Forward} on={() => forwardSelection(m, nearby)}>Переслать</RowBtn>
      )}
      <RowBtn
        icon={Copy}
        on={() => {
          copy(preview(m));
          close();
        }}
      >
        Копировать
      </RowBtn>
      {address && <RowBtn icon={Link2} on={()=>{
        copy(address,"Ссылка скопирована · Только для участников чата");
        close();
      }}>Скопировать ссылку</RowBtn>}
      {m.file && (
        <a className="row" download href={fileURL(m.file)}>
          <Download />
          Скачать оригинал
        </a>
      )}
      {!!c.laterAPI && chat && m.room !== c.me && !m.deleted && m.seq > 0 && (
        <RowBtn icon={chat.later?.seq === m.seq ? FlagOff : Flag} on={() => {
          close();
          void changeLater(chat, chat.later?.seq === m.seq ? 0 : m.seq);
        }}>
          {laterTitle(chat,m.seq)}
        </RowBtn>
      )}
      {m.room !== c.me ? (
        <RowBtn
          icon={BookmarkPlus}
          on={() => {
            act("save", { cid: uuid(), room: c.me });
          }}
        >
          В избранное
        </RowBtn>
      ) : (
        <RowBtn
          icon={Layers}
          on={() =>
            sheet(
              <>
                <h2>В подборку</h2>
                {["", ...(c.settings.collections || [])].map((x) => (
                  <RowBtn
                    key={x}
                    icon={Bookmark}
                    on={() => act("collection", { collection: x, version: chat?.collectionVersion, previous: m.collection || "" })}
                  >
                    {x || "Без подборки"}
                  </RowBtn>
                ))}
                {chat?.collectionVersion != null && (
                  <RowBtn icon={Plus} cls="green" on={() => sheet(<CollectionEditor item={m} close={close} />)}>
                    Новая подборка
                  </RowBtn>
                )}
              </>,
            )
          }
        >
          В подборку
        </RowBtn>
      )}
      {(!readOnly || m.pin) && (!m.thread || !!c.messagePinAPI) && chat &&
        (chat.kind !== "group" || chat.role === "admin") && (
        <RowBtn icon={m.pin ? PinOff : Pin} on={() => act("pin", {value: !m.pin})}>
          {m.pin ? "Открепить" : "Закрепить"}
        </RowBtn>
      )}
      {!readOnly && m.uid === c.me && (
        <>
          {editable(m) && (
            <RowBtn
              icon={Pencil}
              on={() => {
                edit();
                close();
              }}
            >
              {m.file ? (m.text ? "Изменить подпись" : "Добавить подпись") : "Изменить"}
            </RowBtn>
          )}
          <RowBtn
            cls="danger"
            icon={Trash2}
            on={() => {
              askRemove(true);
            }}
          >
            Удалить
          </RowBtn>
        </>
      )}
    </>
  );
}

const rainEnabled = () => c.settings.chatStyle?.rainEffect === true;
function RainText({ text }: { text: string }) {
  const canvas = ref<HTMLCanvasElement>(null);
  effect(() => {
    const el = canvas.current!,
      ctx = el.getContext("2d");
    if (!ctx) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const drops = Array.from({ length: 90 }, () => ({
      x: Math.random(),
      y: Math.random(),
      size: 0.6 + Math.random() * 1.9,
      speed: 0.02 + Math.random() * 0.19,
    }));
    let frame = 0,
      prev = 0,
      visible = true;
    const draw = (now: number) => {
      const dt = Math.min((now - prev) / 1000, 0.045);
      prev = now;
      const w = el.clientWidth,
        h = el.clientHeight,
        dpr = Math.min(devicePixelRatio || 1, 2);
      if (
        el.width !== Math.round(w * dpr) ||
        el.height !== Math.round(h * dpr)
      ) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      ctx.clearRect(0, 0, w, h);
      const animate =
        visible &&
        !document.hidden &&
        !reduce.matches &&
        c.settings.motion !== false;
      for (const d of drops) {
        if (animate) d.y = (d.y + dt * d.speed) % 1;
        const x = d.x * w,
          y = d.y * (h + 28) - 8,
          r = d.size;
        ctx.beginPath();
        ctx.moveTo(x, y - r * 5);
        ctx.quadraticCurveTo(x - 2 * r, y + r, x, y + r);
        ctx.quadraticCurveTo(x + 2 * r, y + r, x, y - r * 5);
        ctx.fillStyle = "rgba(180,225,255,.16)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, r * 0.64, 0.2, 2.6);
        ctx.strokeStyle = "rgba(225,247,255,.55)";
        ctx.stroke();
      }
      if (animate) frame = requestAnimationFrame(draw);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      draw(performance.now());
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      restart();
    });
    const resize = new ResizeObserver(restart);
    resize.observe(el);
    observer.observe(el);
    document.addEventListener("visibilitychange", restart);
    reduce.addEventListener("change", restart);
    restart();
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", restart);
      reduce.removeEventListener("change", restart);
    };
  }, []);
  return (
    <div className="rainGlass">
      <canvas ref={canvas} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}
function RainEditor({
  initial,
  send,
}: {
  initial: string;
  send: (data: Row) => void;
}) {
  const [text, T] = state(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && text.length <= 500)
          send({ text: text.trim(), rain: true });
      }}
    >
      <h2>Текст с дождём</h2>
      <textarea
        aria-label="Текст с дождём"
        rows={3}
        autoFocus
        placeholder="Напишите короткое сообщение"
        value={text}
        maxLength={500}
        onChange={(e) => T(e.target.value)}
      />
      <small>{text.length} / 500</small>
      <p>Получатели с выключенным эффектом увидят обычный текст.</p>
      <button
        className="primary"
        type="submit"
        disabled={!text.trim() || text.length > 500}
      >
        Отправить с дождём
      </button>
    </form>
  );
}
function Together() {
  let [points, P] = state([0.26, 0.74]),
    last = ref(0);
  effect(() => {
    c.wave = (x) => P(([a]) => [a, x]);
    return () => {
      c.wave = undefined;
    };
  }, []);
  function move(e: React.PointerEvent) {
    let r = e.currentTarget.getBoundingClientRect(),
      x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    P(([, b]) => [x, b]);
    if (performance.now() - last.current > 55) {
      c.emit("wave", x);
      last.current = performance.now();
    }
  }
  return (
    <div
      aria-label="Вместе"
      className={
        "waves " + (Math.abs(points[0] - points[1]) < 0.07 ? "met" : "")
      }
      onPointerMove={move}
      onPointerDown={move}
    >
      {points.map((x, i) => (
        <i key={i} style={{ left: x * 100 + "%" }} />
      ))}
    </div>
  );
}
function showMention(uid: string) {
  const u = c.user(uid);
  if (uid === c.me) return tab(3, "0");
  if (!u.id) return say("Профиль недоступен");
  sheet(<MentionProfile uid={uid} />);
}
function MentionProfile({ uid }: { uid: string }) {
  useSyncExternalStore(subscribe, snapshot);
  const u = c.user(uid);
  return (
    <div className="mentionProfile">
      <Avatar uid={uid} size={74} />
      <h2>{u.name}</h2>
      <p>@{u.nick} · {c.presence(u)}</p>
      <button className="primary" onClick={() => openChat([uid])}>
        <MessageCircle size={18} /> Написать
      </button>
      <button className="link" onClick={() => copy("@" + u.nick)}>
        <Copy size={16} /> Скопировать ник
      </button>
    </div>
  );
}
function fitComposer(el: HTMLTextAreaElement, messages: HTMLElement | null, changed = false) {
  if (!el.clientWidth) return;
  const previousTop = el.scrollTop;
  const followEnd = document.activeElement === el && el.selectionStart === el.value.length &&
    (changed || el.scrollHeight - previousTop - el.clientHeight <= 2);
  // Measure the space left by the header, thread, reply, and transfer bar at
  // one line. The usable height shrinks independently of innerHeight on iOS.
  el.style.height = "auto";
  const style = getComputedStyle(el);
  const line = parseFloat(style.lineHeight);
  const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  const available = (messages?.clientHeight ?? 300) + el.clientHeight - padding - 78;
  const rows = Math.max(1, Math.min(4, Math.floor(available / line)));
  el.style.height = Math.min(el.scrollHeight, Math.ceil(line * rows + padding)) + "px";
  // Mobile WebKit keeps the old pixel offset when the keyboard removes
  // two lines. Follow a trailing caret, but preserve a manual scroll up.
  if (followEnd) el.scrollTop = el.scrollHeight;
  else if (!changed) el.scrollTop = previousTop;
}
function Dialog({
  covered,
  followLink,
  thread,
  openThread,
  arrival,
  initialSearch,
  returnSearch,
  restoreAt,
  r,
  collection,
  selectCollection,
  back,
}: {
  thread: number;
  covered: boolean;
  followLink:(url:string)=>void;
  openThread: (root: number, scrollTop?: number, target?: JumpTarget) => void;
  arrival?: JumpTarget;
  initialSearch?: SearchBookmark;
  returnSearch: (bookmark: SearchBookmark) => void;
  restoreAt?: number;
  r: Room;
  collection: string;
  selectCollection: (s: string) => void;
  back: () => void;
}) {
  const saved = r.kind === "saved",
    id = r.id,
    draftKey = thread ? id + ":thread:" + thread : id,
    design = designOf(stylePrefs(id));
  const discussion = useDiscussion(id, thread);
  const photo = useRoomWall(saved ? "" : id);
  const [reading, showReading] = state<ReadingSource>();
  const readWhole = (item: Msg, query = "") => showReading({ item, query });
  const dismiss = () => showReading(undefined);
  const viewed = reading &&
    (c.messages.find((m) => m.seq === reading.item.seq) ?? reading.item);
  effect(() => {
    if (viewed?.deleted || (viewed && !viewed.text)) dismiss();
  }, [viewed]);
  const root = discussion.root;
  const readOnly = !!thread && (!root || !!root.deleted);
  const storedDraft = c.drafts[draftKey] || "";
  const previousDraft = ref(storedDraft);
  const [normalDraft, D] = state(storedDraft),
    [reply, R] = state<Msg>(),
    [filter, F] = state(0),
    [finishedAt, finishHistory] = state(-1),
    [loadingEarlier, loadEarlier] = state(false),
    [down, B] = state(false);
  const jump = useMessageJump(id,thread,arrival,
    (branch,target)=>enterThread(branch,target),()=>tab(1),returnSearch,back);
  const find = useConversationSearch(r, thread, collection, filter,jump.active,initialSearch);
  const calendar = (initial = 0) => {
    if (!find.dated) return;
    sheet(<DaySearch scope={find.dateScope} initial={initial} active={find.day} close={close}
      pick={(day, seq) => {
        close();
        if (c.room !== id || !c.chat(id)) return;
        if (jump.active) jump.clear();
        find.onDay(day);
        if (seq) jump.show({seq, via:"search", phrase:find.term, ...(!thread && {
          bookmark: {...find.bookmark(seq), day, trail:undefined, selection:{key:"",seq:0}}
        })});
      }} />);
  };
  const finding = find.active || jump.active;
  const search = find.opened && !jump.active;
  const readThrough = readPosition(r, thread);
  useReadTarget(id,
    !covered && jump.first?.via === "pending" && jump.first.seq === jump.target &&
    jump.items.some(m => m.seq === jump.target) ? jump.target : 0, readThrough);
  const selection = jump.active ? jump.target : find.selected;
  const resultsVisible = find.active && !jump.active;
  const newest = () => {
    if (!thread && jump.first?.via === "pending") void readTimeline(r, say);
    atEnd.current = true;
    jump.clear();
    find.close();
    if (saved) { F(0); selectCollection(""); }
  };
  const transfer = c.uploads.get(draftKey);
  const voice = useRecording(!readOnly);
  const upload = !!transfer, recording = voice.busy;
  useMediaExitWarning(voice.hasAudio);
  layout(() => {
    c.recording = recording;
    return () => { c.recording = false; };
  }, [recording]);
  const input = ref<HTMLTextAreaElement>(null),
    box = ref<HTMLDivElement>(null),
    file = ref<HTMLInputElement>(null),
    last = ref(0),
    atEnd = ref(true),
    geometry = ref({ width: 0, height: 0, content: 0 }),
    offset = ref(0),
    marker = ref(r.unread ? readThrough : -1),
    scrollIntent = ref(0);
  const normalScroll = ref(0), wasFinding = ref(false);
  const finishSearch = () => {
    find.close();
    input.current?.focus({preventScroll:true});
  };
  const editor = useMessageEdit(draftKey, input);
  const draft = editor.text ?? normalDraft;
  const fittedDraft = ref(draft);
  const edit = editor.message;
  const body = React.useMemo(() => messageBody(draft), [draft]);
  const length = React.useMemo(() => symbolCount(body), [body]);
  const limit = edit?.tasks ? 120 : textLimit;
  const overLimit = length > limit;
  const removeCaption = !!edit?.file && !!edit.text && !body;
  const editTitle = edit?.file
    ? removeCaption ? "Убрать подпись" : edit.text ? "Изменить подпись" : "Добавить подпись"
    : edit?.tasks ? "Изменить название списка" : "Изменить";
  const conflict = editor.conflict !== undefined;
  const reviewEdit = () => {
    if (editor.conflict === undefined) return;
    const current = editor.conflict;
    sheet(
      <EditComparison
        current={current}
        mine={draft}
        caption={!!edit?.file}
        saveMine={() => {
          close();
          void editor.save(draft, current);
        }}
        keepCurrent={() => {
          close();
          editor.end();
          input.current?.focus();
        }}
      />,
    );
  };
  // Refresh an idle composer after another tab edits the same chat. Never
  // replace a local selection, reply, recording or edit in progress.
  effect(() => {
    const previous = previousDraft.current;
    previousDraft.current = storedDraft;
    if (previous === storedDraft || reply || recording || upload) return;
    if (edit) return D(storedDraft);
    if (document.hasFocus() && document.activeElement === input.current) return;
    D((visible) => visible === previous ? storedDraft : visible);
  }, [storedDraft]);
  const other = r.people.find((x) => x.uid !== c.me)?.uid;
  const historyItems = c.messages.filter(m => m.room === id);
  const all = thread ? discussion.items : historyItems.filter(m => !m.thread && (!m.deleted || m.comments > 0));
  const mainInbox = !!(!saved && !thread && !finding && !search && r.firstUnread && r.lastUnread);
  const present = mainInbox && all.some(m => m.seq === r.firstUnread);
  useReadTarget(id, present && !covered ? r.firstUnread! : 0, readThrough, all.at(-1)?.seq || 0);
  const collectionKey = saved && collection && r.collectionKeys && Object.hasOwn(r.collectionKeys, collection)
    ? r.collectionKeys[collection] : undefined;
  const queued = c.queue.filter((x) =>
    x.room === id && (x.thread || 0) === thread &&
    (!saved || !collection || (x.collectionKey ? x.collectionKey === collectionKey : x.collection === collection))
  );
  const showPendingNotes = saved && !jump.active && !find.day && !find.term && !find.author && !filter;
  const outbox = queued.map((item) => (
    <PendingMessage key={item.cid} item={item} open={() => sheet(
      <PendingDetails
        cid={item.cid}
        close={close}
        copy={copy}
        allowDraft={!readOnly && !draft && !reply && !edit && !upload && !recording}
        onDraft={(text) => {
          D(text);
          requestAnimationFrame(() => input.current?.focus());
        }}
      />,
    )} />
  ));
  const newComments = unreadRoots(r, historyItems);
  let latest = all.at(-1),

    shown = jump.active ? (saved ? jump.items.slice().reverse() : jump.items)
      : finding && find.supported
      ? (saved ? find.matched : find.matched.slice().reverse())
      : (finding ? find.matched.slice().reverse() : all).filter(
      (m) =>
        (!m.deleted || (!thread && m.comments > 0)) &&
        (!thread || m.thread === thread) &&
        (!saved ||
          ((!collection || collection === m.collection) &&
            (!filter ||
              (filter === 1
                ? /^(image|video|audio)/.test(m.mime)
                : filter === 2
                  ? m.file && !/^(image|video|audio)/.test(m.mime)
                  : /https?:\/\//.test(m.text))))),
    );
  if (saved && !finding)
    shown = shown
      .slice()
      .sort((a, b) => Number(!!b.pin) - Number(!!a.pin) || b.seq - a.seq);
  const pinned = !thread && !c.messagePinAPI && all.findLast((m) => m.pin);
  const openLinked = (url:string) => {
    if (upload || recording) return say("Сначала завершите запись или загрузку");
    dismiss();
    followLink(url);
  };
  const enterThread = (seq: number, target?: JumpTarget) => {
    if (upload || recording) return say("Сначала завершите запись или загрузку");
    close();
    openThread(seq, !atEnd.current ? normalScroll.current : undefined, target);
  };
  const followReply = (m: Msg) => {
    if (thread && m.reply === thread && root) {
      if (root.deleted) return say("Исходное сообщение удалено");
      if (root.text) return readWhole(root,m.quote);
      return say(root.filename || "Исходное сообщение в начале ветки");
    }
    jump.show({seq:m.reply,via:"quote",phrase:m.quote});
  };
  const openSavedSource = (m: Msg) => {
    if (!c.chat(m.source)) return say("Эта беседа больше недоступна");
    go(m.source,{seq:m.original,via:"saved"});
  };
  const read = useTailReceipt(
    id, thread, !covered && !saved && !finding && !search && latest && readThrough < latest.seq ? latest.seq : 0,
    atEnd,
  );
  const bottom = () => {
    let el = box.current;
    if (!el) return;
    el.scrollTop = saved ? 0 : el.scrollHeight;
    geometry.current = { width: el.clientWidth, height: el.clientHeight, content: el.scrollHeight };
    atEnd.current = true;
    B(false);
    read();
  };
  layout(() => {
    if (wasFinding.current && !finding && !atEnd.current && box.current) {
      box.current.scrollTop = normalScroll.current;
    }
    wasFinding.current = finding;
  }, [finding]);
  layout(() => {
    if (!thread && restoreAt != null && box.current) {
      atEnd.current = false;
      scrollIntent.current = Date.now();
      normalScroll.current = restoreAt;
      if (!finding) box.current.scrollTop = restoreAt;
      B(true);
    }
  }, []);
  layout(() => {
    let el = box.current;
    if (!el) return;
    if (finding) return;
    if (offset.current) {
      el.scrollTop = el.scrollHeight - offset.current;
      offset.current = 0;
    } else if (atEnd.current && !finding) bottom();
  }, [latest?.seq, all[0]?.seq, historyItems.find(m => !m.contextOnly)?.seq, readThrough, finding, filter, collection]);
  layout(() => {
    const el = input.current;
    if (!el) return;
    fitComposer(el, box.current, fittedDraft.current !== draft);
    fittedDraft.current = draft;
    if (atEnd.current && !finding) bottom();
  }, [draft, readOnly, c.settings.size, !!reply, !!edit, recording, upload, search, conflict]);
  layout(() => {
    const el = input.current, dialog = el?.closest(".dialog");
    if (!el || !dialog) return;
    let width = dialog.clientWidth, height = dialog.clientHeight;
    const resize = new ResizeObserver(() => {
      if (width === dialog.clientWidth && height === dialog.clientHeight) return;
      width = dialog.clientWidth;
      height = dialog.clientHeight;
      fitComposer(el, box.current);
    });
    resize.observe(dialog);
    return () => resize.disconnect();
  }, [readOnly, recording]);
  effect(() => {
    const resize = () => {
      if (atEnd.current && !finding) bottom();
    };
    let observer = new ResizeObserver(resize);
    observer.observe(box.current!);
    // Reactions and poll controls can change the last message's height
    // without changing the sequence number or the scroll viewport.
    const tail = box.current!.querySelector(
      saved ? "article:first-of-type" : "article:last-of-type",
    );
    if (tail) observer.observe(tail);
    return () => {
      observer.disconnect();
    };
  }, [latest?.seq, readThrough, finding]);
  const change = (v: string) => {
    if (edit) editor.change(v);
    else {
      D(v);
      c.setDraft(draftKey, v);
    }
    if (v && c.settings.typing !== false && Date.now() - last.current > 1000) {
      c.emit("typing");
      last.current = Date.now();
    }
  };
  const mentions = useMentionCompletion(r, draft, input, change, (uid) => (
    <Avatar uid={uid} size={34} />
  ));
  const paste = useLargePaste(input, draftKey + ":" + (edit?.seq || 0), draft, change, mentions.refresh);
  const outgoing = (text: string) => ({
    room: id,
    text,
    reply: reply?.seq,
    ...(reply?.selectedText ? { quoteText: reply.selectedText } : {}),
    ...(thread ? { thread } : {}),
    ...(saved && collection ? { collection, collectionKey } : {}),
  });
  const send = (extra: Row = {}) => {
    if (readOnly) return;
    if (edit) {
      if (conflict) reviewEdit();
      else if (!overLimit) void editor.save(draft);
      return;
    } else {
      if (!extra.file && !extra.text && (!body || overLimit)) return;
      const keepDraft = extra.sticker || extra.tasks || (length > 500 && (extra.options || extra.rain));
      c.enqueue({
        ...outgoing(body),
        ...extra,
      }, keepDraft ? undefined : {key:draftKey,text:draft});
      if (!keepDraft) D("");
      R(undefined);
    }
    close();
    jump.clear();
    find.close();
    atEnd.current = true;
    input.current?.focus();
    requestAnimationFrame(bottom);
  };
  const canSchedule = c.scheduleAPI >= 1 && !saved && !edit && !readOnly && !upload && !recording;
  const schedule = (list = false) => {
    if (!canSchedule || (!list && overLimit)) return;
    const active = c.snapshotDraft(draftKey, draft);
    c.tip = "";
    sheet(<Scheduled room={id} initial={list ? undefined : outgoing(body)}
      quote={reply?.selectedText || reply?.text} close={close}
      confirmed={() => {
        c.clearSentDraft(active);
        D((current) => current === draft ? (c.drafts[draftKey] || "") : current);
        R((current) => current?.seq === reply?.seq && current?.selectedText === reply?.selectedText ? undefined : current);
      }}/>);
  };
  const openPoll = () => sheet(<PollEditor initial={length > 500 ? "" : draft} send={send} />);
  const setEdit = (m: Msg) => {
    if (upload || recording) return;
    editor.begin(m);
    R(undefined);
    input.current?.focus();
  };
  const setReply = (m: Msg, selectedText?: string) => {
    editor.end();
    R(selectedText ? {...m, selectedText} : m);
    input.current?.focus();
  };
  const chooseQuote = (m: Msg, text: string) => {
    if (readOnly || !text.trim() || !m.text?.includes(text)) return;
    window.getSelection()?.removeAllRanges();
    close();
    setReply(m, text);
  };
  const quotePicker = (m: Msg, text?: string) => {
    if (text) chooseQuote(m, text);
    else sheet(<QuotePicker message={m} onChoose={chooseQuote} />);
  };
  const cancelEdit = () => {
    if (editor.saving) return;
    R(undefined);
    editor.end();
  };
  effect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector(".overlay")
      )
        return;
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && e.altKey && !e.shiftKey && e.key === "Enter" && canSchedule && !overLimit && !viewerVisible()) {
        e.preventDefault();
        schedule();
        return;
      }
      if (cmd && e.shiftKey && e.code === "KeyF" && c.forwardAPI && !viewerVisible() && !recording) {
        const active = document.activeElement?.closest("article[id]") ||
          document.querySelector("article[id]:hover");
        const item = active
          ? shown.find((m) => "m" + m.seq === active.id && !m.deleted)
          : saved ? shown.find((m) => !m.deleted) : shown.findLast((m) => !m.deleted);
        if (item) {
          e.preventDefault();
          forwardSelection(item, shown);
        }
        return;
      }
      if (cmd && e.code === "KeyF") {
        e.preventDefault();
        jump.clear();
        find.open();
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>(".dialog .search input")
            ?.select(),
        );
      } else if (cmd && e.code === "KeyG" && resultsVisible && !viewerVisible()) {
        e.preventDefault();
        if (!find.loading) find.step(e.shiftKey ? -1 : 1);
      } else if (
        cmd &&
        e.altKey &&
        e.code === "KeyP" &&
        !readOnly && !edit &&
        !upload &&
        !recording
      ) {
        e.preventDefault();
        openPoll();
      } else if (!readOnly && cmd && e.code === "ArrowUp" && latest && !latest.deleted && !e.shiftKey) {
        e.preventDefault();
        setReply(latest);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (jump.active) jump.dismiss();
        else if (search) finishSearch();
        else if (edit || reply) cancelEdit();
        else back();
      }
    }
    addEventListener("keydown", shortcut);
    return () => removeEventListener("keydown", shortcut);
  });
  layout(() => c.uploads.subscribe(draftKey, ({data, draft: source}, cleared) => {
    if (cleared) D((current) => current === source?.text ? "" : current);
    R((current) => current?.seq === data.reply && current?.selectedText === data.quoteText
      ? undefined : current);
    if (atEnd.current && !finding) requestAnimationFrame(bottom);
  }));
  const sendTextDocument = () => {
    if (readOnly || edit || !overLimit || upload || recording) return;
    c.uploads.begin(draftKey, { ...outgoing(""), localText: draft }, textDocument(draft));
  };
  const attach = (f: File | Promise<File>, voiceMessage = false) => {
    if (readOnly || !f || upload || recording || edit) return;
    if (overLimit && !voiceMessage)
      return say("Сократите подпись или отправьте длинный текст файлом");
    c.uploads.begin(draftKey, outgoing(voiceMessage ? "" : draft), f);
  };
  const attachFiles = (selected: FileList) => {
    if (!selected.length || readOnly || edit || recording || upload) return;
    if (selected.length === 1) return attach(selected[0]);
    if (selected.length > 100) return say("Выберите до 10 файлов за один раз.");
    const title = c.title(r) + (thread ? " · Ветка" : saved && collection ? " · " + collection : "");
    sheet(<AttachmentReview files={Array.from(selected)} title={title} draft={draft}
      replying={!!reply} commit={c.uploads.review(draftKey, outgoing(draft))} close={close}/>);
  };
  const choose = (accept: string) => {
    close();
    let f = file.current!;
    f.accept = accept;
    f.click();
  };
  const mic = () => voice.begin((file) => attach(file, true), () => choose("audio/*"));
  const older = async () => {
    if (thread) return discussion.older(() => {
      const el = box.current;
      if (el) offset.current = el.scrollHeight - el.scrollTop;
    });
    const oldest = historyItems.find((m) => !m.contextOnly);
    if (!oldest || loadingEarlier) return;
    const generation = c.historyGeneration, start = c.cursor;
    loadEarlier(true);
    try {
      const d = await c.action("history", { room: id, before: oldest.seq });
      const el = box.current;
      if (!d || !el || generation !== c.historyGeneration || !c.chat(id)) return;
      const pageSize = d.messages.filter((m: Msg) => !m.contextOnly).length;
      if (pageSize && !saved && !wasFinding.current) offset.current = el.scrollHeight - el.scrollTop;
      finishHistory(pageSize === 60 ? -1 : generation);
      c.mergeMessages(c.historyRows(id, d.messages, d.cursor ?? start));
    } finally {
      loadEarlier(false);
    }
  };
  const moreButton = (thread ? discussion.hasOlder : finishedAt !== c.historyGeneration &&
    historyItems.filter(m => !m.contextOnly).length >= 60) &&
    !finding && (
      <button className="more" onClick={older} disabled={discussion.loadingOlder || loadingEarlier}>
        {thread ? "Предыдущие комментарии" : "Загрузить ещё"}
      </button>
    );
  return (
    <section
      className={"dialog " + (saved ? "saved" : thread ? "threadView" : "")}
      {...designProps(design)}
      {...wallProps(photo)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        attachFiles(e.dataTransfer.files);
      }}
    >
      {reading && viewed && !viewed.deleted && viewed.text && (
        <MessageReader
          original={reading}
          follow={openLinked}
          item={viewed}
          close={dismiss}
          reply={readOnly || recording || !!edit ? undefined : (selected) => {
            dismiss();
            window.getSelection()?.removeAllRanges();
            setReply(viewed, selected);
            requestAnimationFrame(() => input.current?.focus());
          }}
          pick={readOnly || recording || !!edit ? undefined : () => {
            dismiss();
            quotePicker(viewed);
          }}
          mention={(uid) => {
            dismiss();
            showMention(uid);
          }}
        />
      )}
      <WallPicture photo={photo} />
      {!saved && <Texture kind={design.pattern} strength={design.intensity} />}
      {!saved && <LiveWallpaper fx={design.motionFX} paused={covered} />}
      <header>
        <Btn icon={ChevronLeft} label={thread ? "Назад к чату" : "Назад"} cls={thread ? "" : "mobile"} on={back} />
        {thread ? (
          <div className="pair threadHeading">
            <strong>Ветка</strong>
            <small>{c.title(r)} · {root ? commentCount(root.comments || 0) : "Загрузка…"}</small>
          </div>
        ) : saved ? (
          <>
            <Bookmark />
            <h2 className="savedTitle">Избранное
              {collection && <small title={collection}>{collection}</small>}
            </h2>
            <Btn
              icon={Layers}
              label="Подборки"
              on={() =>
                sheet(
                  <Collections value={collection} select={selectCollection} />,
                )
              }
            />
          </>
        ) : (
          <>
            <button
              className="identity"
              onClick={() => sheet(<InfoView id={id} />)}
            >
              <Avatar room={r} size={43} />
              <span className="pair">
                <strong>{c.title(r)}</strong>
                <small>
                  {c.typing ||
                    (r.kind === "direct"
                      ? c.presence(c.user(other))
                      : countPeople(r.people.length))}
                </small>
              </span>
            </button>
            <Btn
              icon={Bookmark}
              label="Избранное"
              cls="wide"
              on={() => tab(1)}
            />
          </>
        )}
        <Btn
          icon={Search}
          label="Найти в переписке"
          on={() => {
            if (search) finishSearch();
            else {jump.clear();find.open()}
          }}
        />
        {!saved && !thread && (
          <Btn
            icon={Ellipsis}
            cls="green"
            label="О чате"
            on={() => sheet(<InfoView id={id} />)}
          />
        )}
      </header>
      {thread > 0 && root && (
        <ThreadRoot
          m={root}
          read={needsReading(root.text) ? () => readWhole(root) : undefined}
          quote={() => quotePicker(root, selectedFor(root))}
          reply={() => setReply(root)}
        />
      )}
      {thread > 0 && discussion.error && (
        <button className="notice" onClick={discussion.retry}>{discussion.error} · Повторить</button>
      )}
      {!readOnly && !reading && <QuoteShortcut items={root ? [root, ...shown] : shown} onChoose={chooseQuote}/>}
      {jump.active && <JumpHeader jump={jump} latest={newest} />}
      {!saved && !thread && !finding && !search && r.later && (
        <LaterBar room={r} open={()=>{
          const mark=r.later;
          if (!mark) return;
          const target: JumpTarget = {seq:mark.seq,via:"later"};
          if (mark.thread) enterThread(mark.thread,target);
          else jump.show(target);
        }} />
      )}
      {mainInbox && <MainInbox room={r} report={say} open={seq=>jump.show({seq,via:"pending"})}/>}
      {!saved && !thread && !finding && !search && r.unread > 0 &&
        <ThreadInbox room={r} open={(root,seq) => enterThread(root,{seq,via:"pending"})}/>}
      {search && <SearchControls find={find} close={finishSearch} calendar={()=>calendar()} />}
      {saved && !jump.active && (
        <div className="chips savedFilters">
          {(r.messagePin || filter === 4) && (
            <button
              className={filter === 4 ? "chosen savedPin" : "savedPin"}
              aria-pressed={filter === 4}
              aria-label="Закреплённые записи"
              title="Закреплённые записи"
              onClick={() => F(filter === 4 ? 0 : 4)}
            >
              <Pin size={14} />
              {!collection && r.messagePin && <span>{r.messagePin.count}</span>}
            </button>
          )}
          {["Все", "Медиа", "Файлы", "Ссылки"].map((x, i) => (
            <button
              key={x}
              className={i === filter ? "chosen" : ""}
              aria-pressed={i === filter}
              onClick={() => F(i)}
            >
              {x}
            </button>
          ))}
        </div>
      )}
      {!saved && !thread && !finding && !search && r.messagePin && (
        <MessagePin
          mark={r.messagePin}
          open={() => {
            const mark = r.messagePin;
            if (!mark) return;
            const target: JumpTarget = {seq:mark.seq, via:"pin"};
            if (mark.thread) enterThread(mark.thread, target);
            else jump.show(target);
          }}
          list={() => { find.open(); find.category("pinned"); }}
        />
      )}
      {pinned && !saved && !finding && !search && (
        <button
          className="pin"
          onClick={() => {
            scrollIntent.current = Date.now();
            document
              .getElementById("m" + pinned.seq)
              ?.scrollIntoView({ block: "center" });
          }}
        >
          <Pin size={16} />
          {chatPreview(preview(pinned))}
        </button>
      )}
      <div
        ref={box}
        className="messages scroll"
        tabIndex={0}
        onTouchMove={() => {
          scrollIntent.current = Date.now();
        }}
        onWheel={() => {
          scrollIntent.current = Date.now();
        }}
        onPointerDown={() => {
          scrollIntent.current = Date.now();
        }}
        onKeyDown={() => {
          scrollIntent.current = Date.now();
        }}
        onLoadCapture={() => {
          if (atEnd.current && !finding) requestAnimationFrame(bottom);
        }}
        onScroll={(e) => {
          if (finding) return;
          let el = e.currentTarget;
          normalScroll.current = el.scrollTop;
          const prev = geometry.current;
          const now = { width: el.clientWidth, height: el.clientHeight, content: el.scrollHeight };
          geometry.current = now;
          // Only correct a layout change. Keyboard focus, assistive navigation
          // and the native scrollbar can move without a preceding touch/wheel.
          const changed = prev.width !== now.width ||
            prev.height !== now.height || prev.content !== now.content;
          if (
            atEnd.current &&
            changed &&
            Date.now() - scrollIntent.current > 900 &&
            !finding
          ) {
            if (!saved && el.scrollHeight - el.scrollTop - el.clientHeight > 2)
              requestAnimationFrame(() => { if (atEnd.current) bottom(); });
            return;
          }
          atEnd.current =
            (saved
              ? el.scrollTop
              : el.scrollHeight - el.clientHeight - el.scrollTop) < 48;
          B(!atEnd.current);
          read();
        }}
      >
        {!saved && moreButton}
        {showPendingNotes && outbox}
        {jump.active && <JumpEdge jump={jump} older={!saved} />}
        {jump.active && <JumpNotice jump={jump} />}
        {resultsVisible && <SearchPageButton find={find} older={!saved} />}
        {resultsVisible && !(showPendingNotes && queued.length && !find.error) && <SearchNotice find={find} />}
        {!finding && !shown.length && !queued.length && thread > 0 && (
          <div className="empty threadEmpty">
            <MessagesSquare size={30} />
            <h3>{discussion.error ? "Не удалось загрузить ветку" : !root ? "Загрузка…" : "Нет комментариев"}</h3>
            {!finding && !readOnly && "Напишите первый комментарий"}
          </div>
        )}
        {!finding && !shown.length && !queued.length && !thread && (
          <div className="empty">
            <MessageCircle size={34} />
            <h3>
              {filter
                ? "Ничего не найдено"
                : saved
                  ? "Сохраните что-нибудь"
                  : "Начните разговор"}
            </h3>
            {!finding &&
              !filter &&
              (saved ? (
                "Добавьте заметку или сохраните сообщение из чата."
              ) : (
                <button className="link" onClick={() => sheet(<Invite />)}>
                  Пригласить
                </button>
              ))}
          </div>
        )}
        {shown.map((m, i) => {
          let mine = m.uid === c.me && !saved,
            prev = shown[i - 1],
            instant = stamp(m.time),
            prior = stamp(prev?.time),
            first = !prev || instant.day !== prior.day,
            elapsed = instant.at - prior.at,
            group = !first && !saved && prev?.uid === m.uid && elapsed >= 0 && elapsed < 180000;
          if (m.deleted) return (
            <div key={m.seq} className="deletedThread">
              <span>{removedRoot}</span>
              <ThreadButton count={m.comments} unread={newComments.has(m.seq)} onOpen={() => enterThread(m.seq)} />
            </div>
          );
          const query = jump.active ? m.seq===jump.target ? jump.highlighted : "" : find.term;
          if (!thread && m.thread) return (
            <button className="threadSearchLink" key={m.seq} id={"m"+m.seq}
              aria-current={m.seq === selection || undefined}
              onClick={() => enterThread(m.thread, {seq:m.seq,via:"thread",phrase:find.term,bookmark:find.bookmark(m.seq)})}>
              <MessagesSquare size={17} /><span>Ветка · {c.user(m.uid).name}<strong>{preview(m)}</strong></span><ChevronRight size={17}/>
            </button>
          );
          const selected = () => selectedFor(m);
          const sticker = stickerIndex.get(m.sticker);
          const rain = m.rain && rainEnabled();
          const compactRain = rain && needsReading(m.text);
          const menu = () => {
            const text = selected();
            sheet(
              <MessageMenu
                m={m} nearby={shown}
                reply={() => setReply(m)}
                edit={() => setEdit(m)}
                readOnly={readOnly}
                quote={m.text && !m.sticker && !m.design ? () => quotePicker(m, text) : undefined}
                openThread={saved || thread ? undefined : () => enterThread(m.seq)}
              />,
              document.querySelector("#m" + m.seq + " .bubble"),
            );
          };
          let reactions = Object.values(m.reactions || {}) as string[],
            seen = readByOthers(r, m),
            delivered = r.people.some((p) => p.uid !== c.me && p.got >= m.seq),
            author = saved ? m.author || m.uid : m.uid;
          return (
            <React.Fragment key={m.seq}>
              {!saved && first && !(resultsVisible && find.day) && (find.dated && instant.day>0
                ? <button className="date" type="button" aria-label={"Перейти к дате · "+instant.label}
                    onClick={() => calendar(instant.day)}>{instant.label}</button>
                : <div className="date">{instant.label}</div>)}
              {!saved && !finding &&
                marker.current >= 0 &&
                m.seq > marker.current &&
                (!prev || prev.seq <= marker.current) &&
                !mine && <div className="unread">Непрочитанные</div>}
              <article
                id={"m" + m.seq}
                data-context-only={m.contextOnly || undefined}
                aria-current={m.seq === selection || undefined}
                className={
                  (mine ? "own " : "") +
                  (m.mentions?.includes(c.me) ? "mentioned " : "") +
                  (group ? "group " : "") +
                  (m.file ? "withFile" : "")
                }
                tabIndex={0}
                aria-keyshortcuts="Shift+F10"
                onKeyDown={(e) => {
                  if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                    e.preventDefault();
                    menu();
                  }
                }}
                {...hold(menu)}
              >
                {!mine &&
                  !group &&
                  (author !== c.me && c.user(author).id ? (
                    <button
                      className="senderAvatar"
                      aria-label={"Написать " + c.user(author).name}
                      onClick={() => openChat([author])}
                    >
                      <Avatar uid={author} size={saved ? 32 : 36} />
                    </button>
                  ) : (
                    <Avatar uid={author} size={saved ? 32 : 36} />
                  ))}
                <div className="content">
                  {saved ? (
                    <SavedHeading item={m} author={author} collection={collection} />
                  ) : !mine && !group ? (
                    <strong className="sender" style={{ color: color(author) }}>
                      {author === c.me ? "Вы" : c.user(author).name}
                    </strong>
                  ) : null}
                  <div
                    className={
                      "bubble" +
                      (m.design ? " withDesign" : m.options ? " withPoll" : m.tasks ? " withTasks" : sticker ? " withSticker" : "")
                    }
                    onClick={(e) => {
                      if (
                        !(e.target as HTMLElement).closest(
                          "button,a,video,audio,.poll,.taskCard",
                        ) &&
                        !getSelection()?.toString()
                      )
                        menu();
                    }}
                  >
                    {m.forwarded && <ForwardLabel message={m} />}
                    {m.quote && (
                      <blockquote>
                        {m.reply && c.aroundAPI ? (
                          <button className="quoteSource" title="Перейти к исходному сообщению"
                            onClick={()=>followReply(m)}>
                            <strong>{c.user(m.author).name}</strong> · {m.quote}
                          </button>
                        ) : <>{c.user(m.author).name} · {m.quote}</>}
                      </blockquote>
                    )}
                    {m.file && <Attachment m={m} />}
                    {m.design ? (
                      <DesignCard m={m} />
                    ) : sticker ? (
                      <img
                        className="chatSticker"
                        data-pack={sticker.pack}
                        src={"/" + sticker.id + ".png"}
                        alt={sticker.text}
                        title={sticker.text}
                        draggable={false}
                      />
                    ) : m.options ? (
                      <Poll m={readOnly ? {...m,closed:true} : m} show={sheet} />
                    ) : m.tasks ? (
                      <TaskCard m={m} readOnly={readOnly || saved} />
                    ) : rain ? (
                      <>
                        {compactRain && (
                          <MessageBody item={m} query={query} read={readWhole} follow={openLinked} mention={showMention} />
                        )}
                        <button
                          className="rainText"
                          onClick={() =>
                            sheet(
                              <>
                                <h2>Текст с дождём</h2>
                                <RainText text={m.text} />
                              </>,
                            )
                          }
                        >
                          <CloudRain size={18} />
                          {compactRain ? <span>Открыть с дождём</span> : <span className="body">{m.text}</span>}
                        </button>
                      </>
                    ) : (
                      <MessageBody item={m} query={query} read={readWhole} follow={openLinked} mention={showMention} />
                    )}
                    {!saved && <span
                      className="time"
                      title={
                        !mine ? instant.full : seen
                          ? "Прочитано"
                          : delivered
                            ? "Доставлено"
                            : "Отправлено"
                      }
                    >
                      {m.pin && <Pin size={13} />}
                      {m.edited ? "изм. " : ""}
                      <time dateTime={m.time} title={instant.full}>
                        {instant.time}
                      </time>
                      {mine &&
                        (delivered ? (
                          <CheckCheck
                            className={seen ? "green" : ""}
                            size={15}
                          />
                        ) : (
                          <Check size={14} />
                        ))}
                    </span>}
                  </div>
                  {reactions.length > 0 && (
                    <div className="react">
                      {[...new Set(reactions)].map((emoji) => (
                        <button
                          key={emoji}
                          disabled={readOnly}
                          aria-pressed={m.reactions[c.me] === emoji}
                          title={Object.keys(m.reactions)
                            .filter((uid) => m.reactions[uid] === emoji)
                            .map((uid) =>
                              uid === c.me ? "Вы" : c.user(uid).name,
                            )
                            .join(", ")}
                          onClick={() =>
                            c.action("react", { room: id, seq: m.seq, emoji })
                          }
                        >
                          {emoji} {reactions.filter((x) => x === emoji).length}
                        </button>
                      ))}
                    </div>
                  )}
                  {resultsVisible && c.aroundAPI>0 &&
                    <ContextLink go={()=>{find.select(m.seq);jump.show({seq:m.seq,via:"search",phrase:find.term})}}/>}
                  {saved && m.source && m.original && c.aroundAPI>0 &&
                    <ContextLink saved go={()=>openSavedSource(m)}/>}
                  {!saved && !thread && m.comments > 0 && (
                    <ThreadButton count={m.comments} unread={newComments.has(m.seq)} onOpen={() => enterThread(m.seq)}/>
                  )}
                </div>
                {!readOnly && (
                  <div className="msgmenu">
                    <Btn icon={SmilePlus} label="Реакции" on={menu} />
                  </div>
                )}
              </article>
            </React.Fragment>
          );
        })}
        {saved && moreButton}
        {jump.active && <JumpEdge jump={jump} older={saved} />}
        {resultsVisible && <SearchPageButton find={find} older={saved} />}
        {!saved && !finding && outbox}
      </div>
      {down && !finding && (
        <div className="jumpDock">
          <Btn
            icon={saved ? ArrowUp : ArrowDown}
            cls="down"
            label="К новым"
            on={bottom}
          />
        </div>
      )}
      {c.together && !saved && !thread && <Together />}
      {!readOnly && <>
      {(reply || edit) && (
        <div className={"bar replyPreview" + (conflict || editor.issue ? " withIssue" : "")}>
          {reply?.selectedText ? <Quote size={17}/> : edit ? <Pencil size={17}/> : <Reply size={17}/>}
          {conflict || editor.issue ? (
            <span className="editIssue" role="alert">
              <strong>{conflict ? "Две версии" : "Правка не сохранена"}</strong>
              {conflict ? "В чате уже другой текст" : editor.issue}
            </span>
          ) : (
            <span>
              <strong>{editor.saving ? "Сохраняем…" : edit ? editTitle : reply ? c.user(reply.uid).name : "Ответ"}</strong>
              {reply?.selectedText || preview(edit || reply)}
            </span>
          )}
          {conflict && <button className="compareEdit" onClick={reviewEdit}>Сравнить</button>}
          {!conflict && editor.issue && draft && (
            <Btn icon={Copy} label="Скопировать правку" on={() => copy(draft)} />
          )}
          <Btn icon={X} label="Отмена" disabled={editor.saving} on={cancelEdit} />
        </div>
      )}
      {!thread && !saved && <ThreadTransfer room={id} open={openThread}/>}
      {transfer && <TransferBar item={transfer}/>}
      {!recording && !transfer && (
        <MessageLength
          count={length}
          limit={limit}
          editing={!!edit}
          copy={() => copy(draft)}
          send={sendTextDocument}
          undo={paste.undo}
        />
      )}
      {voice.panel}
      <footer style={recording ? { display: "none" } : undefined}>
        <input
          type="file"
          multiple
          hidden
          ref={file}
          onChange={(e) => {
            if (e.target.files?.length) attachFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <Btn
          icon={Plus}
          cls="plus"
          disabled={!!edit || !!upload || recording}
          label="Добавить"
          onClick={(e) =>
            sheet(
              <>
                <RowBtn icon={Picture} on={() => choose("image/*,video/*")}>
                  Фото или видео
                </RowBtn>
                <RowBtn icon={Paperclip} on={() => choose("")}>
                  Файл
                </RowBtn>
                <RowBtn icon={ChartNoAxesColumn} on={openPoll}>
                  Опрос
                </RowBtn>
                {!saved && (
                  <RowBtn icon={ListChecks} on={() => sheet(<TaskEditor send={send} />)}>
                    Список дел
                  </RowBtn>
                )}
                {canSchedule && !overLimit && (
                  <RowBtn icon={CalendarClock} on={() => schedule()}>
                    Отправить позже
                  </RowBtn>
                )}
                {!saved && !thread && (
                  <RowBtn icon={Paintbrush} on={() => sheet(<RoomAppearance id={id} />)}>
                    Оформление чата
                  </RowBtn>
                )}
                {rainEnabled() && (
                  <RowBtn
                    icon={CloudRain}
                    on={() => sheet(<RainEditor initial={length > 500 ? "" : draft} send={send} />)}
                  >
                    Текст с дождём
                  </RowBtn>
                )}
              </>,
              e.currentTarget,
            )
          }
        />
        <div className="compose">
          {mentions.popup}
          <textarea
            ref={input}
            {...mentions.fieldProps}
            rows={1}
            value={draft}
            aria-invalid={overLimit}
            aria-describedby={overLimit && !recording && !transfer ? "composer-length" : undefined}
            placeholder={edit?.file ? "Подпись" : saved ? "Добавить заметку" : thread ? "Комментарий" : "Сообщение"}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                attachFiles(e.clipboardData.files);
              } else if (paste.insert(e.clipboardData.getData("text/plain"))) {
                e.preventDefault();
              }
            }}
            onChange={(e) => {
              change(e.target.value);
              mentions.refresh(e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                if (e.altKey) {
                  e.preventDefault();
                  if (!e.shiftKey && !viewerVisible()) schedule();
                  return;
                }
                if (e.shiftKey) {
                  e.preventDefault();
                  if (!edit && !recording && !upload && !readOnly && !viewerVisible()) send({silent:true});
                  return;
                }
              }
              if (paste.handleUndo(e) || mentions.handleKey(e)) return;
              if (
                e.key === "ArrowUp" &&
                !draft &&
                !edit &&
                !reply &&
                !e.altKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                const prev = all.findLast(editable);
                if (prev) {
                  e.preventDefault();
                  setEdit(prev);
                }
              }
              if (
                e.key === "Enter" &&
                !upload &&
                !recording &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                (!matchMedia("(pointer:coarse)").matches ||
                  e.metaKey ||
                  e.ctrlKey)
              ) {
                e.preventDefault();
                send();
              }
            }}
          />
          {canSchedule && !!r.scheduled?.count && (
            <Btn icon={CalendarClock} label="Запланированные" cls={"planClock" + (r.scheduled.paused ? " held" : "")}
              on={() => schedule(true)}><span aria-hidden /></Btn>
          )}
          <Btn
            icon={Smile}
            label="Эмодзи"
            onClick={(e) =>
              sheet(
                <EmojiPicker
                  insert={(x) => {
                    const el = input.current!,
                      start = el.selectionStart,
                      end = el.selectionEnd;
                    change(draft.slice(0, start) + x + draft.slice(end));
                    close();
                    requestAnimationFrame(() => {
                      el.focus();
                      el.setSelectionRange(start + x.length, start + x.length);
                    });
                  }}
                  sendSticker={
                    edit || recording || upload
                      ? undefined
                      : ({ id: sticker, text }) => send({ sticker, text })
                  }
                />,
                e.currentTarget,
              )
            }
          />
        </div>
        {edit ? (
          <Btn
            icon={conflict ? Columns2 : Check}
            cls="send"
            label={conflict ? "Сравнить версии" : removeCaption ? "Убрать подпись" : "Сохранить изменения"}
            disabled={!!editor.saving || (!conflict && (overLimit || (!body && !removeCaption)))}
            aria-busy={!!editor.saving}
            on={() => send()}
          />
        ) : body ? (
          <Btn
            icon={ArrowUp}
            cls="send"
            label="Отправить"
            disabled={!!upload || recording || overLimit}
            on={() => send()}
            {...hold((anchor) =>
              sheet(
                <>
                  {canSchedule && !overLimit && (
                    <RowBtn icon={CalendarClock} on={() => schedule()}>Отправить позже</RowBtn>
                  )}
                  <RowBtn icon={VolumeX} on={() => send({ silent: true })}>
                    Отправить без звука
                  </RowBtn>
                </>,
                anchor,
              ),
            )}
          />
        ) : (
          <Btn
            icon={Mic}
            label={voice.supported ? "Голосовое" : "Выбрать аудиофайл"}
            disabled={recording || !!upload || !!edit}
            on={mic}
          />
        )}
      </footer>
      </>}
    </section>
  );
}

function Colors({ value, set, neutral = false }: {
  value: string; set: (v: string) => void; neutral?: boolean;
}) {
  const choices = neutral ? [...palette, "#ababba"] : palette;
  return (
    <div className="colors">
      {choices.map((x, i) => (
        <button
          key={x}
          aria-label={accentNames[i] ?? "Серый"}
          title={accentNames[i] ?? "Серый"}
          aria-pressed={x === value}
          style={{ background: x }}
          onClick={() => set(x)}
        >
          {value === x && <Check />}
        </button>
      ))}
    </div>
  );
}
function Toggle({ label, value, set }: any) {
  return (
    <label className="row">
      <span>{label}</span>
      <input
        role="switch"
        type="checkbox"
        checked={!!value}
        onChange={(e) => set(e.target.checked)}
      />
    </label>
  );
}
function Collections({ value, select }: any) {
  useSyncExternalStore(subscribe, snapshot);
  const counts = c.chat(c.me)?.savedCounts;
  const count = (name: string) => {
    if (!counts) return undefined;
    if (!name) return counts.total;
    return typeof counts.byName[name] === "number" ? counts.byName[name] : 0;
  };
  return (
    <>
      <h2>Избранное</h2>
      {["", ...(c.settings.collections || [])].map((x) => (
        <div className="collectionLine" key={x}>
          <RowBtn
            cls={x === value ? "selected" : ""}
            pressed={x === value}
            icon={Layers}
            end={count(x)}
            on={() => {
              select(x);
              close();
            }}
          >
            {x || "Все записи"}
          </RowBtn>
          {x && c.chat(c.me)?.collectionVersion != null && (
            <button type="button" className="editCollection"
              title={"Изменить подборку «" + x + "»"}
              aria-label={"Изменить подборку «" + x + "»"}
              onClick={() => sheet(<CollectionEditor name={x} close={close} select={x === value ? select : undefined} />)}
            ><Pencil size={16} /></button>
          )}
        </div>
      ))}
      <RowBtn
        icon={Plus}
        cls="green"
        on={() => sheet(<CollectionEditor select={select} close={close} />)}
      >
        Новая подборка
      </RowBtn>
    </>
  );
}

const cmd = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
function Shortcuts() {
  const entries = [
    ["Поиск чатов, людей и сообщений", cmd + " K"],
    ["Новый чат", cmd + " J"],
    ["Новая группа", cmd + " Shift J"],
    ["Найти в переписке", cmd + " F"],
    ["Результат старше или новее", cmd + " G / " + cmd + " Shift G"],
    ["Предыдущий и следующий чат", "Alt ↑ / ↓"],
    ["Редактировать последнее сообщение", "↑"],
    ["Ответить на последнее сообщение", cmd + " ↑"],
    ...(c.forwardAPI ? [["Переслать сообщение", cmd + " Shift F"]] : []),
    ["Новый опрос", cmd + " Alt P"],
    ["Отправить", "Enter"],
    ...(c.scheduleAPI ? [["Отправить позже", cmd + " Alt Enter"]] : []),
    ["Отправить без звука", cmd + " Shift Enter"],
    ["Новая строка", "Shift Enter"],
    ["Отменить или вернуться", "Esc"],
    ["Настройки", cmd + " ,"],
    ["Сочетания клавиш", cmd + " /"],
  ];
  return (
    <div className="shortcuts">
      {entries.map(([title, chord]) => (
        <div key={title} className="row">
          <span>{title}</span>
          <kbd>{chord}</kbd>
        </div>
      ))}
      <p>
        Стрелка ↑ включает правку, когда поле сообщения пустое. В браузерах, где
        это доступно, для нового чата также работает {cmd} N.
      </p>
    </div>
  );
}
function ShareAppearance() {
  useSyncExternalStore(subscribe, snapshot);
  const [q, setQuery] = state("");
  const rooms = c.rooms.filter((r) => c.title(r).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <h2>Поделиться темой</h2>
      <p>Получатель сможет примерить тему в своём чате.</p>
      <SearchBox value={q} set={setQuery} hint="Кому отправить" autoFocus />
      {rooms.map((r) => (
        <button
          className="row person"
          key={r.id}
          onClick={() => {
            shareDesign(r.id, stylePrefs());
            close();
            if (r.kind === "saved") tab(1);
            else go(r.id);
          }}
        >
          <Avatar room={r} size={36} />
          <span>{r.kind === "saved" ? "Избранное" : c.title(r)}</span>
          <ArrowUp size={18} className="green" />
        </button>
      ))}
      {!rooms.length && <p>Чат не найден</p>}
    </>
  );
}
function RoomAppearance({ id }: { id: string }) {
  useSyncExternalStore(subscribe, snapshot);
  const room = c.chat(id);
  if (!room) return null;
  return (
    <div className="appearance roomAppearance">
      <h2>Оформление чата</h2>
      <p>Только для вас · {c.title(room)}</p>
      <Designer
        id={id}
        done={close}
        onShare={() => {
          shareDesign(id, stylePrefs(id));
          close();
        }}
      />
    </div>
  );
}
function ChatAppearance() {
  const set = (change: Row) => updateStyle("", change);
  return (
    <Designer onShare={() => sheet(<ShareAppearance />)}>
      <Toggle
        value={c.settings.compact}
        label="Компактный список чатов"
        set={(v: boolean) => c.pref("compact", v)}
      />
      <Toggle
        value={c.settings.motion !== false}
        label="Анимации"
        set={(v: boolean) => c.pref("motion", v)}
      />
      <Toggle
        label="Сообщения с дождём"
        value={rainEnabled()}
        set={(rainEffect: boolean) => set({ rainEffect })}
      />
      <p>
        В меню «+» появится «Текст с дождём». Нажмите на такое сообщение,
        чтобы увидеть капли на стекле.
      </p>
      <button
        className="inlineAction"
        onClick={() => {
          set({ ...baseStyle, rainEffect: false });
          c.pref("size", 15);
          c.pref("compact", false);
          c.pref("motion", true);
        }}
      >
        <RefreshCw size={16} />
        Сбросить параметры чата
      </button>
    </Designer>
  );
}
const prefs: [string, LucideIcon][] = [
  ["Мой профиль", User],
  ["Уведомления", Bell],
  ["Конфиденциальность", Shield],
  ["Оформление", Paintbrush],
  ["Папки чатов", FolderIcon],
  ["Устройства", Laptop],
  ["Данные и память", Database],
  ["Локальная сеть", Wifi],
  ["О приложении", Info],
  ["Сочетания клавиш", Keyboard],
];
function SettingsList({ page }: { page: string }) {
  return (
    <>
      <h2>Настройки</h2>
      <button className="row profile" onClick={() => tab(3, "0")}>
        <Avatar uid={c.me} size={58} />
        <span>
          {c.user(c.me).name}
          <small>@{c.user(c.me).nick}</small>
        </span>
        <ChevronRight />
      </button>
      {prefs.map(([x, I], i) => (
        <RowBtn
          icon={I}
          key={x}
          cls={page === String(i) ? "selected" : ""}
          on={() => (i === 4 ? tab(2) : tab(3, String(i)))}
        >
          {i===7&&c.hosted?"Приглашения и сеть":x}
        </RowBtn>
      ))}
    </>
  );
}
function SettingsPage({ page, back }: { page: string; back: () => void }) {
  let p = c.settings,
    [name, N] = state(c.user(c.me).name),
    [about, A] = state(false);
  let toggle = (label: string, k: string, def = false) => (
    <Toggle
      label={label}
      value={p[k] ?? def}
      set={(v: boolean) => c.pref(k, v)}
    />
  );
  const chooser = ref<HTMLInputElement>(null);
  const removePortrait = () => {
    const previous = c.user(c.me).avatarVersion || "";
    confirmAction(
      "Удалить фото профиля?",
      "Во всех чатах вместо фотографии появятся ваши инициалы.",
      "Удалить",
      () => { void c.setAvatar("", previous).catch(say); },
    );
  };
  return (
    <div className="detail scroll">
      <h2>
        <Btn icon={ChevronLeft} label="Назад" on={back} />
        {page==="7"&&c.hosted?"Приглашения и сеть":prefs[+page][0]}
      </h2>
      {page === "0" && (
        <>
          <div className="profilePortrait">
            {c.user(c.me).avatar ? (
              <button
                className="editPortrait"
                title="Изменить кадр"
                aria-label="Изменить кадр"
                onClick={() => sheet(<AvatarCrop file={c.user(c.me).avatar} close={close} />)}
              >
                <Avatar uid={c.me} size={80} />
                <Pencil size={29} />
              </button>
            ) : (
              <div className="editPortrait"><Avatar uid={c.me} size={80} /></div>
            )}
            <button className="choosePortrait" onClick={() => chooser.current?.click()}>
              Выбрать фото
            </button>
            {c.avatarAPI > 0 && c.user(c.me).avatar && (
              <button className="removePortrait" onClick={removePortrait}>
                <Trash2 size={16} /> Удалить фото
              </button>
            )}
            <input
              ref={chooser}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (file) sheet(<AvatarCrop file={file} close={close} />);
              }}
            />
          </div>
          <h3>Имя</h3>
          <input value={name} onChange={(e) => N(e.target.value)} />
          <p>@{c.user(c.me).nick}</p>
          <button
            className="primary"
            onClick={() =>
              c
                .action("profile", { name })
                .then((v) => v && say("Профиль обновлён"))
            }
          >
            Сохранить
          </button>
          <RowBtn
            icon={LogOut}
            cls="danger"
            on={() => {
              confirmAction(
                "Выйти из профиля?",
                c.hosted ? "Черновики и очередь на этом устройстве будут удалены. Для следующего входа сохраните ключ в разделе «Устройства» или оставьте открытым ещё один сеанс." : "Черновики и очередь на этом устройстве будут удалены. Незавершённые загрузки отменятся. Перед выходом с последнего устройства сохраните код в разделе «Устройства». Без кода потребуется личная проверка у организатора.",
                "Выйти",
                () => c.logout(),
              );
            }}
          >
            Выйти
          </RowBtn>
        </>
      )}
      {page === "1" && (
        <>
          {toggle("Уведомления профиля", "notify", true)}
          <p>Настройка синхронизируется на ваших устройствах. В браузере уведомления видны только при открытой странице.</p>
          <p>Для отдельного чата откройте «О чате → Уведомления». В режиме «Важные» останутся упоминания, ответы вам и комментарии к вашим сообщениям.</p>
        </>
      )}
      {page === "2" && (
        <>
          {toggle("Вместе", "together")}
          <p>
            Движения на зелёной линии видны только при взаимном согласии в одном
            личном чате и не сохраняются.
          </p>
          {toggle("Показывать «печатает…»", "typing", true)}
        </>
      )}
      {page === "3" && (
        <>
          <div className="appearance">
            <h3>Тема</h3>
            <div className="themes">
              {["Светлая", "Тёмная", "Системная"].map((t, i) => (
                <button
                  aria-label={t}
                  aria-pressed={(p.theme ?? 1) === i}
                  className={(p.theme ?? 1) === i ? "current" : ""}
                  key={t}
                  onClick={() => c.pref("theme", i)}
                >
                  <div className={"sample s" + i}>
                    <Logo sample={i} />
                    <i />
                    <i />
                    <i />
                  </div>
                  <span>
                    {(p.theme ?? 1) === i ? (
                      <CircleCheck size={16} />
                    ) : (
                      <Circle size={16} />
                    )}{" "}
                    {t}
                  </span>
                </button>
              ))}
            </div>
            <h3>Акцентный цвет</h3>
            <Colors
              value={p.accent || palette[0]}
              set={(x) => c.pref("accent", x)}
            />
            <h3>Оформление чата</h3>
            <ChatAppearance />
          </div>
        </>
      )}
      {page === "5" && (
        <Devices invite={() => sheet(<Invite device />)} open={(view) => sheet(view)}
          close={close} confirm={confirmAction} copy={copy} />
      )}
      {page === "6" && (
        <>
          <p>{c.hosted?"Файлы хранятся на сервере чата. До 50 МБ на файл.":"Файлы хранятся на Mac организатора. До 50 МБ на файл."}</p>
          <UploadsList/>
          <p>В очереди · {c.queue.length}</p>
          {c.memoryOnly && <p>Черновики и очередь хранятся только до закрытия вкладки.</p>}
          {!!c.queue.length && (
            <div className="outboxList">
              {c.queue.map((item) => (
                <PendingMessage
                  key={item.cid}
                  item={item}
                  overview
                  open={() => sheet(<PendingDetails cid={item.cid} close={close} copy={copy} />)}
                />
              ))}
            </div>
          )}
          <button
            className="secondary"
            onClick={() => {
              confirmAction(
                "Удалить черновики?",
                "Очистятся все черновики на этом устройстве.",
                "Удалить",
                () => {
                  c.clearDrafts();
                  say("Черновики удалены");
                },
              );
            }}
          >
            Очистить черновики
          </button>
        </>
      )}
      {page === "7" && (
        <>
          <Invite />
          <h3>{c.space}</h3>
          <p>
            API v1 · WebSocket · {c.status}
            <br />
            Последнее подключение {c.last}
          </p>
          <p>
            {location.protocol === "http:"
              ? "Тестовая сеть · без шифрования. Данные и сессии могут быть перехвачены."
              : "Соединение HTTPS"}
          </p>
          <button className="secondary" onClick={() => c.connect()}>
            Проверить соединение
          </button>
          <p>
            {c.hosted?"Чат работает через интернет. Соединение защищено HTTPS. Сквозного шифрования нет, администратор сервера имеет доступ к данным.":"Mac организатора должен быть включён. Сверьте Wi-Fi, VLAN, VPN, изоляцию клиентов и брандмауэр. Закрепите IP в DHCP."}
          </p>
        </>
      )}
      {page === "9" && <Shortcuts />}
      {page === "8" && (
        <div className="center about">
          <button
            aria-label={about ? "Показать версию" : "Показать расшифровку ХСН"}
            onClick={() => A(!about)}
          >
            <Logo />
          </button>
          <h2>
            {about ? "Хрен с ним" : "ХСН · LAN " + (import.meta.env.VITE_XCN_VERSION || "")}
          </h2>
          {import.meta.env.VITE_XCN_BUILD && (
            <small>Сборка {import.meta.env.VITE_XCN_BUILD} · Веб</small>
          )}
          <p>Остальное — хрен с ним.</p>
        </div>
      )}
    </div>
  );
}
function ConnectionBar() {
  const next = c.retryAt;
  const [now, tick] = state(Date.now);
  effect(() => {
    if (!next) return;
    tick(Date.now());
    const timer = window.setInterval(() => tick(Date.now()), 500);
    return () => clearInterval(timer);
  }, [next]);
  const seconds = Math.max(1, Math.ceil((next - now) / 1000));
  const pending = c.queue.filter((x) => !x.error).length;
  const connecting = c.status === "Подключаемся…";
  return (
    <div className="notice connectionBar">
      {connecting ? <RefreshCw size={18} /> : <WifiOff size={19} />}
      <div>
        <strong role="status">{c.status}</strong>
        {pending > 0 && <small className={next ? "queueBadge" : ""}>В очереди {pending}</small>}
        {next > 0 && <small>Повтор через {seconds}&nbsp;с</small>}
      </div>
      <button disabled={connecting} onClick={() => c.connect()}>Повторить</button>
    </div>
  );
}

function App() {
  useLocalDay();
  useSyncExternalStore(subscribe, snapshot);
  useMediaExitWarning(c.uploads.pending);
  const shortcutRooms = ref<Room[] | null>(null);
  let [i, I] = state(0),
    [page, P] = state(""),
    [modal, O] = state<ReactNode>(null),
    [collection, C] = state(""),
    [width, W] = state(328),
    [dark, T] = state(matchMedia("(prefers-color-scheme:dark)").matches);
  const anchor = ref<Element | null>(null);
  const [thread, selectThread] = state(0);
  const collectionVersion = c.chat(c.me)?.collectionVersion;
  const collectionKeys = c.chat(c.me)?.collectionKeys;
  const selectedCollection = ref<{ name: string; key?: string }>({ name: "" });
  layout(() => {
    const names: string[] = c.settings.collections || [];
    const previous = selectedCollection.current;
    let active = collection;
    if (collection && previous.name === collection) {
      if (previous.key && collectionKeys)
        active = names.find((name) => collectionKeys[name] === previous.key) || "";
      else if (!names.includes(collection)) active = "";
    }
    selectedCollection.current = names.includes(active)
      ? { name: active, key: collectionKeys && Object.hasOwn(collectionKeys, active) ? collectionKeys[active] : undefined }
      : { name: "" };
    if (active !== collection) C(active);
  }, [collection, collectionVersion, collectionKeys, c.settings.collections]);
  layout(() => {
    c.alerts.viewing(c.room, thread, !c.room && !page && i === 0);
  }, [c.room, thread, page, i]);
  effect(() => {
    if (!c.me) return;
    const clearInvitation = () => {
      if (c.hosted && captureEntry()) {forgetEntry();say("Здесь уже открыт профиль. Приглашение не использовано.");return}
      if (!linking(location.hash)) return;
      const hint = loginHint(location.hash);
      const active = c.user(c.me).nick;
      history.replaceState(history.state, "", location.pathname + location.search);
      if (hint && active && hint.toLowerCase() !== active.toLowerCase())
        say("Здесь уже открыт профиль @"+active+". Профиль не изменён.");
    };
    clearInvitation();
    window.addEventListener("hashchange",clearInvitation);
    return () => window.removeEventListener("hashchange",clearInvitation);
  }, [c.me]);
  const threadState = ref<{seq: number; room: string; restoreAt?: number; target?: JumpTarget; restoreFind?: SearchBookmark}>({seq: 0, room: ""});
  const leaveThread = () => {
    selectThread(0);
    threadState.current = {seq: 0, room: ""};
  };
  const openThread = (seq: number, restoreAt?: number, target?: JumpTarget) => {
    if (!c.room || c.room === c.me || !seq) return;
    threadState.current = {seq, room: c.room, restoreAt, target};
    selectThread(seq);
    history.pushState({xcn:true, thread:seq, room:c.room}, "", "");
  };
  sheet = (n, target) => {
    anchor.current = target ?? null;
    O(n);
  };
  let p = c.settings,
    light = p.theme === 0 || (p.theme === 2 && !dark),
    root = document.documentElement;
  root.dataset.theme = light ? "light" : "dark";
  root.dataset.motion = String(p.motion !== false);
  root.dataset.compact = String(!!p.compact);
  const style = designOf(stylePrefs(c.room)),
    colorIndex = Math.max(0, palette.indexOf(p.accent?.toLowerCase()));
  const accent = (light ? lightPalette : palette)[colorIndex];
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--tint", accent + (light ? "1b" : "26"));
  root.style.setProperty("--softBorder", accent + "66");
  root.style.setProperty(
    "--size",
    Math.min(23, Math.max(13, Number(p.size) || 15)) + "px",
  );
  root.style.setProperty(
    "--corners",
    Math.min(22, Math.max(6, Number(style.corners) || 16)) + "px",
  );
  root.dataset.background = style.background;
  root.dataset.bubbles = style.bubbles;
  root.dataset.time = String(style.time !== false);
  root.dataset.density = style.density;
  root.dataset.pattern = style.pattern;
  root.dataset.shape = style.shape;
  root.dataset.font = style.font;
  root.dataset.ink = style.ink;
  const back = () => {
    if (history.state?.xcn) history.back();
    else {
      I(0);
      P("");
      c.show("");
    }
  };
  tab = (index, detail = "") => {
    leaveThread();
    if ((detail || index === 1) && !history.state?.xcn)
      history.pushState({ xcn: true, parent: index === 1 ? 0 : index }, "", "");
    I(index);
    P(detail);
    c.show(index === 1 ? c.me : "");
    O(null);
  };
  go = (id, target) => {
    leaveThread();
    if (target) {
      const seq = target.thread || 0;
      threadState.current = { seq, room: id, target };
      if (seq) selectThread(seq);
    }
    if (!history.state?.xcn)
      history.pushState({ xcn: true, parent: 0 }, "", "");
    I(0);
    P("");
    c.show(id);
  };
  const messageLinks = useMessageLinks(go, [i,page,c.room,thread].join(":"), !!modal);
  effect(() => {
    const pop = () => {
      // A new invitation fragment is not the browser's Back command.
      // Opening one should leave the current room, thread and draft intact.
      if (location.hash.startsWith("#m/") || location.hash==="#link" || location.hash.startsWith("#link/")) return;
      if (backFromMedia() || backFromJump()) return;
      O(null);
      if (threadState.current.target?.via === "global") {
        leaveThread();
        I(0);
        P("");
        c.show("");
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(".globalHit[aria-current=true]")
            ?.scrollIntoView({ block: "nearest" }),
        );
        return;
      }
      if (threadState.current.seq && threadState.current.room === c.room) {
        threadState.current.seq = 0;
        threadState.current.target = undefined;
        selectThread(0);
        return;
      }
      if (history.state?.thread && history.state.room === c.room && c.room) {
        threadState.current = {seq: history.state.thread,room:c.room};
        selectThread(history.state.thread);
        return;
      }
      P("");
      I((old) => (old === 1 ? 0 : old));
      c.show("");
    };
    const viewport = () => {
      let v = visualViewport;
      root.style.setProperty("--vh", (v?.height || innerHeight) + "px");
      root.style.setProperty("--top", (v?.offsetTop || 0) + "px");
    };
    const key = (e: KeyboardEvent) => {
      if (!c.me || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector(".overlay")) {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
        return;
      }
      const cmd = e.metaKey || e.ctrlKey;
      if (
        e.altKey &&
        !cmd &&
        (e.code === "ArrowDown" || e.code === "ArrowUp")
      ) {
        const rooms = shortcutRooms.current ?? sorted(c.allChatsFolder),
          index = rooms.findIndex((r) => r.id === c.room);
        if (!rooms.length) return;
        e.preventDefault();
        const next =
          e.code === "ArrowDown"
            ? index + 1
            : index <= 0
              ? rooms.length - 1
              : index - 1;
        go(rooms[next % rooms.length].id);
        requestAnimationFrame(() =>
          document
            .querySelector(".chat.selected")
            ?.scrollIntoView({ block: "nearest" }),
        );
        return;
      }
      if (!cmd) return;
      if (e.code === "KeyK") {
        e.preventDefault();
        if (
          !document.querySelector("aside>.search") ||
          matchMedia(mobileQuery).matches
        )
          tab(0);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>("aside .search input")
            ?.select(),
        );
      } else if (e.code === "KeyN" || e.code === "KeyJ") {
        e.preventDefault();
        sheet(<NewChat group={e.shiftKey} />);
      } else if (e.code === "Comma") {
        e.preventDefault();
        tab(3);
      } else if (e.code === "Slash") {
        e.preventDefault();
        sheet(
          <>
            <h2>Сочетания клавиш</h2>
            <Shortcuts />
          </>,
        );
      }
    };
    viewport();
    visualViewport?.addEventListener("resize", viewport);
    visualViewport?.addEventListener("scroll", viewport);
    addEventListener("popstate", pop);
    addEventListener("keydown", key);
    matchMedia("(prefers-color-scheme:dark)").addEventListener("change", (e) =>
      T(e.matches),
    );
  }, []);
  // Clear private overlays and view state on sign-out or removal from a room.
  const knownRoom = ref("");
  effect(() => {
    if (!c.me) {
      knownRoom.current = "";
      leaveThread();
      I(0);
      P("");
      O(null);
      C("");
    } else if (!c.room || c.chat(c.room)) {
      knownRoom.current = c.room;
    } else if (knownRoom.current === c.room) {
      // A newly created room can be opened before its first sync arrives.
      // Only a room we have actually seen can have been removed.
      knownRoom.current = "";
      O(null);
      leaveThread();
      c.show("");
    }
  }, [c.me, c.room, c.rooms]);
  let r = c.chat(c.room),
    active = !!r || !!page,
    q = c.tickets[0];
  const notice = c.alerts.top;
  return (
    <>
      {!c.me ? (
        <Login />
      ) : (
        <main
          className={active ? "active" : ""}
          style={{ "--width": width + "px" } as React.CSSProperties}
        >
          {c.status !== "В сети" && <ConnectionBar />}
          {messageLinks.banner}
          {c.hosted ? (q ?
            <div className="notice accessNotice">
              <button type="button" disabled={!c.connected} onClick={()=>sheet(<AccessQueue close={close}/>)}>
                <UserRoundPlus size={17}/><span>{q.link?"Вход в ваш профиль":q.assisted?"Возврат доступа":"Заявки на вход"} · {c.tickets.length}</span> <ChevronRight size={16}/>
              </button>
            </div> : <KeyHint key={c.key}/>) : q?.link ? (
            <div className="notice linkNotice">
              Запрос на вход в ваш профиль
              <button disabled={!c.connected} onClick={() => sheet(<Invite device />)}>
                Сверить код
              </button>
            </div>
          ) : q && (
            <div className="notice" key={q.id}>
              {q.device} · {q.name} @{q.nick} · <b>{q.code}</b>
              <button onClick={() => c.action("approve", { id: q.id })}>
                Принять
              </button>
              <button onClick={() => c.action("deny", { id: q.id })}>
                Отказать
              </button>
            </div>
          )}
          <MediaStage reveal={(item) => {
            if (!c.chat(item.room) || !c.connected || !c.aroundAPI) return;
            O(null);
            go(item.room, { seq: item.seq, thread: item.thread || 0, via: "audio" });
            if (item.room === c.me) { I(1); C(""); }
          }} />
          <div className="split">
            <aside>
              <div className="brand">
                <Logo />
                {c.hosted&&<Btn icon={UserRoundPlus} label="Пригласить друга" on={()=>sheet(<Invite/>)}/>}
                <ScheduledButton open={() => {
                  c.tip = "";
                  sheet(<ScheduleOverview close={close} avatar={r => <Avatar room={r} size={40} />} />);
                }} />
                <Btn
                  icon={SquarePen}
                  label="Новый чат"
                  on={() => sheet(<NewChat />)}
                />
              </div>
              {i === 0 ? (
                <ChatList active={c.room} shortcutRooms={shortcutRooms}
                  browsingResults={threadState.current.target?.via==="global"} />
              ) : (
                <div className="scroll side">
                  {i === 1 ? (
                    <Collections value={collection} select={C} />
                  ) : i === 2 ? (
                    <Folders open={(id) => tab(2, id)} count={(folder) => sorted(folder).length}/>
                  ) : (
                    <SettingsList page={page} />
                  )}
                </div>
              )}
              <nav>
                {[MessageCircle, Bookmark, FolderIcon, Settings].map(
                  (Icon, n) => (
                    <button
                      key={n}
                      className={i === n ? "green" : ""}
                      onClick={() => tab(n)}
                    >
                      <Icon size={24} />
                      {["Чаты", "Избранное", "Папки", "Настройки"][n]}
                    </button>
                  ),
                )}
              </nav>
              <div
                className="resize"
                onPointerDown={(e) =>
                  e.currentTarget.setPointerCapture(e.pointerId)
                }
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId))
                    W(Math.max(280, Math.min(400, e.clientX)));
                }}
              />
            </aside>
            {r ? (
              <Dialog
                covered={!!modal}
                key={r.id + ":" + thread}
                r={r}
                thread={thread}
                followLink={messageLinks.open}
                openThread={openThread}
                arrival={threadState.current.room === r.id ? threadState.current.target : undefined}
                initialSearch={!thread && threadState.current.room === r.id ? threadState.current.restoreFind : undefined}
                returnSearch={(bookmark) => {
                  threadState.current.restoreFind = bookmark;
                  back();
                }}
                restoreAt={threadState.current.room === r.id ? threadState.current.restoreAt : undefined}
                collection={collection}
                selectCollection={C}
                back={back}
              />
            ) : i === 2 && page ? (
              <FolderEdit key={page} id={page} back={back} confirm={confirmAction}
                avatar={(r) => <Avatar room={r} size={38}/>}
                colors={(value, set) => <Colors value={value} set={set} neutral/>}/>
            ) : i === 3 && page ? (
              <SettingsPage key={page} page={page} back={back} />
            ) : (
              <div className="empty home">
                <Logo />
                <h2>
                  {i === 0 ? c.space : i === 2 ? "Папки чатов" : "Настройки"}
                </h2>
                {i === 0 ? (
                  <>
                    <button
                      className="primary"
                      onClick={() => sheet(<NewChat />)}
                    >
                      Новый чат
                    </button>
                    <button className="link" onClick={() => sheet(<Invite />)}>
                      Пригласить
                    </button>
                    <button
                      className="inlineAction quiet"
                      onClick={() =>
                        sheet(
                          <>
                            <h2>Сочетания клавиш</h2>
                            <Shortcuts />
                          </>,
                        )
                      }
                    >
                      <Keyboard size={17} />
                      Сочетания клавиш <kbd>{cmd} /</kbd>
                    </button>
                  </>
                ) : (
                  <p>Выберите раздел слева</p>
                )}
              </div>
            )}
          </div>
        </main>
      )}
      {modal && c.me && <Modal anchor={anchor.current}>{modal}</Modal>}
      {c.me && !modal && !c.tip && notice && (
        <MessageAlert key={notice.seq} notice={notice}
          open={n => go(n.room, c.aroundAPI ? {seq:n.seq,thread:n.thread,via:"pending"} : undefined)} />
      )}
      {c.tip && (
        <div className="tip" role="status">
          {c.tip}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
