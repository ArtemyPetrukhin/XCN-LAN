import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { QRCodeSVG } from "qrcode.react";
import { CheckCircle2, Copy, WifiOff, RefreshCw, Clock3 } from "lucide-react";
import { client as c, subscribe, snapshot } from "./client";
import { personalLink } from "./loginHint";
import { HostedInvites } from "./HostedAccess";
import "./invitation.css";

// Recheck the identity of a disconnected server without sharing the session.
// The invitation can still work during a WebSocket reconnect.
function useInvitationStatus() {
  useSyncExternalStore(subscribe, snapshot);
  const connected = c.connected;
  const node = c.node;
  const paused = c.pageSuspended || document.hidden;
  const [attempt, retry] = useState(0);
  const [checked, setChecked] = useState<{ node: string; ok: boolean }>();
  useEffect(() => {
    setChecked(undefined);
    if (connected || !node || paused) return;
    let active = true,
      next = 0,
      timeout = 0;
    let controller: AbortController | undefined;
    async function check() {
      // A pagehide can close a healthy socket during reload or a BFCache
      // transition. Starting a fetch here breaks WebKit navigation.
      if (
        !active ||
        c.connected ||
        c.pageSuspended ||
        document.hidden ||
        c.node !== node
      )
        return;
      controller = new AbortController();
      timeout = window.setTimeout(() => controller?.abort(), 2000);
      let ok = false;
      try {
        const response = await fetch("/health", {
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal: controller.signal,
        });
        const details = await response.json();
        ok = response.ok && details.version === 1 && details.node === node;
      } catch {
      } finally {
        clearTimeout(timeout);
      }
      if (!active || c.node !== node || c.connected) return;
      setChecked({ node, ok });
      next = window.setTimeout(check, 6000);
    }
    // Some browsers drop the WebSocket before they deliver pagehide.
    // Allow the outgoing page to finish navigating without a new probe.
    next = window.setTimeout(check, 150);
    return () => {
      active = false;
      controller?.abort();
      clearTimeout(timeout);
      clearTimeout(next);
    };
  }, [node, connected, paused, attempt]);
  const available =
    connected || (!!node && checked?.node === node && checked.ok);
  const loading = !available && !!node && checked?.node !== node;
  return { connected, available, loading, retry: () => retry((n) => n + 1) };
}

