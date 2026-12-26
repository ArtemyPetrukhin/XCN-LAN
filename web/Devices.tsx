import {
  type ReactNode,
  useState,
  useSyncExternalStore,
  useEffect,
  useRef,
} from "react";
import {
  ArrowRight,
  Copy,
  KeyRound,
  Laptop,
  LogOut,
  Monitor,
  Network,
  Pencil,
  Power,
  QrCode,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { client as c, say, subscribe, snapshot, type Row } from "./client";
import {KeySettings} from "./HostedLogin";
import "./devices.css";

type Props = {
  invite: () => void;
  open: (view: ReactNode) => void;
  close: () => void;
  confirm: (
    title: string,
    detail: string,
    actionLabel: string,
    run: () => void,
    destructive?: boolean,
  ) => void;
  copy: (value: string) => void;
};
const deviceType = (d: Row) =>
  String(d.label || "Браузер").replace(
    /^(Привязка|Восстановление|Возврат доступа) · /,
    "",
  );
function title(d: Row) {
  return d.alias || deviceType(d);
}
function detail(d: Row) {
  const duplicates = c.devices.some(
    (item) =>
      item.id !== d.id && item.uid === d.uid && title(item) === title(d),
  );
  const numbered = duplicates ? " · № " + d.id.slice(-5).toUpperCase() : "";
  return title(d) + numbered;
}
function icon(d: Row) {
  const label = deviceType(d);
  if (d.host) return Network;
  if (/iPad/.test(label)) return Tablet;
  if (/Android|iPhone/.test(label)) return Smartphone;
  if (/Windows|Linux|ChromeOS/.test(label)) return Monitor;
  return Laptop;
}

function Rename({ device, close }: { device: Row; close: () => void }) {
  useSyncExternalStore(subscribe, snapshot);
  const [value, setValue] = useState<string>(device.alias || "");
  const [busy, lock] = useState(false);
  const current = c.devices.find((d) => d.id === device.id && d.uid === c.me);
  const changed = current && (current.alias || "") !== (device.alias || "");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const name = value.trim();
  const length = Array.from(name).length;
  const invalid = length > 40 || (!name && !device.alias);
  const save = async (next: string) => {
    if (!current || busy || changed || Array.from(next).length > 40) return;
    lock(true);
    try {
      if (
        await c.action("deviceName", {
          id: device.id,
          name: next,
          previous: device.alias || "",
        })
      ) {
        if (active.current) close();
      }
    } finally {
      if (active.current) lock(false);
    }
  };
  return (
    <form
      className="deviceEditor"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid) void save(name);
      }}
    >
      <h2>Название устройства</h2>
      {!current ? (
        <p role="status">Сеанс уже завершён.</p>
      ) : changed ? (
        <p role="status">
          Название изменилось на другом устройстве. Откройте его заново.
        </p>
      ) : (
        <>
          <p>{deviceType(device)}. Подпись видна только вам.</p>
          <input
            aria-label="Название устройства"
            placeholder="Например, Рабочий ноутбук"
            autoFocus
            maxLength={80}
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={length > 40}
            disabled={busy}
          />
          <div className="deviceEditorHints">
            {device.alias ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void save("")}
              >
                Убрать подпись
              </button>
            ) : (
              <span />
            )}
            <small className={length > 40 ? "danger" : ""}>{length} / 40</small>
          </div>
          <button
            type="submit"
            className="primary"
            disabled={busy || invalid || name === device.alias}
          >
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
        </>
      )}
      <button type="button" className="link" onClick={close}>
        {!current || changed ? "Готово" : "Отмена"}
      </button>
    </form>
  );
}

