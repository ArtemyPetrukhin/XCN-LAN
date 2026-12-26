import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  AtSign,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { client as c, type Row, say, uuid } from "./client";
import { LiveWallpaper } from "./LiveWallpaper";
import { JoinChallenge } from "./JoinChallenge";
import {
  currentEntry,
  captureEntry,
  forgetEntry,
  savedRequest,
  keepRequest,
  forgetRequest,
} from "./entryLinks";
import { loginHint } from "./loginHint";
import "./hosted.css";

export function canUseKey() {
  return isSecureContext && browserSupportsWebAuthn();
}
function keyFailure(e: any) {
  if (
    e?.name === "InvalidStateError" ||
    e?.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED"
  )
    return "Ключ для этого профиля уже сохранён.";
  if (typeof e?.code === "number" && e.code >= 400) return String(e.message);
  return "Не удалось подтвердить ключ. Попробуйте ещё раз или выберите другой способ.";
}
export async function createKey() {
  const req = await c.api("registerKey");
  const credential = await startRegistration({
    optionsJSON: req.options.publicKey,
  });
  await c.api("finishKey", { key: req.key, credential });
  await c.sync();
}
async function signWithKey() {
  const req = await c.api("keyLogin");
  const credential = await startAuthentication({
    optionsJSON: req.options.publicKey,
  });
  await c.api("verifyKey", { key: req.key, credential });
  await c.connect();
}

type Mode = "new" | "link" | "recovery" | "assisted";
export function HostedLogin({ logo }: { logo: ReactNode }) {
  const [entry, setEntry] = useState(currentEntry);
  const [mode, select] = useState<Mode>(() =>
    !entry &&
    (location.hash.startsWith("#link") || location.hash.startsWith("#m/"))
      ? "link"
      : "new",
  );
  const [name, setName] = useState(""),
    [nick, setNick] = useState(() => loginHint(location.hash));
  const [recovery, setCode] = useState("");
  const [ticket, setTicket] = useState<Row | undefined>(() =>
    entry || mode !== "new" ? undefined : savedRequest(c.node),
  );
  const [busy, setBusy] = useState(false),
    [error, warn] = useState("");
  const owner = entry?.kind === "owner",
    invited = entry?.kind === "invite",
    fresh = mode === "new";
  const change = (to: Mode) => {
    select(to);
    setCode("");
    warn("");
    if (to !== "new") {
      forgetEntry();
      setEntry(undefined);
    }
  };
  useEffect(() => {
    const open = () => {
      const next = captureEntry();
      if (busy || ticket) return;
      if (next) {
        change("new");
        setEntry(next);
        setNick("");
        setName("");
        return;
      }
      if (
        location.hash.startsWith("#link") ||
        location.hash.startsWith("#m/")
      ) {
        change("link");
        setNick(loginHint(location.hash));
      }
    };
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [busy, ticket]);
  const keyLogin = async () => {
    if (busy) return;
    setBusy(true);
    warn("");
    try {
      await signWithKey();
    } catch (e) {
      warn(keyFailure(e));
    } finally {
      setBusy(false);
    }
  };
  const title = owner
    ? "Ваше пространство"
    : invited
      ? "Вас пригласили"
      : fresh
        ? c.space
        : mode === "recovery"
          ? "Код восстановления"
          : mode === "assisted"
            ? "Вернуть доступ"
            : "С возвращением";
  const help = owner
    ? "Создайте свой профиль. Здесь вы сможете приглашать друзей и принимать заявки."
    : invited
      ? "Выберите имя и ник. Эта ссылка даёт вход одному человеку без ожидания."
      : fresh
        ? "Чтобы войти в закрытый чат, отправьте заявку владельцу."
        : mode === "recovery"
          ? "Введите сохранённый код. Он действует один раз, когда все прежние сеансы закрыты."
          : mode === "assisted"
            ? "Владелец проверит ваш код. После входа прежние сеансы и ключи будут отозваны."
            : "Подтвердите вход ключом или сверьте код на устройстве, где уже открыт чат.";
  return (
    <div className="login hostedLogin">
      <LiveWallpaper
        fx={{ kind: "aurora", speed: 0.7, amount: 4, interact: true }}
      />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || ticket) return;
          warn("");
          setBusy(true);
          try {
            const q = await c.api("join", {
              name,
              nick,
              link: !fresh,
              assisted: mode === "assisted",
              recovery: mode === "recovery" ? recovery.trim() : "",
              ...(owner
                ? { ownerKey: entry?.secret }
                : invited
                  ? { invite: entry?.secret }
                  : {}),
            });
            q.attempt = (uuid() + uuid()).replaceAll("-", "");
            q.saved = keepRequest(c.node, q);
            forgetEntry();
            setEntry(undefined);
            setCode("");
            setTicket(q);
          } catch (e: any) {
            if (e.code === 410) {
              forgetEntry();
              setEntry(undefined);
            }
            warn(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {logo}
        <div className="accessBadge">
          {invited || owner ? (
            <ShieldCheck size={15} />
          ) : (
            <LockKeyhole size={14} />
          )}
          {owner
            ? "Вход владельца"
            : invited
              ? "Личная ссылка"
              : ticket?.durable
                ? "Ждём ответа"
                : "Только для своих"}
        </div>
        {ticket ? (
          <>
            <h1>
              {ticket.auto
                ? "Входим в чат"
                : ticket.durable
                  ? "Заявка отправлена"
                  : ticket.assisted
                    ? "Назовите код владельцу"
                    : "Сверьте код"}
            </h1>
            <JoinChallenge
              key={ticket.key}
              ticket={ticket}
              link={!fresh}
              personal={mode === "link"}
              back={() => {
                forgetRequest(c.node, ticket.key);
                setTicket(undefined);
              }}
            />
          </>
        ) : (
          <>
            <h1>{title}</h1>
            <p className="accessHelp">{help}</p>
            {!fresh && mode === "link" && canUseKey() && (
              <>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={keyLogin}
                >
                  <Fingerprint size={20} />
                  Войти с ключом
                </button>
                <div className="or">или по нику</div>
              </>
            )}
            {fresh && (
              <label>
                <UserRound aria-hidden size={19} />
                <input
                  aria-label="Имя"
                  autoComplete="given-name"
                  autoCapitalize="words"
                  placeholder="Имя"
                  maxLength={48}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={busy}
                  required
                />
              </label>
            )}
            <label>
              <AtSign aria-hidden size={19} />
              <input
                aria-label="Ник"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Ник"
                maxLength={33}
                value={nick}
                onChange={(e) => setNick(e.target.value)}
                disabled={busy}
                required
              />
            </label>
            {mode === "recovery" && (
              <label>
                <KeyRound size={19} />
                <input
                  aria-label="Код восстановления"
                  autoCapitalize="none"
                  autoComplete="off"
                  type="password"
                  placeholder="Код восстановления"
                  value={recovery}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={busy}
                  required
                />
              </label>
            )}
            {error && (
              <div className="accessError" role="alert">
                {error}
              </div>
            )}
            <button
              className={
                mode === "link" && canUseKey() ? "secondary" : "primary"
              }
              type="submit"
              disabled={busy}
            >
              {busy
                ? "Проверяем…"
                : owner
                  ? "Создать профиль владельца"
                  : invited
                    ? "Войти по приглашению"
                    : fresh
                      ? "Отправить заявку"
                      : mode === "link"
                        ? "Подтвердить на другом устройстве"
                        : mode === "recovery"
                          ? "Войти по коду"
                          : "Запросить восстановление"}
              <ArrowRight size={18} />
            </button>
            {!fresh && mode === "link" && (
              <div className="accessLinks">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => change("recovery")}
                >
                  Есть код
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => change("assisted")}
                >
                  Нет доступа
                </button>
              </div>
            )}
            <button
              className="link switchMethod"
              type="button"
              disabled={busy}
              onClick={() =>
                change(fresh ? "link" : mode === "link" ? "new" : "link")
              }
            >
              {fresh
                ? "У меня есть профиль"
                : mode === "link"
                  ? "Новый участник"
                  : "Вернуться ко входу"}
            </button>
          </>
        )}
        <span className="accessMotto">Свои рядом. Остальное — хрен с ним.</span>
      </form>
    </div>
  );
}

