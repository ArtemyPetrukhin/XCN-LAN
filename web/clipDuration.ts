import { useEffect, useRef, useState } from "react";

// Keep only numeric durations for the active session. A gallery and a
// message can ask for the same file simultaneously. Never queue the bytes
// of every voice message simply because a room was opened.
const durations = new Map<string, number>();
type Job = { subscribers: Set<(value: number) => void>; dispose?: () => void };
const jobs = new Map<string, Job>();
const maxReaders = 3;
let active = 0,
  away = false;

export function rememberDuration(url: string | null, value: number) {
  if (!url || !Number.isFinite(value) || value <= 0) return;
  durations.set(url, value);
  if (durations.size > 256) durations.delete(durations.keys().next().value!);
  const job = jobs.get(url);
  if (!job) return;
  drop(url, job);
  for (const receive of job.subscribers) receive(value);
  pump();
}

function pause(job: Job) {
  if (job.dispose) {
    active--;
    job.dispose();
    job.dispose = undefined;
  }
}

function drop(url: string, job: Job) {
  jobs.delete(url);
  pause(job);
}

function pump() {
  if (away || document.hidden) return;
  for (const [url, job] of jobs) {
    if (active >= maxReaders) return;
    if (job.dispose) continue;
    active++;
    const probe = document.createElement("audio");
    probe.preload = "metadata";
    const close = () => {
      if (jobs.get(url) !== job || job.dispose !== dispose) return;
      drop(url, job);
      pump();
    };
    const expiry = window.setTimeout(close, 10000);
    const dispose = () => {
      window.clearTimeout(expiry);
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.removeAttribute("src");
      probe.load();
    };
    job.dispose = dispose;
    probe.onerror = close;
    probe.onloadedmetadata = () => {
      if (jobs.get(url) !== job || job.dispose !== dispose) return;
      if (Number.isFinite(probe.duration) && probe.duration > 0)
        rememberDuration(url, probe.duration);
      else close();
    };
    probe.src = url;
  }
}

function request(url: string, receive: (value: number) => void) {
  const hit = durations.get(url);
  if (hit) {
    receive(hit);
    return;
  }
  const job = jobs.get(url) ?? {
    subscribers: new Set<(value: number) => void>(),
  };
  jobs.set(url, job);
  job.subscribers.add(receive);
  pump();
  return () => {
    if (jobs.get(url) !== job) return;
    job.subscribers.delete(receive);
    if (!job.subscribers.size) {
      drop(url, job);
      queueMicrotask(pump);
    }
  };
}

export function clearDurations() {
  for (const [url, job] of jobs) drop(url, job);
  durations.clear();
}

// Safari can put this page in the back/forward cache. Drop the probes,
// keep subscriptions, and create fresh readers on return.
function reconcile() {
  if (!away && !document.hidden) {
    pump();
    return;
  }
  for (const job of jobs.values()) pause(job);
}
document.addEventListener("visibilitychange", reconcile);
window.addEventListener("pagehide", () => {
  away = true;
  reconcile();
});
window.addEventListener("pageshow", () => {
  away = false;
  reconcile();
});

export function useClipDuration(url: string, needed: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [read, set] = useState<{ url: string; seconds: number }>();
  const duration = read?.url === url ? read.seconds : durations.get(url) || 0;
  useEffect(() => {
    const card = ref.current;
    if (
      !needed ||
      !card ||
      duration ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    let stop: (() => void) | undefined;
    let timer: number | undefined;
    let disposed = false;
    const mounted = () => !disposed && ref.current === card && card.isConnected;
    const cancel = () => {
      window.clearTimeout(timer);
      stop?.();
      stop = undefined;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (!mounted()) return;
        const entry = entries[entries.length - 1];
        cancel();
        if (entry?.isIntersecting) {
          // Allow the initial jump to the bottom and fast scrolling to settle.
          timer = window.setTimeout(() => {
            if (mounted())
              stop = request(url, (seconds) => {
                if (mounted()) set({ url, seconds });
              });
          }, 100);
        }
      },
      { rootMargin: "80px 0px" },
    );
    observer.observe(card);
    return () => {
      disposed = true;
      observer.disconnect();
      cancel();
    };
  }, [url, needed, duration]);
  return [ref, duration] as const;
}
