import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDownToLine,
  ArrowUpRight,
  ChevronLeft,
  Crosshair,
  RotateCw,
} from "lucide-react";
import { client as c, type Msg } from "./client";
import type { SearchBookmark } from "./ConversationSearch";
import { useResultPosition } from "./resultPosition";
import "./messageJump.css";

export type JumpTarget = {
  seq: number;
  via:
    | "quote"
    | "search"
    | "thread"
    | "saved"
    | "chat"
    | "global"
    | "pending"
    | "later"
    | "pin"
    | "audio"
    | "link";
  thread?: number;
  phrase?: string;
  bookmark?: SearchBookmark;
};
type Trip = { first: JumpTarget; seq: number };
const toChat = (via?: JumpTarget["via"]) =>
  via === "pending" || via === "later" || via === "link" || via === "pin" || via === "audio";
type Page = {
  generation: number;
  seq: number;
  cursor: number;
  thread: number;
  messages: Msg[];
  older: boolean;
  newer: boolean;
};
let onBack: (() => void) | undefined;
export function backFromJump() {
  if (!onBack) return false;
  onBack();
  return true;
}

// A context window stays outside both c.messages and the normal page cursor.
// Returning to search keeps its query, filters, position, and existing draft.
export function useMessageJump(
  room: string,
  thread: number,
  arrival: JumpTarget | undefined,
  enterThread: (root: number, target: JumpTarget) => void,
  returnSaved: () => void,
  returnSearch: (bookmark: SearchBookmark) => void,
  returnToParent: () => void,
) {
  const [trip, setTrip] = useState<Trip | undefined>(() =>
    arrival && c.aroundAPI ? { first: arrival, seq: arrival.seq } : undefined,
  );
  const [page, setPage] = useState<Page>();
  const [failure, setFailure] = useState("");
  const [attempt, retry] = useState(0);
  const target = trip?.seq || 0;
  const generation = c.historyGeneration;
  const current =
    page?.seq === target && page.generation === generation ? page : undefined;
  const show = (first: JumpTarget) => {
    setPage(undefined);
    setFailure("");
    setTrip({ first, seq: first.seq });
  };
  // Choosing another sidebar result in the current chat keeps the composer
  // mounted, so it cannot rely on the initial state alone.
  const initial = useRef(arrival);
  useLayoutEffect(() => {
    if (arrival !== initial.current) {
      if (arrival && c.aroundAPI) show(arrival);
      initial.current = arrival;
    }
  }, [arrival]);
  const shift = (seq: number) => {
    if (!trip || !seq || seq === target) return;
    setFailure("");
    setTrip({ ...trip, seq });
  };
  const clear = () => {
    setTrip(undefined);
    setPage(undefined);
    setFailure("");
  };
  const dismiss = () => {
    if (trip?.first.via === "saved") returnSaved();
    else if (
      trip?.first.via === "global" ||
      (thread && toChat(trip?.first.via))
    )
      returnToParent();
    // A calendar jump may stay in this conversation. Only a redirect
    // into a thread unmounts and therefore has to restore the parent.
    else if (thread && trip?.first.bookmark) returnSearch(trip.first.bookmark);
    else clear();
  };
  const latest = useRef({ enterThread, dismiss });
  useLayoutEffect(() => {
    latest.current = { enterThread, dismiss };
  });
  const capture =
    !!trip &&
    !["thread", "chat", "global"].includes(trip.first.via) &&
    !(thread && toChat(trip.first.via));
  useLayoutEffect(() => {
    if (!capture) return;
    const parent = history.state;
    const close = () => {
      history.pushState(parent, "", "");
      latest.current.dismiss();
    };
    onBack = close;
    return () => {
      if (onBack === close) onBack = undefined;
    };
  }, [capture]);
  useEffect(() => {
    if (!trip) return;
    const controller = new AbortController();
    c.api("around", { room, seq: target }, controller.signal)
      .then((d) => {
        if (controller.signal.aborted) return;
        if (d.thread !== thread) {
          if (!thread && d.thread) {
            latest.current.enterThread(d.thread, {
              ...trip.first,
              seq: target,
              via: trip.first.via === "saved" ? "saved" : "thread",
            });
            clear();
            return;
          }
          throw Error("Сообщение в другой ветке");
        }
        setPage({ ...(d as Omit<Page, "generation">), generation });
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setFailure(
          cause instanceof Error
            ? cause.message
            : "Не удалось открыть сообщение",
        );
      });
    return () => controller.abort();
  }, [room, thread, trip, attempt, generation]);

  // Sync includes changed old rows as contextOnly. Apply only changes newer
  // than the snapshot; never insert a match into the live history by hand.
  const items = useMemo(() => {
    if (!current) return [];
    if (c.cursor <= current.cursor) return current.messages;
    const known = new Map(
      c.messages.filter((m) => m.room === room).map((m) => [m.seq, m]),
    );
    return current.messages
      .map((m) => known.get(m.seq) || m)
      .filter((m) => !m.deleted);
  }, [current, room, c.cursor]);
  const missing = current && !items.some((m) => m.seq === target);
  useResultPosition(current && !missing ? target : undefined, current);
  return {
    active: !!trip,
    first: trip?.first,
    target,
    items,
    older: !!current?.older,
    newer: !!current?.newer,
    fetching: !current && !failure,
    failure,
    missing,
    show,
    shift,
    clear,
    dismiss,
    retry: () => {
      setFailure("");
      retry((n) => n + 1);
    },
    highlighted: target === trip?.first.seq ? trip.first.phrase || "" : "",
  };
}

