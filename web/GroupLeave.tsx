import {
  useState,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Check, Search } from "lucide-react";
import { client as c, subscribe, snapshot, type Room } from "./client";
import { GroupBadge } from "./GroupProfile";
import "./group-leave.css";

type Props = {
  initial: Room;
  portrait: (uid: string) => ReactNode;
  cancel: () => void;
  close: () => void;
};
export function GroupLeave({ initial, portrait, cancel, close }: Props) {
  useSyncExternalStore(subscribe, snapshot);
  const [base, setBase] = useState(initial.rosterVersion);
  const [chosen, choose] = useState("");
  const [search, filter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const group = c.leaveAPI ? c.chat(initial.id) : undefined;
  useEffect(() => {
    if (!group) close();
  }, [!!group]);
  // A rapid return to the group may arrive in the same sync as the exit.
  useEffect(() => {
    setBusy(false);
  }, [group?.rosterVersion]);
  if (!group) return null;
  const r = group;
  const stale = r.rosterVersion !== base;
  const others = r.people.filter((p) => p.uid !== c.me);
  const alone = others.length === 0;
  const transfer = !alone && !others.some((p) => p.role === "admin");
  const successor =
    !stale && transfer && others.some((p) => p.uid === chosen) ? chosen : "";
  const term = search.trim().toLocaleLowerCase().replace(/^@/, "");
  const ids = new Set(others.map((p) => p.uid));
  const members = c.users
    .filter(
      (u) =>
        ids.has(u.id) &&
        (!term || (u.name + " " + u.nick).toLocaleLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, "ru") || a.nick.localeCompare(b.nick),
    );
  function refresh() {
    setBase(r.rosterVersion);
    choose("");
    filter("");
    fail("");
  }
  async function leave() {
    if (busy || stale || alone || (transfer && !successor)) return;
    setBusy(true);
    fail("");
    try {
      await c.api("leaveGroup", {
        room: r.id,
        rosterVersion: base,
        successor: successor || undefined,
      });
      // Wait for the authoritative sync to dismiss this sheet. Never dismiss
      // another dialog when a late response arrives after Escape or Back.
    } catch (e: any) {
      fail(
        e.code
          ? e.message
          : "Сервер не ответил. Проверьте связь и повторите попытку.",
      );
      setBusy(false);
    } finally {
      void c.sync();
    }
  }
  return (
    <div className="leaveGroup">
      <div className="chatProfileHead">
        <GroupBadge room={r} size={44} />
        <div>
          <small>{c.title(r)}</small>
          <h2>
            {alone
              ? "В группе остались только вы"
              : transfer
                ? "Выберите администратора"
                : "Выйти из группы?"}
          </h2>
        </div>
      </div>
      <p>
        {alone
          ? "Можно добавить участника или перенести группу в архив."
          : "Чат исчезнет на всех ваших устройствах. История останется у участников. Вернуть вас сможет администратор."}
      </p>
      {stale && !alone ? (
        <p className="leaveIssue" role="alert">
          Состав группы изменился. Проверьте список участников.
        </p>
      ) : (
        transfer && (
          <>
            {others.length > 5 && (
              <label className="search">
                <Search size={17} />
                <input
                  type="search"
                  placeholder="Имя или ник"
                  aria-label="Найти участника"
                  value={search}
                  onChange={(e) => {
                    filter(e.target.value);
                    choose("");
                    fail("");
                  }}
                  disabled={busy}
                />
              </label>
            )}
            <div
              className="candidates scroll"
              role="group"
              aria-label="Новый администратор"
            >
              {members.map((u) => (
                <button
                  key={u.id}
                  className="row"
                  type="button"
                  aria-pressed={successor === u.id}
                  disabled={busy}
                  onClick={() => {
                    choose(u.id);
                    fail("");
                  }}
                >
                  {portrait(u.id)}
                  <span>
                    <strong>{u.name}</strong>
                    <small>@{u.nick}</small>
                  </span>
                  <i aria-hidden="true">
                    {u.id === successor && <Check size={15} strokeWidth={3} />}
                  </i>
                </button>
              ))}
              {!members.length && <p>Никого не нашли</p>}
            </div>
          </>
        )
      )}
      {!stale && error && (
        <p className="leaveIssue" role="alert">
          {error}
        </p>
      )}
      <div className="groupFooter">
        <button className="link" onClick={cancel} disabled={busy}>
          {alone ? "К группе" : "Отмена"}
        </button>
        {!alone &&
          (stale ? (
            <button className="primary" disabled={busy} onClick={refresh}>
              Обновить список
            </button>
          ) : (
            <button
              className="primary destructive leaveSubmit"
              disabled={busy || (transfer && !successor)}
              onClick={leave}
            >
              {busy
                ? "Выходим…"
                : transfer
                  ? "Передать права и выйти"
                  : "Выйти"}
            </button>
          ))}
      </div>
    </div>
  );
}
