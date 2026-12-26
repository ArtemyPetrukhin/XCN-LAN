import React, { useLayoutEffect, useState, useRef, useEffect } from "react";
import {
  ArrowUp,
  Mic,
  Pause,
  Play,
  Square,
  Trash2,
  AudioLines,
} from "lucide-react";
import { say } from "./client";
import { pausePlayback } from "./Media";
import "./transfers.css";

type Phase = "request" | "record" | "paused" | "saving" | "preview" | "denied";
type Capture = {
  recorder?: MediaRecorder;
  stream?: MediaStream;
  started: number;
  elapsed: number;
  send: (file: File | Promise<File>) => void;
  choose: () => void;
  pending?: { resolve: (file: File) => void; reject: (error: Error) => void };
  file?: File;
};
function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach((t) => {
    t.onended = null;
    t.stop();
  });
}
function release(capture?: Capture) {
  const recorder = capture?.recorder;
  if (recorder) {
    recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
    if (recorder.state !== "inactive") recorder.stop();
  }
  stopTracks(capture?.stream);
}
const elapsed = (x: Capture) =>
  x.elapsed + (x.started ? (performance.now() - x.started) / 1000 : 0);
const stamp = (n: number) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n) % 60).padStart(2, "0");

export function useRecording(enabled: boolean) {
  const current = useRef<Capture | undefined>(undefined);
  const [phase, setPhase] = useState<Phase>();
  const supported =
    window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia &&
    !!window.MediaRecorder;
  function cancel() {
    const old = current.current;
    current.current = undefined;
    release(old);
    setPhase(undefined);
  }
  function submit(x: Capture) {
    if (x !== current.current || !x.file) return;
    cancel();
    x.send(x.file);
  }
  function finish(send: boolean) {
    const x = current.current;
    if (!x) return;
    if (x.file) {
      if (send) submit(x);
      return;
    }
    const rec = x.recorder;
    if (!rec || rec.state === "inactive") return;
    x.elapsed = elapsed(x);
    x.started = 0;
    if (send) {
      // Reserve the destination before MediaRecorder flushes its final
      // chunk. Leaving this view must not undo an explicit press of Send.
      const output = new Promise<File>((resolve, reject) => {
        x.pending = { resolve, reject };
      });
      current.current = undefined;
      setPhase(undefined);
      x.send(output);
    } else setPhase("saving");
    rec.stop();
    stopTracks(x.stream);
  }
  useLayoutEffect(() => {
    if (!enabled) cancel();
    const background = () => {
      if (!document.hidden) return;
      const x = current.current;
      if (!x) return;
      if (!x.recorder) cancel();
      else finish(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        current.current &&
        !document.querySelector(".overlay")
      ) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    document.addEventListener("visibilitychange", background);
    window.addEventListener("pagehide", cancel);
    window.addEventListener("keydown", escape, true);
    return () => {
      const x = current.current;
      current.current = undefined;
      release(x);
      document.removeEventListener("visibilitychange", background);
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("keydown", escape, true);
    };
  }, [enabled]);

  async function begin(send: Capture["send"], choose: Capture["choose"]) {
    if (!enabled || current.current) return;
    if (!supported) {
      choose();
      return;
    }
    pausePlayback();
    const x: Capture = { started: 0, elapsed: 0, send, choose };
    current.current = x;
    setPhase("request");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (x !== current.current) {
        stopTracks(stream);
        return;
      }
      x.stream = stream;
      const mimeType = [
        "audio/mp4",
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
      ].find((m) => MediaRecorder.isTypeSupported?.(m));
      const rec = (x.recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      ));
      const chunks: Blob[] = [];
      let bytes = 0;
      rec.ondataavailable = (e) => {
        if ((!x.pending && x !== current.current) || !e.data.size) return;
        chunks.push(e.data);
        bytes += e.data.size;
        if (bytes > 48 * 1024 * 1024 && rec.state !== "inactive") {
          finish(false);
          say("Запись остановлена перед лимитом 50 МБ");
        }
      };
      const failed = (message: string) => {
        if (x.pending) {
          release(x);
          x.pending.reject(new Error(message));
          x.pending = undefined;
          return;
        }
        if (x !== current.current) return;
        cancel();
        say(message);
      };
      rec.onerror = () => failed("Запись прервалась. Попробуйте ещё раз.");
      rec.onstop = () => {
        if (!x.pending && x !== current.current) return;
        stopTracks(stream);
        x.elapsed = elapsed(x);
        x.started = 0;
        if (!bytes || bytes > 50 * 1024 * 1024) {
          failed(
            bytes
              ? "Запись больше 50 МБ"
              : "Запись пустая. Попробуйте ещё раз.",
          );
          return;
        }
        const type = rec.mimeType || chunks[0].type || "audio/webm";
        const ext = type.includes("mp4")
          ? "m4a"
          : type.includes("ogg")
            ? "ogg"
            : "webm";
        x.file = new File(chunks, "Голосовое." + ext, { type });
        if (x.pending) {
          release(x);
          x.pending.resolve(x.file);
          x.pending = undefined;
        } else setPhase("preview");
      };
      for (const track of stream.getAudioTracks())
        track.onended = () => {
          if (current.current === x) finish(false);
        };
      rec.start(1000);
      x.started = performance.now();
      setPhase("record");
    } catch {
      if (current.current !== x) return;
      release(x);
      setPhase("denied");
    }
  }
  function pause() {
    const x = current.current;
    const rec = x?.recorder;
    if (!x || !rec || rec.state === "inactive") return;
    const stop = rec.state === "recording";
    if (stop) {
      x.elapsed = elapsed(x);
      x.started = 0;
      rec.pause();
    } else {
      pausePlayback();
      rec.resume();
      x.started = performance.now();
    }
    rec.stream.getAudioTracks().forEach((t) => {
      t.enabled = !stop;
    });
    setPhase(stop ? "paused" : "record");
  }
  const x = current.current;
  return {
    supported,
    begin,
    busy: !!phase,
    hasAudio: !!phase && phase !== "request" && phase !== "denied",
    panel:
      phase && x ? (
        <RecordingBar
          phase={phase}
          capture={x}
          cancel={cancel}
          finish={finish}
          pause={pause}
        />
      ) : null,
  };
}