const expires = (item: Row) =>
  new Date(item.expires * 1000).toLocaleDateString("ru", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

function DeviceRow({ device: d, actions }: { device: Row; actions: Props }) {
  const current = d.id === c.device;
  const mine = d.uid === c.me;
  const Icon = icon(d);
  const label = detail(d);
  const ownName = mine ? "" : c.user(d.uid).name + " · ";
  const active = mine && c.connected && typeof d.online === "boolean";
  const online = current ? c.connected : d.online;
  const removable = !d.host;
  const exit = () => {
    const subject = ownName + label;
    actions.confirm(
      current ? "Выйти на этом устройстве?" : "Отключить устройство?",
      subject +
        ". " +
        (current
          ? "Локальные черновики, очередь и незавершённые загрузки будут удалены. Для повторного входа потребуется другое устройство, код восстановления или помощь организатора."
          : "Все вкладки этого сеанса выйдут из ХСН. Для нового входа понадобится подтверждение."),
      current ? "Выйти" : "Отключить",
      () => (current ? c.logout() : c.action("revoke", { id: d.id })),
    );
  };
  return (
    <div className={"deviceRow" + (current ? " isCurrent" : "")}>
      <div className="deviceGlyph">
        <Icon size={20} strokeWidth={1.8} />
      </div>
      <div className="deviceText">
        <strong>
          {title(d)}
          {label !== title(d) && <small>№ {d.id.slice(-5).toUpperCase()}</small>}
        </strong>
        {!mine && (
          <span>
            {c.user(d.uid).name} · @{c.user(d.uid).nick}
          </span>
        )}
        {d.alias && <span>{deviceType(d)}</span>}
        <div className="deviceMeta">
          {active && (
            <span className={online ? "connected" : ""}>
              {online ? "В сети" : "Не в сети"}
            </span>
          )}
          {!d.host && d.expires > 0 && <span>До {expires(d)}</span>}
        </div>
      </div>
      <div className="deviceControls">
        {mine && removable && !!c.deviceAPI && (
          <button
            type="button"
            aria-label={"Изменить название · " + label}
            title="Изменить название"
            onClick={() =>
              actions.open(<Rename device={d} close={actions.close} />)
            }
          >
            <Pencil size={16} />
          </button>
        )}
        {removable && (
          <button
            type="button"
            className="deviceEnd"
            title={current ? "Выйти" : "Отключить"}
            aria-label={
              (current ? "Выйти" : "Отключить") + " · " + ownName + label
            }
            onClick={exit}
          >
            {current ? <LogOut size={17} /> : <Power size={17} />}
          </button>
        )}
      </div>
    </div>
  );
}

function Recovery({ actions }: { actions: Props }) {
  const [code, set] = useState("");
  const [pending, lock] = useState(false);
  async function issue() {
    if (pending) return;
    const profile = c.key,
      session = c.device;
    lock(true);
    try {
      const result = await c.action("recovery");
      if (result && profile === c.key && session === c.device)
        set(result.recovery);
    } finally {
      lock(false);
    }
  }
  return (
    <section className="deviceRecovery">
      <h3>Если потеряете доступ</h3>
      <p>
        Сохраните одноразовый код на случай, если выйдете на всех устройствах.
        Новый код заменяет предыдущий.
      </p>
      {code ? (
        <div className="recoveryReceipt">
          <code>{code}</code>
          <button type="button" onClick={() => actions.copy(code)}>
            <Copy size={16} />
            Копировать код
          </button>
          <button type="button" aria-label="Скрыть код" onClick={() => set("")}>
            <X size={17} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="deviceAction"
          disabled={pending}
          onClick={() =>
            actions.confirm(
              "Создать код восстановления?",
              "Предыдущий код перестанет действовать. Сохраните новый код в месте, доступном только вам.",
              "Создать код",
              () => void issue(),
              false,
            )
          }
        >
          <KeyRound size={18} />
          Получить код восстановления
        </button>
      )}
    </section>
  );
}

export function Devices(actions: Props) {
  const [query, filter] = useState("");
  const mine = c.devices.filter((d) => d.uid === c.me);
  const current = mine.filter((d) => d.id === c.device);
  const rest = mine.filter((d) => d.id !== c.device);
  const removable = rest.filter((d) => !d.host);
  const members = c.devices.filter((d) => d.uid !== c.me);
  const matches = members.filter((d) => {
    const u = c.user(d.uid);
    return (u.name + " @" + u.nick + " " + deviceType(d))
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  const rows = (items: Row[]) => (
    <div className="deviceGroup">
      {items.map((d) => (
        <DeviceRow device={d} actions={actions} key={d.id} />
      ))}
    </div>
  );
  const endOthers = () => {
    const ids = removable.map((d) => d.id);
    actions.confirm(
      "Завершить другие сеансы?",
      "Отключатся ваши устройства (" +
        ids.length +
        (c.hosted ? "). Этот сеанс и ключи входа останутся активными. Ожидающие запросы привязки будут отменены." : "). Текущий сеанс и Mac с сервером останутся в сети. Ожидающие запросы привязки нужно будет отправить заново."),
      "Отключить",
      async () => {
        const result = await c.action("revokeOthers", { ids });
        if (result) say("Другие сеансы завершены");
      },
    );
  };
  return (
    <div className="deviceList">
      <button type="button" className="deviceConnect" onClick={actions.invite}>
        <span>
          <QrCode size={23} />
        </span>
        <strong>Подключить устройство</strong>
        <ArrowRight size={17} />
      </button>
      <p>Отсканируйте QR-код на втором устройстве и сверьте коды.</p>
      {c.hosted&&<KeySettings confirm={actions.confirm}/>}
      <h3>Это устройство</h3>
      {rows(current)}
      {!!rest.length && (
        <>
          <h3>
            Другие устройства <small>{rest.length}</small>
          </h3>
          {rows(rest)}
          {!!c.deviceAPI && removable.length > 0 && (
            <button
              type="button"
              className="deviceAction deviceDanger"
              onClick={endOthers}
            >
              <LogOut size={17} />
              Завершить другие сеансы
            </button>
          )}
        </>
      )}
      {c.me !== c.owner && <Recovery actions={actions} />}
      {!!members.length && (
        <section>
          <h3>
            Устройства участников <small>{members.length}</small>
          </h3>
          {(members.length > 5 || query) && (
            <input
              type="search"
              placeholder="Имя или @ник"
              aria-label="Найти устройство участника"
              value={query}
              onChange={(e) => filter(e.target.value)}
            />
          )}
          {matches.length ? rows(matches) : <p>Нет подходящих устройств</p>}
        </section>
      )}
    </div>
  );
}