type Journey = ReturnType<typeof useMessageJump>;
export function JumpHeader({
  jump: j,
  latest,
}: {
  jump: Journey;
  latest: () => void;
}) {
  const via = j.first?.via;
  const back =
    via === "quote"
      ? "К ответу"
      : via === "search" || via === "global" || j.first?.bookmark
        ? "К результатам"
        : via === "saved"
          ? "В избранное"
          : toChat(via)
            ? "К чату"
            : via === "thread"
              ? "К ветке"
              : "В чат";
  const original = j.first?.seq || 0;
  const moved = j.target !== original;
  return (
    <div className="jumpHeader">
      <button onClick={j.dismiss}>
        <ChevronLeft size={16} />
        {back}
      </button>
      {(moved || j.missing) && (
        <button
          className="jumpRecenter"
          aria-label={j.missing && !moved ? "Сообщение удалено" : "К исходному"}
          title="К исходному"
          disabled={!!j.missing && !moved}
          onClick={() => j.shift(original)}
        >
          <Crosshair size={16} />
          <span>
            {j.missing && !moved ? "Сообщение удалено" : "К исходному"}
          </span>
        </button>
      )}
      <button
        title="К новым сообщениям"
        aria-label="К новым сообщениям"
        onClick={latest}
      >
        <ArrowDownToLine size={16} />
        <span>К новым</span>
      </button>
    </div>
  );
}
export function JumpEdge({
  jump: j,
  older,
}: {
  jump: Journey;
  older: boolean;
}) {
  if (!(older ? j.older : j.newer)) return null;
  const seq = older ? j.items[0]?.seq : j.items.at(-1)?.seq;
  if (!seq || seq === j.target) return null;
  return (
    <button className="more searchPage" onClick={() => j.shift(seq)}>
      {older ? "Раньше в переписке" : "Позже в переписке"}
    </button>
  );
}
export function JumpNotice({ jump: j }: { jump: Journey }) {
  if (!j.failure && !j.fetching && !j.missing) return null;
  return (
    <div className="findNotice" role="status">
      {j.failure ? (
        <>
          <span>{j.failure}</span>
          <button onClick={j.retry}>
            <RotateCw size={15} /> Попробовать снова
          </button>
        </>
      ) : j.fetching ? (
        "Открываем сообщение…"
      ) : (
        "Сообщение удалено"
      )}
    </div>
  );
}
export function ContextLink({
  saved = false,
  go,
}: {
  saved?: boolean;
  go: () => void;
}) {
  return (
    <button className="openContext" onClick={go}>
      <ArrowUpRight size={14} />
      {saved ? "Открыть оригинал" : "Показать в переписке"}
    </button>
  );
}