function RecordingBar({
  phase,
  capture: x,
  cancel,
  finish,
  pause,
}: {
  phase: Phase;
  capture: Capture;
  cancel: () => void;
  finish: (send: boolean) => void;
  pause: () => void;
}) {
  const [seconds, tick] = useState(0);
  useEffect(() => {
    tick(elapsed(x));
    if (phase !== "record") return;
    const id = window.setInterval(() => tick(elapsed(x)), 250);
    return () => clearInterval(id);
  }, [x, phase]);
  const paused = phase === "paused";
  const control = (
    label: string,
    icon: React.ReactNode,
    action: () => void,
    style = "",
  ) => (
    <button
      className={"icon " + style}
      title={label}
      aria-label={label}
      onClick={action}
    >
      {icon}
    </button>
  );
  return (
    <div className="voiceRecorder" data-phase={phase}>
      {control("Отменить запись", <Trash2 size={19} />, cancel, "danger")}
      {phase === "request" || phase === "saving" ? (
        <div role="status" className="captureStatus">
          {phase === "request"
            ? "Запрашиваем доступ к микрофону…"
            : "Готовим запись…"}
        </div>
      ) : phase === "denied" ? (
        <div className="captureStatus">
          <span role="alert">Микрофон недоступен</span>
          <button
            className="link"
            onClick={() => {
              cancel();
              x.choose();
            }}
          >
            Выбрать аудиофайл
          </button>
        </div>
      ) : (
        <>
          {phase === "preview" && x.file ? (
            <Preview file={x.file} length={x.elapsed} />
          ) : (
            <>
              <div className="captureStatus timer">
                <strong>
                  <Mic size={14} />
                  {stamp(seconds)}
                </strong>
                <small>{paused ? "Пауза" : "Запись"}</small>
              </div>
              {x.stream && <LevelMeter stream={x.stream} paused={paused} />}
              {control(
                paused ? "Продолжить запись" : "Приостановить запись",
                paused ? <Play size={18} /> : <Pause size={18} />,
                pause,
              )}
              {control("Остановить и прослушать", <Square size={16} />, () =>
                finish(false),
              )}
            </>
          )}
          {control(
            "Отправить запись",
            <ArrowUp size={21} />,
            () => finish(true),
            "send",
          )}
        </>
      )}
    </div>
  );
}