type Confirm = (
  title: string,
  detail: string,
  action: string,
  run: () => void,
  destructive?: boolean,
) => void;
export function KeySettings({ confirm }: { confirm: Confirm }) {
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await createKey();
      say("Ключ сохранён. Теперь можно входить без заявки.");
    } catch (e) {
      say(keyFailure(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="keySettings">
      <h3>
        Ключи входа <small>{c.passkeys.length || ""}</small>
      </h3>
      <p>
        Для повторного входа достаточно разблокировать устройство.
        Биометрические данные остаются на нём.
      </p>
      {c.passkeys.map((k) => (
        <div className="accessRecord" key={k.id}>
          <KeyRound size={17} />
          <span>
            {k.label}
            <small>Добавлен {shortDate(k.created)}</small>
          </span>
          <button
            type="button"
            aria-label={"Отозвать ключ " + k.label}
            onClick={() =>
              confirm(
                "Отозвать ключ?",
                "Войти с этим ключом больше не получится. Уже открытые сеансы продолжат работать.",
                "Отозвать",
                () => void c.action("deleteKey", { id: k.id }),
              )
            }
          >
            <X size={17} />
          </button>
        </div>
      ))}
      {canUseKey() ? (
        <button
          className="deviceAction"
          type="button"
          disabled={busy || !c.connected}
          onClick={add}
        >
          <Fingerprint size={19} />
          {busy ? "Подтвердите на устройстве…" : "Добавить ключ входа"}
        </button>
      ) : (
        <p>Добавление ключа недоступно в этом браузере.</p>
      )}
    </section>
  );
}
export const shortDate = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("ru", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
