import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, MessageCircle, Shield, UserMinus } from "lucide-react";
import { client as c, type Row } from "./client";

type Props = {
  room: string;
  member: Row;
  role: string;
  avatar: ReactNode;
  canManage: boolean;
  message: () => void;
};
export function GroupMember({
  room,
  member,
  role,
  avatar,
  canManage,
  message,
}: Props) {
  const [open, show] = useState(false),
    [removing, confirm] = useState(false),
    [pending, lock] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) area.current?.scrollIntoView({ block: "nearest" });
  }, [open, removing]);
  const setRole = async (next: string) => {
    if (pending || !canManage) return;
    lock(true);
    const ok = await c.action("member", {
      room,
      id: member.id,
      role: next,
      previous: role,
    });
    if (ok) show(false);
    else c.sync();
    lock(false);
  };
  return (
    <div className="groupMember" ref={area}>
      <div className="row">
        {avatar}
        <span>
          <strong>{member.name}</strong>
          <small>
            @{member.nick}
            {role === "admin" ? " · Админ" : ""}
          </small>
        </span>
        <button
          type="button"
          className="icon"
          title="Написать"
          aria-label={"Написать " + member.name}
          onClick={message}
        >
          <MessageCircle size={19} />
        </button>
        {canManage && (
          <button
            type="button"
            className="icon"
            aria-label={"Роль · " + member.name}
            title="Управление участником"
            aria-expanded={open}
            onClick={() => {
              confirm(false);
              show(!open);
            }}
          >
            <ChevronDown size={19} />
          </button>
        )}
      </div>
      {canManage && open && (
        <div
          className="groupRoleActions"
          role="group"
          aria-label={"Управление · " + member.name}
        >
          {removing ? (
            <>
              <div>
                Удалить из группы?
                <strong>
                  {member.name} · @{member.nick}
                </strong>
              </div>
              <button
                type="button"
                className="danger"
                disabled={pending}
                onClick={() => void setRole("remove")}
              >
                Удалить из группы
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => confirm(false)}
              >
                Отмена
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  void setRole(role === "admin" ? "member" : "admin")
                }
              >
                <Shield size={16} />
                {role === "admin"
                  ? "Снять права администратора"
                  : "Назначить администратором"}
              </button>
              {room !== "general" && (
                <button
                  type="button"
                  className="danger"
                  disabled={pending}
                  onClick={() => confirm(true)}
                >
                  <UserMinus size={16} />
                  Удалить из группы…
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