function LevelMeter({
  stream,
  paused,
}: {
  stream: MediaStream;
  paused: boolean;
}) {
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    if (paused || !window.AudioContext) return;
    let context: AudioContext | undefined, timer: number | undefined;
    try {
      const ctx = (context = new AudioContext());
      const meter = ctx.createAnalyser();
      meter.fftSize = 512;
      // Read the input only. Never send it to the speaker.
      ctx.createMediaStreamSource(stream).connect(meter);
      const samples = new Uint8Array(meter.fftSize);
      void ctx.resume().catch(() => {});
      timer = window.setInterval(() => {
        if (ctx.state !== "running" || !stream.active) return;
        meter.getByteTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += ((sample - 128) / 128) ** 2;
        const level = Math.min(
          1,
          Math.sqrt(Math.sqrt(energy / samples.length) * 4),
        );
        setLevels((prev) => [...prev.slice(-47), level]);
      }, 100);
    } catch {
      /* Audio levels are optional on older browsers. */
    }
    return () => {
      clearInterval(timer);
      void context?.close().catch(() => {});
    };
  }, [stream, paused]);
  return (
    <div aria-hidden className="captureMeter">
      {Array.from({ length: 48 }, (_, i) => {
        const level = levels[levels.length - i - 1];
        return (
          <i
            key={i}
            style={{
              height: 3 + Math.round((level ?? 0) * 23),
              opacity: level === undefined ? 0.25 : 1,
            }}
          />
        );
      })}
    </div>
  );
}

function Preview({ file, length }: { file: File; length: number }) {
  const player = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(length);
  const [playing, setPlaying] = useState(false),
    [position, setPosition] = useState(0);
  useLayoutEffect(() => {
    const url = URL.createObjectURL(file);
    const audio = player.current!;
    audio.src = url;
    const hidden = () => {
      if (document.hidden) audio.pause();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return (
    <div className="voicePreview">
      <audio
        ref={player}
        onDurationChange={(e) => {
          const value = e.currentTarget.duration;
          if (Number.isFinite(value) && value > 0) setDuration(value);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onEnded={() => setPosition(0)}
      />
      <button
        className="icon"
        aria-label={playing ? "Пауза прослушивания" : "Прослушать запись"}
        onClick={() => {
          const audio = player.current!;
          if (!audio.paused) audio.pause();
          else {
            pausePlayback();
            void audio
              .play()
              .catch(() => say("Не удалось воспроизвести запись"));
          }
        }}
      >
        {playing ? <Pause size={19} /> : <Play size={19} />}
      </button>
      <div className="captureStatus">
        <strong>
          <AudioLines size={15} /> {stamp(position)} /{" "}
          {stamp(Math.max(1, Math.round(duration)))}
        </strong>
        <input
          type="range"
          aria-label="Перемотать запись"
          aria-valuetext={stamp(position)}
          min={0}
          max={duration || 1}
          step={0.01}
          value={Math.min(position, duration)}
          onChange={(event) => {
            const audio = player.current;
            if (!audio) return;
            const next = event.currentTarget.valueAsNumber;
            audio.currentTime = next;
            setPosition(next);
          }}
        />
      </div>
    </div>
  );
}
