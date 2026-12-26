import { useEffect, useState } from "react";

type Stamp = {
  day: number;
  at: number;
  label: string;
  time: string;
  short: string;
  full: string;
  compact: string;
};
const blank: Stamp = {
  day: -1,
  at: NaN,
  label: "",
  time: "",
  short: "",
  full: "",
  compact: "",
};

const key = (d: Date) =>
  d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
function calendar(now: Date) {
  const prior = new Date(now);
  prior.setDate(prior.getDate() - 1);
  return {
    today: key(now),
    yesterday: key(prior),
    year: now.getFullYear(),
    zone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    offset: now.getTimezoneOffset(),
    clock: new Intl.DateTimeFormat("ru", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
    day: new Intl.DateTimeFormat("ru", { day: "numeric", month: "long" }),
    short: new Intl.DateTimeFormat("ru", { day: "numeric", month: "short" }),
    yearShort: new Intl.DateTimeFormat("ru", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    }),
  };
}

let current = calendar(new Date());
const times = new Map<string, Stamp>();
export function stamp(raw?: string): Stamp {
  if (!raw) return blank;
  const cached = times.get(raw);
  if (cached) return cached;
  // WebKit can round a long fractional second into the next minute.
  // Keep the millisecond part of RFC3339Nano for display on both clients.
  const d = new Date(raw.replace(/(\.\d{3})\d+(?=Z$|[+-]\d{2}:\d{2}$)/, "$1"));
  const at = d.getTime();
  if (!Number.isFinite(at)) return blank;
  const day = key(d);
  const year = d.getFullYear();
  const time = current.clock.format(d);
  const long = current.day.format(d);
  const today = day === current.today;
  const yesterday = day === current.yesterday;
  const sameYear = year === current.year;
  const result = {
    day,
    at,
    time,
    label: today
      ? "Сегодня"
      : yesterday
        ? "Вчера"
        : sameYear
          ? long
          : long + " " + year,
    short: today
      ? time
      : yesterday
        ? "Вчера"
        : (sameYear ? current.short : current.yearShort).format(d),
    full: long + " " + year + ", " + time,
    compact:
      (sameYear ? current.short : current.yearShort).format(d) + ", " + time,
  };
  if (times.size >= 4096) times.delete(times.keys().next().value!);
  times.set(raw, result);
  return result;
}

export function when(m?: { time: string }, short = false) {
  const info = stamp(m?.time);
  return short ? info.short : info.time;
}

// The current date may change while a conversation is idle or the phone
// sleeps. Compute the next local midnight, including 23- and 25-hour days.
export function useLocalDay() {
  const [, refresh] = useState(0);
  useEffect(() => {
    let timer = 0;
    function check() {
      clearTimeout(timer);
      if (document.hidden) return;
      const now = new Date();
      if (
        key(now) !== current.today ||
        now.getTimezoneOffset() !== current.offset ||
        Intl.DateTimeFormat().resolvedOptions().timeZone !== current.zone
      ) {
        current = calendar(now);
        times.clear();
        refresh((n) => n + 1);
      }
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 40);
      timer = window.setTimeout(
        check,
        Math.max(100, midnight.getTime() - now.getTime()),
      );
    }
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, []);
}
