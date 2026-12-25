import React, {
  useEffect as effect,
  useLayoutEffect as layout,
  useState as state,
  useRef as ref,
  useSyncExternalStore,
  ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  MessageCircle,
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
  Circle,
  CirclePlus,
  Scale,
  Sparkles,
  CloudRain,
  ChartNoAxesColumn,
  ListChecks,
  Mic,
  Pin,
  Copy,
  Reply,
  Quote,
  MessagesSquare,
  Trash2,
  Pencil,
  BellOff,
  Bell,
  Archive,
  Users,
  User,
  Shield,
  Paintbrush,
  Laptop,
  Database,
  Wifi,
  Info,
  Check,
  CheckCheck,
  Download,
  X,
  GripVertical,
  Layers,
  FolderPlus,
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
import { QRCodeSVG } from "qrcode.react";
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
  update,
} from "./client";
import { Attachment, Media, MediaStage } from "./Media";
import { PollEditor, Poll } from "./polls";
import { TaskCard, TaskEditor } from "./tasks";
import stickerPacks from "./sticker-packs.json";
import "./style.css";
import "./experience.css";
import {
  palette, lightPalette, accentNames, baseStyle, stylePrefs, updateStyle,
  designOf, designProps, Texture, Designer, DesignCard, shareDesign,
} from "./designer";
import "./designer.css";
import { LiveWallpaper } from "./LiveWallpaper";
import { mentionText, useMentionCompletion } from "./mentions";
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
const when = (m?: Msg, short = false) => {
  if (!m) return "";
  let d = new Date(m.time);
  return short && d.toDateString() !== new Date().toDateString()
    ? d.toLocaleDateString("ru", { day: "numeric", month: "short" })
    : d.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
};
const peopleRules = new Intl.PluralRules("ru");
const countPeople = (n: number) =>
  n +
  " " +
  ({ one: "участник", few: "участника", many: "участников" } as Row)[
    peopleRules.select(n)
  ];