export function Invitation({
  copyLink,
  device = false,
}: {
  device?: boolean;
  copyLink: (value: string, done: () => void) => void;
}) {
  const { connected, available, loading, retry } = useInvitationStatus();
  const [own, select] = useState(device);
  const [prefill, allowPrefill] = useState(false);
  const nick = c.user(c.me).nick || "";
  const includeNick = own && prefill && nick;
  const link = own
    ? personalLink(location.origin, includeNick || "")
    : location.origin + "/";
  const [copied, setCopied] = useState<{ link: string }>();
  useEffect(() => {
    if (!copied) return;
    if (copied.link !== link) {
      setCopied(undefined);
      return;
    }
    const end = window.setTimeout(() => setCopied(undefined), 2300);
    return () => window.clearTimeout(end);
  }, [copied, link]);
  const first =
    own && connected ? c.tickets.find((t) => t.link && t.code) : undefined;
  // An expiry or an action on another device must never swap the code
  // underneath the approval button.
  const [checking, hold] = useState("");
  const changed = !!(own && connected && checking && first?.id !== checking);
  const request = changed ? undefined : first;
  const [result, finish] = useState("");
  const [busy, lock] = useState(false);
  useLayoutEffect(() => {
    if (!own) hold("");
    else if (!checking && first && !result) hold(first.id);
  }, [own, checking, first?.id, result]);
  async function decide(allow: boolean) {
    if (
      !request ||
      busy ||
      !c.connected ||
      c.tickets.find((t) => t.link && t.code)?.id !== request.id
    )
      return;
    lock(true);
    try {
      if (await c.action(allow ? "approve" : "deny", { id: request.id }))
        finish(allow ? "Привязка подтверждена" : "Запрос отклонён");
    } finally {
      lock(false);
    }
  }
  return (
    <div className="invitation">
      <h2>{own ? "Подключить устройство" : "Пригласить в пространство"}</h2>
      <div className="segment" role="group" aria-label="Назначение ссылки">
        <button
          type="button"
          aria-pressed={!own}
          disabled={busy}
          onClick={() => {
            allowPrefill(false);
            select(false);
            finish("");
          }}
        >
          Новый участник
        </button>
        <button
          type="button"
          aria-pressed={own}
          disabled={busy}
          onClick={() => {
            select(true);
            finish("");
          }}
        >
          Моё устройство
        </button>
      </div>
      {result || changed ? (
        <>
          {result ? (
            <CheckCircle2 className="green" size={36} />
          ) : (
            <Clock3 size={36} />
          )}
          <strong role="status">
            {result ||
              (busy ? "Отправляем ответ…" : "Запрос больше не активен")}
          </strong>
          {!result && !busy && (
            <span>
              Время вышло или на запрос уже ответили с другого устройства.
            </span>
          )}
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              hold("");
              finish("");
            }}
          >
            {first && first.id !== checking
              ? "Показать следующий запрос"
              : "Вернуться к подключению"}
          </button>
        </>
      ) : request ? (
        <>
          <strong>Сверьте код на обоих устройствах</strong>
          <b className="inviteCode">{request.code}</b>
          <span>
            {request.device} · @{request.nick}
          </span>
          <div className="invitationHint">
            <span>
              Если вы не запрашивали вход или коды отличаются, отклоните запрос.
            </span>
          </div>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void decide(true)}
          >
            Подтвердить привязку
          </button>
          <button
            type="button"
            className="denyLink"
            disabled={busy}
            onClick={() => void decide(false)}
          >
            Отклонить запрос
          </button>
        </>
      ) : c.hosted && c.me===c.owner && !own ? <HostedInvites copy={copyLink}/> : available ? (
        <>
          <QRCodeSVG
            className="qr"
            value={link}
            size={226}
            marginSize={5}
            level="M"
            aria-label="QR для входа"
            role="img"
          />
          <div className="invitationHint">
            {own && !!nick && (
              <label className="invitationPersonal">
                <input
                  type="checkbox"
                  checked={prefill}
                  onChange={(event) => allowPrefill(event.target.checked)}
                />
                <span>
                  Добавить <bdi>@{nick}</bdi> в QR и ссылку
                </span>
              </label>
            )}
            <span>
              {c.hosted ? (own ? (includeNick?"В ссылке виден ник. Сверьте коды на обоих устройствах.":"Откройте ссылку на втором устройстве, введите свой ник и сверьте коды.") : "Отправьте эту ссылку другу. Владелец чата получит заявку на вход.") : own
                ? includeNick
                  ? "Ник будет виден в ссылке. Откройте её в той же сети и сверьте коды."
                  : "На втором устройстве в той же сети откройте ссылку, введите свой ник и сверьте коды."
                : "В той же сети отсканируйте QR или откройте ссылку в браузере. Сверьте код с организатором."}
            </span>
          </div>
          <code dir="ltr">
            {includeNick ? (
              <>
                {location.origin}/#link/
                <wbr />
                <bdi>{nick}</bdi>
              </>
            ) : (
              link
            )}
          </code>
          <button
            type="button"
            className="primary"
            aria-label="Копировать ссылку"
            onClick={() => copyLink(link, () => setCopied({ link }))}
          >
            {copied?.link === link ? (
              <CheckCircle2 size={17} />
            ) : (
              <Copy size={17} />
            )}
            <span aria-live="polite">
              {copied?.link === link
                ? "Ссылка скопирована"
                : "Копировать ссылку"}
            </span>
          </button>
          {!connected && (
            <div className="invitationStatus" role="status">
              <CheckCircle2 size={15} />
              Ссылка работает. Чат переподключается
            </div>
          )}
        </>
      ) : loading ? (
        <div className="invitationStatus" role="status">
          Проверяем ссылку…
        </div>
      ) : (
        <>
          <WifiOff size={30} aria-hidden="true" />
          <div className="invitationHint" role="status">
            <strong>Не удалось проверить адрес</strong>
            <span>
              {c.hosted?"Проверьте подключение к интернету.":"Проверьте, запущен ли сервер на Mac и подключены ли оба устройства к одной сети."}
            </span>
          </div>
          <button type="button" className="secondary" onClick={retry}>
            <RefreshCw size={16} />
            Проверить ещё раз
          </button>
        </>
      )}
    </div>
  );
}
