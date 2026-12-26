import { stamp } from "./chatTime";
import React, { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { client as c, type Msg } from "./client";
import {
  localAddress,
  messageReference,
  MessageReference,
  selectMessage,
} from "./MessageLinks";
import { DocumentReader } from "./DocumentReader";
import { resolvedMentions } from "./mentions";
import "./reading.css";

export function needsReading(text: string) {
  if (!text) return false;
  if (text.length > 420) return true;
  let lines = 1;
  for (const _ of text.matchAll(/\r\n?|[\n\u2028\u2029]/g))
    if (++lines > 8) return true;
  return false;
}
type Inline = { start: number; end: number; uid?: string; url?: string };
// Parse against the full text. A shortened URL must never change its target
// and a clipped word must never become a different person's mention.
function tokens(item: Msg) {
  const text = item.text || "";
  const links: Inline[] = [];
  let pos = 0;
  function mentions(end: number) {
    for (const match of resolvedMentions(text.slice(pos, end), item.mentions)) {
      links.push({
        start: pos + match.start,
        end: pos + match.end,
        uid: match.uid,
      });
    }
  }
  for (const link of text.matchAll(/https?:\/\/[^\s]+/gi)) {
    mentions(link.index!);
    // End punctuation is part of the surrounding sentence, outside the
    // numeric id. Keep it as selectable text in both reading surfaces.
    const url = localAddress(link[0])
      ? link[0].replace(/[.,!?;:»”’…)}\]]+$/u, "")
      : link[0];
    pos = link.index! + url.length;
    links.push({ start: link.index!, end: pos, url });
  }
  mentions(text.length);
  return links;
}

type Excerpt = {
  first: number;
  last: number;
  focus: number;
  length: number;
  initial: string;
};
const graphemes =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("ru", { granularity: "grapheme" })
    : null;
function edge(text: string, offset: number, atEnd: boolean) {
  if (offset <= 0 || offset >= text.length) return offset;
  const segment = graphemes?.segment(text).containing(offset);
  if (segment)
    return (
      segment.index +
      (atEnd && segment.index !== offset ? segment.segment.length : 0)
    );
  if (/[\ud800-\udbff]/.test(text[offset - 1]))
    return offset + (atEnd ? 1 : -1);
  return offset;
}
export function rootPreview(text: string) {
  const part = text.slice(0, edge(text, Math.min(90, text.length), false));
  return part
    .split(/\r\n?|[\n\u2028\u2029]/)
    .slice(0, 3)
    .join("\n")
    .trimEnd();
}
function excerpt(
  text: string,
  query: string,
  links: Inline[],
  size: number,
): Excerpt {
  const search = query.trim().slice(0, 256);
  const match = search
    ? new RegExp(search.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&"), "iu").exec(
        text,
      )
    : null;
  let focus = match?.index ?? -1,
    length = match?.[0].length ?? 0;
  const whole = {
    first: 0,
    last: text.length,
    focus,
    length,
    initial: match?.[0] ?? "",
  };
  if (!needsReading(text)) return whole;
  const mention = links.find((x) => x.uid === c.me);
  const anchor = focus >= 0 ? focus : (mention?.start ?? 0);
  const aim = focus >= 0 ? focus + length : (mention?.end ?? 0);
  const budget = Math.min(280, Math.max(142, Math.floor((226 * 15) / size)));
  let first = Math.max(0, anchor - Math.floor(budget * 0.34));
  // Keep the result and a couple of neighbouring lines in the excerpt.
  let breaks = 0;
  for (let i = anchor - 1; i >= first; i--) {
    if (
      text[i] === "\n" ||
      text[i] === "\u2028" ||
      text[i] === "\u2029" ||
      (text[i] === "\r" && text[i + 1] !== "\n")
    ) {
      if (++breaks > 2) {
        first = i + 1;
        break;
      }
    }
  }
  if (first > 0) {
    const word = text.slice(first, Math.min(first + 29, anchor)).search(/\s/);
    if (word >= 0) first += word + 1;
  }
  first = edge(text, first, false);
  let last = Math.min(text.length, Math.max(first + budget, aim));
  breaks = 0;
  for (const m of text.slice(first, last).matchAll(/\r\n?|[\n\u2028\u2029]/g)) {
    if (++breaks > 5 && first + m.index! >= aim) {
      last = first + m.index!;
      break;
    }
  }
  if (last < text.length && !/\s/.test(text[last])) {
    const tail = text.slice(first, last).match(/\s[^\s]{0,28}$/u);
    if (tail && last - tail[0].length >= aim && last - tail[0].length > first)
      last -= tail[0].length;
  }
  last = edge(text, last, true);
  while (first < anchor && /\s/.test(text[first])) first++;
  while (last > first + 1 && last > aim && /\s/.test(text[last - 1])) last--;
  return {
    first,
    last,
    focus,
    length,
    initial:
      match?.[0] ?? (mention ? text.slice(mention.start, mention.end) : ""),
  };
}

