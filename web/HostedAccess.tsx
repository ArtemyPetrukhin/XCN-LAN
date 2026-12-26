import { useEffect, useState, useSyncExternalStore } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowRight,
  Check,
  Clipboard,
  Fingerprint,
  Link2,
  ShieldCheck,
  Send,
  Share2,
  UserPlus,
  X,
} from "lucide-react";
import { client as c, type Row, say, snapshot, subscribe } from "./client";
import { canUseKey, createKey, shortDate } from "./HostedLogin";
type Copy = (link: string, done: () => void) => void;

function ShareLink({ url, copy }: { url: string; copy: Copy }) {
  const [copied, done] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => done(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="shareLink">
      <button
        type="button"
        className="primary"
        onClick={() => copy(url, () => done(true))}
      >
        {copied ? <Check size={17} /> : <Clipboard size={17} />}
        {copied ? "Скопировано" : "Копировать ссылку"}
      </button>
      {typeof navigator.share === "function" && (
        <button
          type="button"
          className="secondary shareNative"
          aria-label="Поделиться"
          onClick={async () => {
            try {
              await navigator.share({ title: c.space, url });
            } catch (e: any) {
              if (e.name !== "AbortError") say("Скопируйте ссылку вручную");
            }
          }}
        >
          <Share2 size={18} />
        </button>
      )}
    </div>
  );
}
function TicketRow({ q }: { q: Row }) {
  const [code, setCode] = useState(""),
    [busy, lock] = useState(false),
    [err, setErr] = useState("");
  const resolve = async (approve: boolean) => {
    if (busy || !c.connected || !c.tickets.some((t) => t.id === q.id)) return;
    lock(true);
    setErr("");
    try {
      await c.api(approve ? "approve" : "deny", { id: q.id, code });
      await c.sync();
      say(approve ? "Вход разрешён" : "Заявка отклонена");
    } catch (e: any) {
      setErr(e.message);
      void c.sync();
    } finally {
      lock(false);
    }
  };
  return (
    <section className="ticketRow">
      <strong>
        {q.assisted
          ? "Возврат доступа"
          : q.link
            ? "Моё устройство"
            : "Новый участник"}
      </strong>
      <div>
        <bdi>{q.name}</bdi> <bdi>@{q.nick}</bdi>
      </div>
      <small>
        {q.device} · до {shortDate(q.expires)}
      </small>
      {q.assisted ? (
        <>
          <p>
            Спросите код лично у владельца профиля. При входе отключатся его
            старые устройства и ключи.
          </p>
          <input
            aria-label="Код с устройства"
            inputMode="text"
            placeholder="Код из 6 знаков"
            autoComplete="off"
            spellCheck={false}
            maxLength={6}
            value={code}
            onChange={(e) =>
              setCode(e.target.value.toUpperCase().replace(/[^0-9A-F]/g, ""))
            }
          />
        </>
      ) : (
        <>
          <div className="compareCode">{q.code}</div>
          <p>
            {q.link
              ? "Подтвердите только свой запрос с таким же кодом. Это даст доступ ко всей вашей переписке."
              : "Сверьте код с другом. Принимайте только знакомых."}
          </p>
        </>
      )}
      {err && (
        <p className="accessError" role="alert">
          {err}
        </p>
      )}
      <div className="accessActions">
        <button
          type="button"
          className="secondary"
          disabled={busy || !c.connected}
          onClick={() => resolve(false)}
        >
          Отклонить
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !c.connected || (q.assisted && code.length !== 6)}
          onClick={() => resolve(true)}
        >
          {q.assisted ? "Вернуть доступ" : "Принять"}
        </button>
      </div>
    </section>
  );
}
export function AccessQueue({ close }: { close: () => void }) {
  useSyncExternalStore(subscribe, snapshot);
  return (
    <div className="accessQueue">
      <h2>Заявки на вход</h2>
      {c.tickets.length ? (
        c.tickets.map((q) => <TicketRow key={q.id} q={q} />)
      ) : (
        <>
          <p role="status">Все заявки рассмотрены</p>
          <button className="primary" onClick={close}>
            Готово
          </button>
        </>
      )}
    </div>
  );
}
export function HostedInvites({ copy }: { copy: Copy }) {
  const [fresh, setFresh] = useState<Row>(),
    [label, setLabel] = useState(""),
    [busy, lock] = useState(false);
  const [visible, show] = useState(false),
    [revoke, ask] = useState(""),
    [issued, mark] = useState(false);
  const [stamp, tick] = useState(Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => tick(Date.now() / 1000), 15000);
    return () => clearInterval(t);
  }, []);
  const active = c.invites.filter((i) => i.expires > stamp);
  const syncHasURL = fresh && active.some((i) => i.id === fresh.id);
  useEffect(() => {
    if (syncHasURL) mark(true);
    else if (fresh && (issued || fresh.expires <= stamp)) {
      setFresh(undefined);
      mark(false);
      show(false);
    }
  }, [syncHasURL, issued, stamp, fresh]);
  const create = async () => {
    if (busy) return;
    lock(true);
    const result = await c.action("createInvite", { label });
    if (result) {
      setFresh(result);
      mark(false);
      setLabel("");
      show(false);
    }
    lock(false);
  };
  const cancel = async (id: string) => {
    if (id !== revoke) {
      ask(id);
      return;
    }
    lock(true);
    if (await c.action("revokeInvite", { id })) {
      if (fresh?.id === id) setFresh(undefined);
      ask("");
      say("Ссылка отозвана");
    }
    lock(false);
  };
  const url = fresh ? location.origin + "/#invite/" + fresh.invite : "";
  return (
    <div className="hostInvitations">
      <section className="accessCard">
        <div className="accessTitle">
          <UserPlus size={19} />
          <strong>Без ожидания</strong>
        </div>
        {fresh ? (
          <>
            <p>
              Один человек сможет войти до {shortDate(fresh.expires)}.
              Скопируйте ссылку до закрытия этого окна.
            </p>
            <ShareLink key={fresh.id} url={url} copy={copy} />
            <div className="accessLinks">
              <button type="button" onClick={() => show(!visible)}>
                {visible ? "Скрыть QR" : "Показать QR"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFresh(undefined);
                  show(false);
                  mark(false);
                }}
              >
                Ещё приглашение
              </button>
            </div>
            {visible && (
              <QRCodeSVG
                className="qr"
                value={url}
                size={205}
                marginSize={5}
                level="M"
                aria-label="Одноразовый QR"
                role="img"
              />
            )}
          </>
        ) : (
          <>
            <p>
              На одного друга, на 24 часа. Ссылку можно отозвать, пока ей не
              воспользовались.
            </p>
            <input
              aria-label="Кому приглашение"
              type="text"
              placeholder="Для кого (необязательно)"
              value={label}
              maxLength={40}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button
              className="primary"
              type="button"
              disabled={busy || !c.connected}
              onClick={create}
            >
              <Link2 size={17} />
              Создать разовую ссылку
            </button>
          </>
        )}
      </section>
      <section className="accessCard">
        <div className="accessTitle">
          <ShieldCheck size={19} />
          <strong>С одобрением</strong>
        </div>
        <p>
          Одну ссылку можно отправить всей компании. Каждую заявку вы
          рассмотрите отдельно.
        </p>
        <button
          className="secondary"
          type="button"
          onClick={() =>
            copy(location.origin + "/", () =>
              say("Ссылка для заявок скопирована"),
            )
          }
        >
          <Send size={16} />
          Скопировать общую ссылку
        </button>
      </section>
      {active.length > 0 && (
        <div className="activeInvitations">
          <strong>Действуют · {active.length}</strong>
          {active.map((i) => (
            <div key={i.id} className="accessRecord">
              <span>
                <bdi>{i.label}</bdi>
                <small>До {shortDate(i.expires)}</small>
              </span>
              <button
                className="revoke"
                type="button"
                disabled={busy}
                onClick={() => cancel(i.id)}
              >
                {revoke === i.id ? "Отозвать?" : "Отозвать"}
              </button>
              {revoke === i.id && (
                <button
                  type="button"
                  aria-label="Отмена"
                  onClick={() => ask("")}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
export function KeyHint() {
  const key = "xcn:keyHint:" + c.key;
  const [hidden, hide] = useState(() => {
    try {
      return !!localStorage.getItem(key);
    } catch {
      return false;
    }
  });
  const [busy, lock] = useState(false);
  if (c.passkeys.length || hidden || !canUseKey() || !c.connected) return null;
  return (
    <div className="notice keyHint">
      <button
        className="offerKey"
        disabled={busy}
        onClick={async () => {
          lock(true);
          try {
            await createKey();
            say("Ключ сохранён");
          } catch {
            say("Ключ не сохранён. Добавить его можно в разделе «Устройства».");
          } finally {
            lock(false);
          }
        }}
      >
        <Fingerprint size={18} />
        {busy ? "Подтвердите вход" : "Сохранить ключ для входа без заявок"}
        <ArrowRight size={15} />
      </button>
      <button
        type="button"
        aria-label="Скрыть подсказку о ключе"
        onClick={() => {
          hide(true);
          try {
            localStorage.setItem(key, "1");
          } catch {}
        }}
      >
        <X size={15} />
      </button>
    </div>
  );
}