const preview = (m?: Msg) => m?.text || m?.filename || "Нет сообщений";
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
function RowBtn({ icon: I, children, on, cls = "", end }: any) {
  return (
    <button className={"row " + cls} onClick={on}>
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
}: any) {
  return (
    <label className="search">
      <Search size={20} />
      <input
        value={value}
        type="search"
        autoFocus={autoFocus}
        onKeyDown={(e) => {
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
  go: (r: string) => void,
  tab: (i: number, p?: string) => void;
const close = () => sheet(null);

function hold(f: (target: HTMLElement) => void) {
  let timer = 0;
  let fired = false;
  return {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      f(e.currentTarget as HTMLElement);
    },
    onTouchStart: (e: React.TouchEvent) => {
      const target = e.currentTarget as HTMLElement;
      fired = false;
      timer = window.setTimeout(() => {
        fired = true;
        if (target.isConnected) f(target);
      }, 500);
    },
    onTouchEnd: (e: React.TouchEvent) => {
      clearTimeout(timer);
      if (fired && e.cancelable) e.preventDefault();
    },
    onTouchMove: () => clearTimeout(timer),
    onTouchCancel: () => clearTimeout(timer),
  };
}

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
) {
  sheet(
    <>
      <h2>{title}</h2>
      <p>{detail}</p>
      <button
        className="primary destructive"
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
    [nick, K] = state(""),
    [recovery, Recover] = state(""),
    [link, L] = state(false),
    [withCode, useCode] = state(false),
    [q, Q] = state<Row>(),
    [busy, B] = state(false);
  effect(() => {
    if (!q) return;
    let live = true;
    let t = window.setInterval(async () => {
      try {
        const d = await c.api("claim", { key: q.key });
        if (live && d.ok) {
          clearInterval(t);
          c.connect();
        }
      } catch (e: any) {
        if (live && e.code) {
          Q(undefined);
          say(e);
        }
      }
    }, 1300);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [q]);
  return (
    <div className="login">
      <LiveWallpaper fx={{kind:"aurora",speed:1,amount:4,interact:true}}/>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if(busy)return;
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
        {!q && <div className="privateSpace"><Shield size={14} /> Закрытый чат для своих</div>}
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
          <>
            <div className="code">{q.code}</div>
            {q.assisted ? <p>Лично покажите этот код организатору в течение трёх минут. Он введёт его на своём Mac. После входа все прежние сеансы завершатся.</p> :
              <p>{link && !withCode ? "Подтвердите вход на своём устройстве" : "Попросите организатора подтвердить вход"} в течение трёх минут.</p>}
            {!link && <strong>Хрен кто зайдёт без спроса.</strong>}
            <button type="button" className="link" onClick={() => Q(undefined)}>
              Назад
            </button>
          </>
        ) : (
          <>
            {!link && (
              <label>
                <User />
                <input
                  placeholder="Имя"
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
                value={nick}
                onChange={(e) => K(e.target.value)}
              />
            </label>
            {link && !withCode && <p className="linkHelp">Подтвердите привязку на прежнем устройстве. Если доступа к нему нет, выберите восстановление через организатора.</p>}
            {link && withCode && (
              <label>
                <Shield />
                <input
                  autoCapitalize="none"
                  autoComplete="off"
                  type="password" placeholder="Сохранённый код восстановления"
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
              <button type="button" className="link switchMethod" onClick={()=>{Recover(""); useCode(!withCode)}}>{withCode ? "У меня есть активное устройство" : "У меня есть сохранённый код"}</button>
            </>}
            {!link && <div className="or">или</div>}
            <button
              type="button"
              className={link ? "link switchMethod" : "secondary"}
              onClick={() => { L(!link); useCode(false); Recover(""); }}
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
      <span className={"portrait" + (u.online ? " online" : "")}>
        <Avatar uid={u.id} size={39} />
      </span>
      <span>
        {u.name}
        <small>
          @{u.nick}
          {u.online && " · В сети"}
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
function copy(t: string) {
  if (navigator.clipboard)
    navigator.clipboard
      .writeText(t)
      .then(() => say("Скопировано"))
      .catch(() => prompt("Скопируйте текст", t));
  else {
    const el = document.createElement("textarea");
    document.body.append(el);
    el.value = t;
    el.select();
    const ok = document.execCommand("copy");
    el.remove();
    if (ok) say("Скопировано");
    else prompt("Скопируйте текст", t);
  }
}
function Invite() {
  return (
    <div className="center">
      <h2>Пригласить</h2>
      <QRCodeSVG
        className="qr"
        value={location.origin + "/"}
        size={216}
        marginSize={4}
      />
      <p>{location.origin}/</p>
      <button className="primary" onClick={() => copy(location.origin + "/")}>
        Копировать ссылку
      </button>
    </div>
  );
}
function sorted(folder: Folder, arch = false) {
  let list = c.rooms.filter(
    (r) =>
      r.kind !== "saved" &&
      !!r.archive === arch &&
      (folder.id === "all" ||
        (folder.id === "private" && r.kind === "direct") ||
        folder.ids.includes(r.id)) &&
      (!folder.hide || r.unread),
  );
  return list.sort((a, b) =>
    folder.sort === 2
      ? c.title(a).localeCompare(c.title(b), "ru")
      : (folder.sort === 1 ? +!!b.unread - +!!a.unread : 0) ||
        (c.inRoom(b.id).at(-1)?.seq || 0) - (c.inRoom(a.id).at(-1)?.seq || 0),
  );
}
function ChatList({ active }: { active: string }) {
  let [q, Q] = state(""),
    [folder, F] = state("all"),
    [arch, A] = state(false);
  let f = c.folders.find((x) => x.id === folder) ?? c.folders[0];
  effect(() => {
    if (active) Q("");
  }, [active]);
  const users = q.trim() ? contacts(q) : [];
  const allRooms = q.trim()
    ? c.rooms.filter((r) => r.kind !== "saved")
    : sorted(f, arch);
  const list = allRooms.filter(
    (r) =>
      c.title(r).toLowerCase().includes(q.toLowerCase()) ||
      c
        .inRoom(r.id)
        .some((m) => m.text?.toLowerCase().includes(q.toLowerCase())),
  );
  return (
    <>
      <SearchBox
        value={q}
        set={Q}
        hint="Поиск чатов и людей"
        onEnter={() => {
          if (users[0]) openChat([users[0].id]);
          else if (list[0]) go(list[0].id);
        }}
      />
      <div className="between">
        <div className="chips">
          {c.folders.map((x) => (
            <button
              key={x.id}
              className={x === f && !arch ? "chosen" : ""}
              onClick={() => {
                Q("");
                F(x.id);
                A(false);
              }}
            >
              {x.title}
            </button>
          ))}
        </div>
        <Btn icon={FolderIcon} label="Папки чатов" on={() => tab(2)} />
      </div>
      <div className="list scroll">
        {users.length > 0 && (
          <>
            <h3 className="listLabel">Люди</h3>
            {users.map((u) => (
              <Contact key={u.id} u={u} on={() => openChat([u.id])} />
            ))}
          </>
        )}
        {q.trim() && !!list.length && (
          <h3 className="listLabel">Чаты и сообщения</h3>
        )}
        {arch && !q.trim() && (
          <RowBtn icon={ChevronLeft} on={() => A(false)}>
            Из архива к чатам
          </RowBtn>
        )}
        {list.map((r) => {
          let last = c.inRoom(r.id).at(-1);
          return (
            <button
              key={r.id}
              {...hold(() => sheet(<InfoView id={r.id} />))}
              onClick={() => go(r.id)}
              className={"chat " + (r.id === active ? "selected" : "")}
            >
              <span
                className={
                  "portrait" +
                  (r.kind === "direct" &&
                  c.user(r.people.find((p) => p.uid !== c.me)?.uid).online
                    ? " online"
                    : "")
                }
              >
                <Avatar room={r} size={46} />
              </span>
              <span className="pair">
                <strong>{c.title(r)}</strong>
                <span>
                  {c.drafts[r.id] ? (
                    <>
                      <em>Черновик · </em>
                      {c.drafts[r.id]}
                    </>
                  ) : (
                    <>
                      {last?.uid === c.me
                        ? "Вы · "
                        : last && r.kind === "group"
                          ? c.user(last.uid).name.split(" ")[0] + " · "
                          : ""}
                      {last?.thread ? "Комментарий · " : last?.options ? "Опрос · " : last?.tasks ? "Список дел · " : ""}
                      {preview(last)}
                    </>
                  )}
                </span>
              </span>
              <span className="meta">
                {when(last, true)}
                {r.unread > 0 || r.mentions > 0 ? (
                  <span className="roomCounts">
                    {r.mentions > 0 && (
                      <b className="mentionBadge" aria-label={"Упоминания · " + r.mentions} title={"Упоминания · " + r.mentions}>
                        @{r.mentions > 1 ? r.mentions : ""}
                      </b>
                    )}
                    {r.unread > 0 && <b className="badge">{r.unread}</b>}
                  </span>
                ) : !!r.mute ? (
                  <BellOff size={14} />
                ) : (
                  <i />
                )}
              </span>
            </button>
          );
        })}
        {!list.length && !users.length && (
          <p className="empty">
            {q ? "Ничего не найдено" : "В этой папке нет чатов"}
          </p>
        )}
        {!arch && !q.trim() && c.rooms.some((r) => r.archive) && (
          <RowBtn icon={Archive} on={() => A(true)}>
            Архив
          </RowBtn>
        )}
      </div>
    </>
  );
}
function InfoView({ id }: { id: string }) {
  useSyncExternalStore(subscribe, snapshot);
  const [q, Q] = state(""),
    [adding, A] = state(false);
  const r = c.chat(id);
  if (!r) return null;
  const admin = r.kind === "group" && r.role === "admin";
  const matching = contacts(q).filter(
    (u) => r.people.some((p) => p.uid === u.id) !== adding,
  );
  return (
    <>
      <h2>{c.title(r)}</h2>
      {admin && id !== "general" && (
        <RowBtn
          icon={UserPlus}
          cls="green"
          on={() => {
            Q("");
            A(!adding);
          }}
        >
          {adding ? "К списку участников" : "Добавить участников"}
        </RowBtn>
      )}
      {!adding && (
        <>
          <RowBtn
            icon={BellOff}
            on={() => c.action("mute", { room: id, value: !r.mute })}
          >
            {r.mute ? "Включить звук" : "Без звука"}
          </RowBtn>
          <RowBtn
            icon={Archive}
            on={() => {
              c.action("archive", { room: id, value: !r.archive });
              close();
            }}
          >
            {r.archive ? "Вернуть в чаты" : "В архив"}
          </RowBtn>
          <RowBtn
            icon={Paintbrush}
            on={() => {
              if (c.room !== id) go(id);
              sheet(<RoomAppearance id={id} />);
            }}
          >
            Оформление чата
          </RowBtn>
          <RowBtn icon={Paperclip} on={() => sheet(<Media room={id} />)}>
            Вложения
          </RowBtn>
          <RowBtn icon={Link} on={() => sheet(<Invite />)}>
            Пригласить в пространство
          </RowBtn>
        </>
      )}
      <h3>
        {adding ? "Выберите участников" : "Участники · " + r.people.length}
      </h3>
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
            Вы<small>@{c.user(c.me).nick}</small>
          </span>
          {r.role === "admin" && <small>Админ</small>}
        </div>
      )}
      {matching.map((u) => {
        let p = r.people.find((x) => x.uid === u.id);
        if (adding)
          return p ? null : (
            <button
              className="row person"
              key={u.id}
              onClick={() =>
                c.action("member", { id: u.id, room: id, role: "member" })
              }
            >
              <Avatar uid={u.id} size={36} />
              <span>
                {u.name}
                <small>@{u.nick}</small>
              </span>
              <Plus className="green" size={19} />
            </button>
          );
        if (!p) return null;
        return (
          <div className="row" key={u.id}>
            <Avatar uid={u.id} size={36} />
            <span>
              {u.name}
              <small>@{u.nick}</small>
            </span>
            {r.kind === "group" && (
              <Btn
                icon={MessageCircle}
                label={"Написать " + u.name}
                on={() => openChat([u.id])}
              />
            )}
            {admin && (id !== "general" || u.id !== c.owner) ? (
              <select
                aria-label={"Роль · " + u.name}
                value={p?.role || ""}
                onChange={(e) =>
                  c.action("member", {
                    id: u.id,
                    room: id,
                    role: e.target.value,
                  })
                }
              >
                <option value="member">Участник</option>
                <option value="admin">Админ</option>
                {id !== "general" && <option value="remove">Удалить</option>}
              </select>
            ) : (
              p?.role === "admin" && <small>Админ</small>
            )}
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
                  src={"/" + sticker.id + ".png"}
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

function MessageMenu({
  m,
  reply,
  edit,
  quote,
  openThread,
  readOnly,
}: {
  quote?: () => void;
  openThread?: () => void;
  readOnly: boolean;
  m: Msg;
  reply: () => void;
  edit: () => void;
}) {
  const [expanded, expand] = state(false),
    [remove, askRemove] = state(false);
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
      {!readOnly && <div className="quickReactions">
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
      <RowBtn
        icon={Copy}
        on={() => {
          copy(preview(m));
          close();
        }}
      >
        Копировать
      </RowBtn>
      {m.file && (
        <a className="row" download href={fileURL(m.file)}>
          <Download />
          Скачать оригинал
        </a>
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
                    on={() => act("collection", { collection: x })}
                  >
                    {x || "Без подборки"}
                  </RowBtn>
                ))}
              </>,
            )
          }
        >
          В подборку
        </RowBtn>
      )}
      {!readOnly && !m.thread && (c.chat(m.room)?.kind !== "group" ||
        c.chat(m.room)?.role === "admin") && (
        <RowBtn icon={Pin} on={() => act("pin")}>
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
              Изменить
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
  sheet(
    <div className="mentionProfile">
      <Avatar uid={uid} size={74} />
      <h2>{u.name}</h2>
      <p>@{u.nick} · {u.online ? "В сети" : "Не в сети"}</p>
      <button className="primary" onClick={() => openChat([uid])}>
        <MessageCircle size={18} /> Написать
      </button>
      <button className="link" onClick={() => copy("@" + u.nick)}>
        <Copy size={16} /> Скопировать ник
      </button>
    </div>,
  );
}
function rich(t: string, mentions?: string[]) {
  return t?.split(/(https?:\/\/[^\s]+)/g).map((x, i) =>
    i % 2 ? (
      <a
        key={i}
        onClick={(e) => e.stopPropagation()}
        href={x}
        target="_blank"
        rel="noopener noreferrer"
      >
        {x}
      </a>
    ) : (
      mentionText(x, mentions, showMention)
    ),
  );
}
function Dialog({
  thread,
  openThread,
  restoreAt,
  r,
  collection,
  selectCollection,
  back,
}: {
  thread: number;
  openThread: (root: number, scrollTop?: number) => void;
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
  const root = discussion.root;
  const readOnly = !!thread && (!root || !!root.deleted);
  const [draft, D] = state(c.drafts[draftKey] || ""),
    [reply, R] = state<Msg>(),
    [edit, E] = state<Msg>(),
    [filter, F] = state(0),
    [query, Q] = state(""),
    [search, S] = state(false),
    [results, H] = state<Msg[]>(),
    [more, M] = state(true),
    [down, B] = state(false),
    [upload, U] = state<Row>(),
    [recording, Rec] = state(false);
  const input = ref<HTMLTextAreaElement>(null),
    box = ref<HTMLDivElement>(null),
    file = ref<HTMLInputElement>(null),
    last = ref(0),
    atEnd = ref(true),
    offset = ref(0),
    marker = ref(r.unread ? r.seen : -1),
    scrollIntent = ref(0),
    record = ref<MediaRecorder | null>(null),
    abort = ref<XMLHttpRequest | null>(null);
  const other = r.people.find((x) => x.uid !== c.me)?.uid;
  const historyItems = c.messages.filter(m => m.room === id);
  const all = thread ? discussion.items : historyItems.filter(m => !m.thread && (!m.deleted || m.comments > 0));
  const newComments = new Set(historyItems.filter(m => !m.deleted && m.thread && m.seq > r.seen && m.uid !== c.me).map(m => m.thread));
  let latest = all.at(-1),

    shown = (results ?? all).filter(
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
  if (saved)
    shown = shown
      .slice()
      .sort((a, b) => Number(!!b.pin) - Number(!!a.pin) || b.seq - a.seq);
  const pinned = !thread && all.findLast((m) => m.pin);
  const enterThread = (seq: number) => {
    if (upload || recording) return say("Сначала завершите запись или загрузку");
    close();
    openThread(seq, !query && !atEnd.current ? box.current?.scrollTop : undefined);
  };
  const read = () => {
    if (
      !document.hidden &&
      document.hasFocus() &&
      atEnd.current &&
      !query &&
      latest &&
      r.seen < latest.seq
    )
      c.api("ack", { room: id, seq: latest.seq, read: true }).catch(() => {});
  };
  const bottom = () => {
    let el = box.current;
    if (!el) return;
    el.scrollTop = saved ? 0 : el.scrollHeight;
    atEnd.current = true;
    B(false);
    read();
  };
  effect(() => {
    let live = true;
    H(undefined);
    if (!query.trim()) return;
    let t = setTimeout(
      () =>
        c
          .api("search", { room: id, query })
          .then((v) => {
            if (live) H(v.messages.reverse());
          })
          .catch(say),
      220,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, id, c.cursor]);
  layout(() => {
    if (!thread && restoreAt != null && box.current) {
      atEnd.current = false;
      scrollIntent.current = Date.now();
      box.current.scrollTop = restoreAt;
      B(true);
    }
  }, []);
  layout(() => {
    let el = box.current;
    if (!el) return;
    if (offset.current) {
      el.scrollTop = el.scrollHeight - offset.current;
      offset.current = 0;
    } else if (atEnd.current && !query) bottom();
  }, [latest?.seq, all[0]?.seq, historyItems.find(m => !m.contextOnly)?.seq, r.seen, query, filter, collection]);
  layout(() => {
    let el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 126) + "px";
    if (atEnd.current) bottom();
  }, [draft, readOnly]);
  effect(() => {
    const resize = () => {
      if (atEnd.current) bottom();
    };
    window.addEventListener("focus", read);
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
      removeEventListener("focus", read);
    };
  }, [latest?.seq, r.seen, query]);
  effect(
    () => () => {
      abort.current?.abort();
      if (record.current) {
        record.current.onstop = null;
        record.current.stream.getTracks().forEach((t) => t.stop());
      }
    },
    [],
  );
  const change = (v: string) => {
    D(v);
    if (!edit) {
      c.drafts[draftKey] = v;
      c.cache();
    }
    if (v && c.settings.typing !== false && Date.now() - last.current > 1000) {
      c.emit("typing");
      last.current = Date.now();
    }
  };
  const mentions = useMentionCompletion(r, draft, input, change, (uid) => (
    <Avatar uid={uid} size={34} />
  ));
  const send = (extra: Row = {}) => {
    if (readOnly) return;
    if (edit) {
      if (!draft.trim()) return;
      if (edit.tasks && Array.from(draft.trim()).length > 120) return say("Сократите заголовок до 120 символов");
      c.action("edit", { seq: edit.seq, room: id, text: edit.tasks ? draft.trim() : draft });
      E(undefined);
      D(c.drafts[draftKey] || "");
    } else {
      if (!draft.trim() && !extra.file && !extra.text) return;
      c.enqueue({
        room: id,
        text: draft,
        reply: reply?.seq,
        ...(reply?.selectedText ? {quoteText: reply.selectedText} : {}),
        ...(thread ? {thread} : {}),
        collection,
        ...extra,
      });
      if (!extra.sticker && !extra.tasks) {
        D("");
        c.drafts[draftKey] = "";
        c.cache();
      }
      R(undefined);
    }
    close();
    Q("");
    S(false);
    atEnd.current = true;
    input.current?.focus();
    requestAnimationFrame(bottom);
  };
  const openPoll = () => sheet(<PollEditor initial={draft} send={send} />);
  const setEdit = (m: Msg) => {
    if (upload || recording) return;
    E(m);
    R(undefined);
    D(m.text);
    input.current?.focus();
  };
  const setReply = (m: Msg, selectedText?: string) => {
    if (edit) D(c.drafts[draftKey] || "");
    R(selectedText ? {...m, selectedText} : m);
    E(undefined);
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
    R(undefined);
    if (edit) D(c.drafts[draftKey] || "");
    E(undefined);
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
      if (cmd && e.code === "KeyF") {
        e.preventDefault();
        S(true);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>(".dialog .search input")
            ?.select(),
        );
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
        if (edit || reply) cancelEdit();
        else if (search) {
          S(false);
          Q("");
          input.current?.focus();
        } else back();
      }
    }
    addEventListener("keydown", shortcut);
    return () => removeEventListener("keydown", shortcut);
  });
  const attach = (f: File) => {
    if (readOnly || !f || abort.current || edit) return;
    if (f.size > 50 * 1024 * 1024 || !f.size)
      return say("Выберите файл от 1 байта до 50 МБ");
    const x = (abort.current = new XMLHttpRequest());
    U({ f, p: 0 });
    x.open(
      "POST",
      "/api/v1/upload?room=" + id + "&name=" + encodeURIComponent(f.name),
    );
    x.setRequestHeader("X-XCN", c.node);
    x.upload.onprogress = (e) =>
      U({ f, p: Math.round((e.loaded / f.size) * 100) });
    x.onloadend = () => {
      abort.current = null;
      let d: Row = {};
      try {
        d = JSON.parse(x.response);
      } catch {}
      if (d.file) {
        U(undefined);
        send({ file: d.file });
      } else if (!x.status && x.readyState === 0) U(undefined);
      else U({ f, error: d.error || "Загрузка прервана" });
    };
    x.onabort = () => {
      x.onloadend = null;
      abort.current = null;
      U(undefined);
    };
    x.send(f);
  };
  const choose = (accept: string) => {
    close();
    let f = file.current!;
    f.accept = accept;
    f.click();
  };
  const mic = async () => {
    if (
      !isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      !window.MediaRecorder
    ) {
      choose("audio/*");
      return;
    }
    try {
      let stream = await navigator.mediaDevices.getUserMedia({ audio: true }),
        rec = (record.current = new MediaRecorder(stream,
          MediaRecorder.isTypeSupported("audio/mp4") ? {mimeType:"audio/mp4"} : undefined)),
        chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        attach(
          new File(
            chunks,
            "Голосовое." + (rec.mimeType.includes("mp4") ? "m4a" : "webm"),
            { type: rec.mimeType },
          ),
        );
      };
      rec.start();
      Rec(true);
    } catch {
      say("Микрофон недоступен. Выберите аудиофайл.");
      choose("audio/*");
    }
  };
  const endRecord = (cancel: boolean) => {
    let a = record.current!;
    if (cancel) a.onstop = null;
    a.stop();
    a.stream.getTracks().forEach((t) => t.stop());
    record.current = null;
    Rec(false);
  };
  const older = async () => {
    if (thread) return discussion.older(() => {
      const el = box.current;
      if (el) offset.current = el.scrollHeight - el.scrollTop;
    });
    let oldest = historyItems.find((m) => !m.contextOnly);
    if (!oldest) return;
    const d = await c.action("history", { room: id, before: oldest.seq });
    if (!d) return;
    let el = box.current;
    if (!el) return;
    const pageSize = d.messages.filter((m: Msg) => !m.contextOnly).length;
    if (pageSize && !saved) offset.current = el.scrollHeight - el.scrollTop;
    M(pageSize === 60);
    c.mergeMessages(d.messages);
  };
  const moreButton = (thread ? discussion.hasOlder : more &&
    historyItems.filter(m => !m.contextOnly).length >= 60) &&
    !query && (
      <button className="more" onClick={older} disabled={discussion.loadingOlder}>
        {thread ? "Предыдущие комментарии" : "Загрузить ещё"}
      </button>
    );
  return (
    <section
      className={"dialog " + (saved ? "saved" : thread ? "threadView" : "")}
      {...designProps(design)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        attach(e.dataTransfer.files[0]);
      }}
    >
      {!saved && <Texture kind={design.pattern} strength={design.intensity} />}
      {!saved && <LiveWallpaper fx={design.motionFX} />}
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
            <h2>Избранное</h2>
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
                      ? c.user(other).online
                        ? "В сети"
                        : "Не в сети"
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
            Q("");
            S(!search);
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
      {thread > 0 && root && <ThreadRoot m={root} quote={() => quotePicker(root, selectedFor(root))} reply={() => setReply(root)}/>}
      {thread > 0 && discussion.error && (
        <button className="notice" onClick={discussion.retry}>{discussion.error} · Повторить</button>
      )}
      {!readOnly && <QuoteShortcut items={root ? [root, ...shown] : shown} onChoose={chooseQuote}/>}
      {search && (
        <SearchBox
          autoFocus
          value={query}
          set={Q}
          hint={saved ? "Поиск в избранном" : thread ? "Поиск в ветке" : "Поиск в чате"}
        />
      )}
      {saved && (
        <div className="chips">
          {["Все", "Медиа", "Файлы", "Ссылки"].map((x, i) => (
            <button
              key={x}
              className={i === filter ? "chosen" : ""}
              onClick={() => F(i)}
            >
              {x}
            </button>
          ))}
        </div>
      )}
      {pinned && !saved && (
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
          {preview(pinned)}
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
          if (atEnd.current && !query) requestAnimationFrame(bottom);
        }}
        onScroll={(e) => {
          let el = e.currentTarget;
          if (
            atEnd.current &&
            Date.now() - scrollIntent.current > 900 &&
            !query
          ) {
            if (!saved && el.scrollHeight - el.scrollTop - el.clientHeight > 2)
              requestAnimationFrame(bottom);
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
        {!shown.length && thread > 0 && (
          <div className="empty threadEmpty">
            <MessagesSquare size={30} />
            <h3>{discussion.error ? "Не удалось загрузить ветку" : !root ? "Загрузка…" : query ? "Ничего не найдено" : "Нет комментариев"}</h3>
            {!query && !readOnly && "Напишите первый комментарий"}
          </div>
        )}
        {!shown.length && !thread && (
          <div className="empty">
            <MessageCircle size={34} />
            <h3>
              {query || filter
                ? "Ничего не найдено"
                : saved
                  ? "Сохраните что-нибудь"
                  : "Начните разговор"}
            </h3>
            {!query &&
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
            date = new Date(m.time).toLocaleDateString("ru", {
              day: "numeric",
              month: "long",
            }),
            first =
              !prev ||
              date !==
                new Date(prev.time).toLocaleDateString("ru", {
                  day: "numeric",
                  month: "long",
                }),
            group =
              !first &&
              !saved &&
              prev?.uid === m.uid &&
              Date.parse(m.time) - Date.parse(prev.time) < 180000;
          if (m.deleted) return (
            <div key={m.seq} className="deletedThread">
              <span>{removedRoot}</span>
              <ThreadButton count={m.comments} unread={newComments.has(m.seq)} onOpen={() => enterThread(m.seq)} />
            </div>
          );
          if (!thread && m.thread) return (
            <button className="threadSearchLink" key={m.seq} onClick={() => enterThread(m.thread)}>
              <MessagesSquare size={17} /><span>Ветка · {c.user(m.uid).name}<strong>{preview(m)}</strong></span><ChevronRight size={17}/>
            </button>
          );
          const selected = () => selectedFor(m);
          const sticker = stickerIndex.get(m.sticker);
          const menu = () => {
            const text = selected();
            sheet(
              <MessageMenu
                m={m}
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
            seen = r.people.filter(
              (p) => p.uid !== c.me && p.seen >= m.seq,
            ).length,
            delivered = r.people.some((p) => p.uid !== c.me && p.got >= m.seq),
            author = saved ? m.author || m.uid : m.uid;
          return (
            <React.Fragment key={m.seq}>
              {!saved && first && <div className="date">{date}</div>}
              {!saved &&
                marker.current >= 0 &&
                m.seq > marker.current &&
                (!prev || prev.seq <= marker.current) &&
                !mine && <div className="unread">Непрочитанные</div>}
              <article
                id={"m" + m.seq}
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
                  {!mine && !group && (
                    <strong className="sender" style={{ color: color(author) }}>
                      {author === c.me ? "Вы" : c.user(author).name}
                      {saved && (
                        <small>
                          {" "}
                          · {m.source
                            ? c.title(c.chat(m.source))
                            : "Заметка"}{" "}
                          {m.collection}
                        </small>
                      )}
                    </strong>
                  )}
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
                    {m.quote && (
                      <blockquote>
                        {c.user(m.author).name} · {m.quote}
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
                    ) : m.rain && rainEnabled() ? (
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
                        <span className="body">{m.text}</span>
                      </button>
                    ) : (
                      <span className="body" data-quote-source={m.seq}>{rich(m.text, m.mentions)}</span>
                    )}
                    <span
                      className="time"
                      title={
                        seen
                          ? "Прочитано"
                          : delivered
                            ? "Доставлено"
                            : "Отправлено"
                      }
                    >
                      {m.pin && <Pin size={13} />}
                      {m.edited ? "изм. " : ""}
                      {when(m, saved)}
                      {mine &&
                        (delivered ? (
                          <CheckCheck
                            className={seen ? "green" : ""}
                            size={15}
                          />
                        ) : (
                          <Check size={14} />
                        ))}
                    </span>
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
        {c.queue
          .filter(
            (x) => x.room === id && (x.thread || 0) === thread &&
              !c.messages.some((m) => m.cid === x.cid) && !all.some(m => m.cid === x.cid),
          )
          .map((x) => (
            <button
              className="pending"
              key={x.cid}
              onClick={() => {
                sheet(
                  <>
                    <h2>Очередь отправки</h2>
                    <p>
                      {x.error || "Сообщение будет отправлено при подключении."}
                    </p>
                    <RowBtn
                      icon={RefreshCw}
                      on={() => {
                        delete x.error;
                        c.cache();
                        update();
                        c.flush();
                        close();
                      }}
                    >
                      Повторить отправку
                    </RowBtn>
                    <RowBtn
                      icon={Trash2}
                      cls="danger"
                      on={() => {
                        c.queue = c.queue.filter((q) => q.cid !== x.cid);
                        c.cache();
                        update();
                        close();
                      }}
                    >
                      Убрать из очереди
                    </RowBtn>
                  </>,
                );
              }}
            >
              {x.design ? "Оформление чата" : x.text} · {x.error || "В очереди"}
            </button>
          ))}
      </div>
      {down && (
        <Btn
          icon={saved ? ArrowUp : ArrowDown}
          cls="down"
          label="К новым"
          on={bottom}
        />
      )}
      {c.together && !saved && !thread && <Together />}
      {!readOnly && <>
      {(reply || edit) && (
        <div className="bar replyPreview">
          {reply?.selectedText ? <Quote size={17}/> : edit ? <Pencil size={17}/> : <Reply size={17}/>}
          <span>
            <strong>{edit?.tasks ? "Изменить название списка" : edit ? "Изменить" : reply ? c.user(reply.uid).name : "Ответ"}</strong>
            {reply?.selectedText || preview(edit || reply)}
          </span>
          <Btn icon={X} label="Отмена" on={cancelEdit} />
        </div>
      )}
      {upload && (
        <div className="bar">
          <span>
            {upload.f.name} · {upload.error || upload.p + "%"}
          </span>
          {upload.error && (
            <Btn
              icon={RefreshCw}
              label="Повторить"
              on={() => attach(upload.f)}
            />
          )}
          <Btn
            icon={X}
            label="Отмена"
            on={() => {
              abort.current?.abort();
              U(undefined);
            }}
          />
        </div>
      )}
      {recording && (
        <div className="bar">
          <span>Идёт запись…</span>
          <Btn
            icon={Trash2}
            label="Отменить запись"
            on={() => endRecord(true)}
          />
          <Btn
            icon={ArrowUp}
            label="Отправить запись"
            on={() => endRecord(false)}
          />
        </div>
      )}
      <footer>
        <input
          type="file"
          hidden
          ref={file}
          onChange={(e) => {
            if (e.target.files?.length) attach(e.target.files[0]);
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
                {!saved && !thread && (
                  <RowBtn icon={Paintbrush} on={() => sheet(<RoomAppearance id={id} />)}>
                    Оформление чата
                  </RowBtn>
                )}
                {rainEnabled() && (
                  <RowBtn
                    icon={CloudRain}
                    on={() => sheet(<RainEditor initial={draft} send={send} />)}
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
            maxLength={12000}
            placeholder={saved ? "Добавить заметку" : thread ? "Комментарий" : "Сообщение"}
            onPaste={(e) => {
              let f = e.clipboardData.files[0];
              if (f) {
                e.preventDefault();
                attach(f);
              }
            }}
            onChange={(e) => {
              change(e.target.value);
              mentions.refresh(e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (mentions.handleKey(e)) return;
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
        {draft.trim() ? (
          <Btn
            icon={ArrowUp}
            cls="send"
            label="Отправить"
            disabled={!!upload || recording}
            on={() => send()}
            {...hold((anchor) =>
              sheet(
                <RowBtn icon={VolumeX} on={() => send({ silent: true })}>
                  Отправить без звука
                </RowBtn>,
                anchor,
              ),
            )}
          />
        ) : (
          <Btn
            icon={Mic}
            label={isSecureContext ? "Голосовое" : "Выбрать аудиофайл"}
            disabled={recording || !!upload || !!edit}
            on={mic}
          />
        )}
      </footer>
      </>}
    </section>
  );
}

function Colors({ value, set }: { value: string; set: (v: string) => void }) {
  return (
    <div className="colors">
      {palette.map((x, i) => (
        <button
          key={x}
          aria-label={accentNames[i]}
          title={accentNames[i]}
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
function Folders() {
  let drag = ref("");
  function move(id: string, to: number) {
    let list = [...c.folders];
    let [item] = list.splice(
      list.findIndex((x) => x.id === id),
      1,
    );
    if (item && to >= 0) {
      list.splice(to, 0, item);
      c.pref("folders", list);
    }
  }
  return (
    <>
      <h2>Папки чатов</h2>
      {c.folders.map((x, i) => (
        <div
          className="row folder"
          draggable
          key={x.id}
          onDragStart={() => (drag.current = x.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => move(drag.current, i)}
        >
          <button onClick={() => tab(2, x.id)}>
            <FolderIcon color={x.color} />
            <span>{x.title}</span>
            <small>{sorted(x).length}</small>
          </button>
          <Btn
            icon={GripVertical}
            label="Поднять выше"
            on={() => move(x.id, i ? i - 1 : c.folders.length - 1)}
          />
        </div>
      ))}
      <RowBtn icon={FolderPlus} cls="green" on={() => tab(2, "new")}>
        Создать папку
      </RowBtn>
    </>
  );
}
function FolderEdit({ id, back }: any) {
  let [x, S] = state<Folder>(
    c.folders.find((x) => x.id === id) || {
      id: uuid(),
      title: "",
      color: palette[0],
      sort: 0,
      hide: false,
      ids: [],
    },
  );
  function save(remove = false) {
    let list = c.folders
      .filter((f) => !remove || f.id !== id)
      .map((f) => (f.id === id ? x : f));
    if (id === "new") list.push(x);
    c.pref("folders", list);
    back();
  }
  return (
    <div className="detail scroll">
      <h2>
        <Btn icon={ChevronLeft} label="Назад" on={back} />
        {id === "new" ? "Создать папку" : "Изменить папку"}
      </h2>
      <h3>Название</h3>
      <input
        value={x.title}
        maxLength={28}
        onChange={(e) => S({ ...x, title: e.target.value })}
      />
      <h3>Цвет папки</h3>
      <Colors value={x.color} set={(color) => S({ ...x, color })} />
      <h3>Сортировка</h3>
      <select
        value={x.sort}
        onChange={(e) => S({ ...x, sort: +e.target.value })}
      >
        {["Сначала новые", "Сначала непрочитанные", "По названию"].map(
          (s, i) => (
            <option key={s} value={i}>
              {s}
            </option>
          ),
        )}
      </select>
      <h3>Чаты в папке</h3>
      {c.rooms
        .filter((r) => r.kind !== "saved")
        .map((r) => (
          <label key={r.id} className="row">
            <Avatar room={r} size={38} />
            <span>{c.title(r)}</span>
            <input
              type="checkbox"
              disabled={
                id === "all" || (id === "private" && r.kind === "direct")
              }
              checked={
                id === "all" ||
                (id === "private" && r.kind === "direct") ||
                x.ids.includes(r.id)
              }
              onChange={() =>
                S({
                  ...x,
                  ids: x.ids.includes(r.id)
                    ? x.ids.filter((t) => t !== r.id)
                    : [...x.ids, r.id],
                })
              }
            />
          </label>
        ))}
      <Toggle
        label="Скрыть прочитанные"
        value={x.hide}
        set={(hide: boolean) => S({ ...x, hide })}
      />
      <button
        disabled={!x.title.trim()}
        className="primary"
        onClick={() => save()}
      >
        Сохранить
      </button>
      {!["all", "new"].includes(id) && (
        <button
          className="link danger"
          onClick={() => {
            confirmAction(
              "Удалить папку?",
              "Папка «" +
                x.title +
                "» исчезнет со всех устройств. Чаты сохранятся.",
              "Удалить",
              () => save(true),
            );
          }}
        >
          Удалить папку
        </button>
      )}
    </div>
  );
}
function CreateCollection({ select }: { select: (x: string) => void }) {
  const [name, N] = state("");
  const title = name.trim(),
    existing = c.settings.collections || [];
  const duplicate = existing.some(
    (x: string) => x.toLowerCase() === title.toLowerCase(),
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!title || duplicate) return;
        c.pref("collections", [...existing, title]);
        select(title);
        close();
      }}
    >
      <h2>Новая подборка</h2>
      <input
        aria-label="Название подборки"
        placeholder="Название"
        value={name}
        autoFocus
        maxLength={64}
        onChange={(e) => N(e.target.value)}
      />
      {duplicate && <p className="danger">Такое название уже есть</p>}
      <button type="submit" className="primary" disabled={!title || duplicate}>
        Создать
      </button>
    </form>
  );
}
function Collections({ value, select }: any) {
  return (
    <>
      <h2>Избранное</h2>
      {["", ...(c.settings.collections || [])].map((x) => (
        <RowBtn
          cls={x === value ? "selected" : ""}
          key={x}
          icon={Layers}
          end={c.inRoom(c.me).filter((m) => !x || m.collection === x).length}
          on={() => {
            select(x);
            close();
          }}
        >
          {x || "Все записи"}
        </RowBtn>
      ))}
      <RowBtn
        icon={Plus}
        cls="green"
        on={() => sheet(<CreateCollection select={select} />)}
      >
        Новая подборка
      </RowBtn>
    </>
  );
}

const cmd = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
function Shortcuts() {
  const entries = [
    ["Поиск чатов и людей", cmd + " K"],
    ["Новый чат", cmd + " J"],
    ["Новая группа", cmd + " Shift J"],
    ["Найти в переписке", cmd + " F"],
    ["Предыдущий и следующий чат", "Alt ↑ / ↓"],
    ["Редактировать последнее сообщение", "↑"],
    ["Ответить на последнее сообщение", cmd + " ↑"],
    ["Новый опрос", cmd + " Alt P"],
    ["Отправить", "Enter"],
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
          {x}
        </RowBtn>
      ))}
    </>
  );
}
function SettingsPage({ page, back }: { page: string; back: () => void }) {
  let p = c.settings,
    [name, N] = state(c.user(c.me).name),
    [recovery, Recover] = state(""),
    [about, A] = state(false);
  let toggle = (label: string, k: string, def = false) => (
    <Toggle
      label={label}
      value={p[k] ?? def}
      set={(v: boolean) => c.pref(k, v)}
    />
  );
  let photo = async (f: File) => {
    try {
      let im = await createImageBitmap(f),
        el = document.createElement("canvas");
      el.width = el.height = 192;
      let w = Math.min(im.width, im.height);
      el.getContext("2d")!.drawImage(
        im,
        (im.width - w) / 2,
        (im.height - w) / 2,
        w,
        w,
        0,
        0,
        192,
        192,
      );
      c.pref("avatar", el.toDataURL("image/jpeg", 0.8));
      im.close();
    } catch {
      say("Выберите JPEG или PNG");
    }
  };
  return (
    <div className="detail scroll">
      <h2>
        <Btn icon={ChevronLeft} label="Назад" on={back} />
        {prefs[+page][0]}
      </h2>
      {page === "0" && (
        <>
          <label className="row">
            <Avatar uid={c.me} size={72} />
            Выбрать фото
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => e.target.files?.[0] && photo(e.target.files[0])}
            />
          </label>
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
                "Черновики и очередь на этом устройстве будут удалены. Перед выходом с последнего устройства сохраните код в разделе «Устройства». Без кода потребуется личная проверка у организатора.",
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
          {toggle("Уведомления во вкладке", "notify", true)}
          <p>
            Действуют, пока открыта страница. При возвращении в чат загрузится
            пропущенная переписка.
          </p>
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
        <>
          <p>
            Чтобы привязать устройство, на нём выберите «У меня есть профиль» и
            введите свой ник. Сверьте код.
          </p>
          {c.me !== c.owner && (
            <>
              <p>
                Сохраните одноразовый код до выхода с последнего устройства. Новый код заменит старый. Без кода потребуется личная проверка у организатора.
              </p>
              <button
                className="secondary"
                onClick={async () => {
                  let d = await c.action("recovery");
                  if (d) Recover(d.recovery);
                }}
              >
                Получить код восстановления
              </button>
              {recovery && (
                <p>
                  <code>{recovery}</code>
                  <button className="link" onClick={() => copy(recovery)}>
                    Копировать код
                  </button>
                </p>
              )}
            </>
          )}
          {c.devices.map((d) => (
            <div key={d.id} className="row">
              <Laptop />
              <span>
                {d.label}
                <small>
                  {c.user(d.uid).name}
                  {d.id === c.device ? " · Это устройство" : ""}
                </small>
              </span>
              {!d.host && (
                <button
                  className="danger"
                  onClick={() => {
                    confirmAction(
                      "Завершить сессию?",
                      d.label + " · Для повторного входа потребуется другое устройство, сохранённый код или помощь организатора.",
                      "Выйти",
                      () =>
                        d.id === c.device
                          ? c.logout()
                          : c.action("revoke", { id: d.id }),
                    );
                  }}
                >
                  Выйти
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {page === "6" && (
        <>
          <p>Файлы хранятся на Mac организатора. До 50 МБ на файл.</p>
          <p>В очереди · {c.queue.length}</p>
          <button
            className="secondary"
            onClick={() => {
              confirmAction(
                "Удалить черновики?",
                "Очистятся все черновики на этом устройстве.",
                "Удалить",
                () => {
                  c.drafts = {};
                  c.cache();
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
            Mac организатора должен быть включён. Сверьте Wi-Fi, VLAN, VPN,
            изоляцию клиентов и брандмауэр. Закрепите IP в DHCP.
          </p>
        </>
      )}
      {page === "9" && <Shortcuts />}
      {page === "8" && (
        <div className="center about">
          <button onClick={() => A(!about)}>
            <Logo />
          </button>
          <h2>{about ? "Хрен с ним" : "ХСН · LAN 1.3"}</h2>
          <p>Остальное — хрен с ним.</p>
        </div>
      )}
    </div>
  );
}
function App() {
  useSyncExternalStore(subscribe, snapshot);
  let [i, I] = state(0),
    [page, P] = state(""),
    [modal, O] = state<ReactNode>(null),
    [collection, C] = state(""),
    [width, W] = state(328),
    [dark, T] = state(matchMedia("(prefers-color-scheme:dark)").matches);
  const anchor = ref<Element | null>(null);
  const [thread, selectThread] = state(0);
  const threadState = ref<{seq: number; room: string; restoreAt?: number}>({seq: 0, room: ""});
  const leaveThread = () => {
    selectThread(0);
    threadState.current = {seq: 0, room: ""};
  };
  const openThread = (seq: number, restoreAt?: number) => {
    if (!c.room || c.room === c.me || !seq) return;
    threadState.current = {seq, room: c.room, restoreAt};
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
  go = (id) => {
    leaveThread();
    if (!history.state?.xcn)
      history.pushState({ xcn: true, parent: 0 }, "", "");
    I(0);
    P("");
    c.show(id);
  };
  effect(() => {
    const pop = () => {
      O(null);
      if (threadState.current.seq && threadState.current.room === c.room) {
        threadState.current.seq = 0;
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
        const rooms = sorted(c.folders[0]),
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
  effect(() => {
    if (!c.me) {
      leaveThread();
      I(0);
      P("");
      O(null);
      C("");
    } else if (c.room && !c.chat(c.room)) {
      O(null);
    }
  }, [c.me, c.room, c.rooms]);
  let r = c.chat(c.room),
    active = !!r || !!page,
    q = c.tickets[0];
  return (
    <>
      {!c.me ? (
        <Login />
      ) : (
        <main
          className={active ? "active" : ""}
          style={{ "--width": width + "px" } as React.CSSProperties}
        >
          {c.status !== "В сети" && (
            <button className="notice" onClick={() => c.connect()}>
              {c.status} · Повторить
            </button>
          )}
          {q && (
            <div className="notice">
              {q.device} · {q.name} @{q.nick} · <b>{q.code}</b>
              <button onClick={() => c.action("approve", { id: q.id })}>
                Принять
              </button>
              <button onClick={() => c.action("deny", { id: q.id })}>
                Отказать
              </button>
            </div>
          )}
          <MediaStage />
          <div className="split">
            <aside>
              <div className="brand">
                <Logo />
                <Btn
                  icon={SquarePen}
                  label="Новый чат"
                  on={() => sheet(<NewChat />)}
                />
              </div>
              {i === 0 ? (
                <ChatList active={c.room} />
              ) : (
                <div className="scroll side">
                  {i === 1 ? (
                    <Collections value={collection} select={C} />
                  ) : i === 2 ? (
                    <Folders />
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
                key={r.id + ":" + thread}
                r={r}
                thread={thread}
                openThread={openThread}
                restoreAt={threadState.current.room === r.id ? threadState.current.restoreAt : undefined}
                collection={collection}
                selectCollection={C}
                back={back}
              />
            ) : i === 2 && page ? (
              <FolderEdit key={page} id={page} back={back} />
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
      {c.tip && (
        <div className="tip" role="status">
          {c.tip}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