function styled(
  text: string,
  links: Inline[],
  open: (id: string) => void,
  follow: (url: string) => void,
  { first, last, focus, length }: Omit<Excerpt, "initial">,
) {
  const nodes: React.ReactNode[] = [];
  let offset = first;
  const draw = (left: number, right: number) => {
    if (left >= right) return null;
    const a = Math.max(left, focus),
      b = Math.min(right, focus + length);
    if (focus < 0 || a >= b) return text.slice(left, right);
    return (
      <React.Fragment key={"h" + left}>
        {text.slice(left, a)}
        <mark>{text.slice(a, b)}</mark>
        {text.slice(b, right)}
      </React.Fragment>
    );
  };
  for (const { start, end, url, uid } of links) {
    if (start >= last) break;
    if (end <= first) continue;
    nodes.push(draw(offset, start));
    const content = draw(Math.max(start, first), Math.min(end, last));
    if (url)
      nodes.push(
        <a
          key={start}
          onClick={(e) =>
            localAddress(url)
              ? selectMessage(e, url, follow)
              : e.stopPropagation()
          }
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          title={url}
        >
          {content}
        </a>,
      );
    else if (uid)
      nodes.push(
        <button
          key={start}
          className="mentionLink"
          title={c.user(uid).name}
          onClick={() => open(uid)}
        >
          {content}
        </button>,
      );
    offset = end;
  }
  nodes.push(draw(offset, last));
  return nodes;
}

export type OpenReading = (item: Msg, query?: string) => void;
export function MessageBody({
  item,
  query,
  read,
  follow,
  mention,
}: {
  item: Msg;
  query: string;
  read: OpenReading;
  follow: (url: string) => void;
  mention: (uid: string) => void;
}) {
  const text = item.text || "";
  const size = Number(c.settings.size) || 15;
  const links = useMemo(() => tokens(item), [text, item.mentions, c.users]);
  const slice = useMemo(
    () => excerpt(text, query, links, size),
    [text, query, links, size],
  );
  if (
    !query &&
    links.length === 1 &&
    links[0].url &&
    text.trim() === links[0].url &&
    messageReference(text)
  ) {
    return <MessageReference url={text.trim()} follow={follow} />;
  }
  const short = slice.first > 0 || slice.last < text.length;
  const body = (
    <>
      {slice.first > 0 && (
        <span className="excerptEllipsis" aria-hidden>
          …{" "}
        </span>
      )}
      <span className="body" data-quote-source={item.seq}>
        {styled(text, links, mention, follow, slice)}
      </span>
      {slice.last < text.length && (
        <span className="excerptEllipsis" aria-hidden>
          …
        </span>
      )}
    </>
  );
  if (!short) return body;
  return (
    <>
      <span className="excerptContent">{body}</span>
      <button
        className="readWhole"
        onClick={() => read(item, slice.initial)}
        aria-haspopup="dialog"
      >
        Читать целиком <ChevronRight size={15} aria-hidden />
      </button>
    </>
  );
}

export type ReadingSource = { item: Msg; query: string };
export function MessageReader({
  original,
  follow,
  item,
  close,
  reply,
  pick,
  mention,
}: {
  original: ReadingSource;
  follow: (url: string) => void;
  item: Msg;
  close: () => void;
  reply?: (text?: string) => void;
  pick?: () => void;
  mention: (uid: string) => void;
}) {
  const links = useMemo(
    () => tokens(item),
    [item.text, item.mentions, c.users],
  );
  const author = item.room === c.me ? item.author || item.uid : item.uid;
  const title = author === c.me ? "Вы" : c.user(author).name || "Участник";
  const info = stamp(item.time).full;
  return (
    <DocumentReader
      item={item}
      close={close}
      message={{
        title,
        info,
        initialQuery: original.query,
        updated: !!item.edited || original.item.text !== item.text,
        reply,
        pick,
        render: (focus, length) =>
          styled(item.text, links, mention, follow, {
            first: 0,
            last: item.text.length,
            focus,
            length,
          }),
      }}
    />
  );
}
