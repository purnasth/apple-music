"use client";

import React, {
  CSSProperties,
  Fragment,
  RefObject,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Track } from "@/lib/music";
import {
  Line,
  Lyrics,
  getLyrics,
  lineAt,
  progress,
  wordAt,
} from "@/lib/lyrics";

/** Lines light up slightly before they are sung. */
const LEAD = 0.3;
const HOLD_MS = 5000;

export default function LyricsPanel({
  track,
  audio,
  overlay,
}: {
  track: Track;
  audio: RefObject<HTMLAudioElement | null>;
  overlay?: React.ReactNode;
}) {
  const [lyrics, setLyrics] = useState<Lyrics | null | undefined>();
  const [at, setAt] = useState(-1);
  const [held, setHeld] = useState(false);
  const [lost, setLost] = useState(false);
  const [edge, setEdge] = useState<"up" | "down">("down");
  const [railPos, setRailPos] = useState(0.5);
  const view = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const release = useRef<ReturnType<typeof setTimeout>>(undefined);
  const placed = useRef(false);

  useEffect(() => {
    let gone = false;
    getLyrics(track)
      .then((l) => !gone && setLyrics(l))
      .catch(() => !gone && setLyrics(null));
    return () => void (gone = true);
  }, [track]);

  useEffect(() => () => clearTimeout(release.current), []);

  const lines: Line[] | undefined =
    lyrics && "lines" in lyrics && lyrics.lines.length
      ? lyrics.lines
      : undefined;
  const plain = lyrics && "plain" in lyrics ? lyrics.plain : undefined;

  // rAF instead of timeupdate (~4 Hz); writes go straight to the DOM, not React.
  useEffect(() => {
    if (!lines) return;
    let raf = 0;
    let cur = -1;
    let lastT = NaN;
    let lastP = -1;
    let lastK = -2;
    let lit: HTMLElement | null = null;
    let words: HTMLElement[] = [];
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = audio.current?.currentTime;
      const el = active.current;
      if (t == null || (t === lastT && el === lit)) return;
      lastT = t;
      const i = lineAt(lines, t + LEAD);
      if (i !== cur) setAt((cur = i));
      if (el !== lit) {
        lit?.style.removeProperty("--p");
        lit = el;
        words = el ? [...el.querySelectorAll<HTMLElement>(".w")] : [];
        lastP = -1;
        lastK = -2;
      }
      if (!el) return;
      const line = lines[cur];
      if (line?.w && words.length === line.w.length) {
        const { k, p } = wordAt(line, t);
        if (k !== lastK) {
          words.forEach(
            (w, j) => (w.dataset.w = j < k ? "sung" : j === k ? "now" : ""),
          );
          lastK = k;
          lastP = -1;
        }
        const q = Math.round(p * 1000) / 1000;
        if (k >= 0 && q !== lastP)
          words[k].style.setProperty("--p", String((lastP = q)));
        return;
      }
      const p = Math.round(progress(lines, cur, t) * 1000) / 1000;
      if (p !== lastP) el.style.setProperty("--p", String((lastP = p)));
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [lines, audio]);

  // scrollTo, not scrollIntoView, which would also scroll every ancestor.
  useEffect(() => {
    const el = active.current;
    const box = view.current;
    if (!el || !box) return;
    if (held) {
      const r = requestAnimationFrame(measure);
      return () => cancelAnimationFrame(r);
    }
    const instant =
      !placed.current ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    placed.current = true;
    box.scrollTo({
      top: el.offsetTop - box.clientHeight * 0.38,
      behavior: instant ? "auto" : "smooth",
    });
  }, [at, held]);

  // Wheel and touch only: our own smooth scroll fires scroll events too.
  const hold = () => {
    setHeld(true);
    clearTimeout(release.current);
    release.current = setTimeout(() => setHeld(false), HOLD_MS);
  };
  const resume = useCallback(() => {
    clearTimeout(release.current);
    setHeld(false);
  }, []);

  // The column's top 12% and bottom 18% are masked, so a line there counts as out of view.
  function measure() {
    const el = active.current;
    const box = view.current;
    if (!el || !box) return setLost(false);
    const top = el.offsetTop - box.scrollTop;
    const up = top + el.offsetHeight < box.clientHeight * 0.12;
    const down = top > box.clientHeight * 0.82;
    setLost(up || down);
    if (up || down) setEdge(up ? "up" : "down");
    const frac = box.scrollHeight > box.clientHeight
      ? Math.min(0.96, Math.max(0.04, (el.offsetTop - box.clientHeight * 0.38) / (box.scrollHeight - box.clientHeight)))
      : 0.5;
    setRailPos(frac);
  }

  const away = held && lost;

  const empty = !lines && !plain;

  return (
    <div className="stage-lyrics">
      {overlay}
      <div
        ref={view}
        className="stage-lyrics-view"
        data-empty={empty || undefined}
        onWheel={hold}
        onTouchMove={hold}
        onScroll={held ? measure : undefined}
      >
        {lyrics === undefined ? (
          <div
            className="flex w-56 flex-col gap-3"
            aria-label="Looking for lyrics"
          >
            {[100, 72, 86].map((w, i) => (
              <span
                key={i}
                className="h-4 animate-pulse rounded-full bg-white/15 motion-reduce:animate-none"
                style={{ width: `${w}%`, animationDelay: `${i * 140}ms` }}
              />
            ))}
          </div>
        ) : empty ? (
          <p className="max-w-56 text-center text-sm text-white/45">
            No lyrics found for this song.
          </p>
        ) : lines ? (
          <div className="lyrics-body">
            <Lines
              lines={lines}
              at={at}
              audio={audio}
              active={active}
              onPick={resume}
            />
          </div>
        ) : (
          <div className="lyrics-body">
            <p className="mb-6 text-xxs font-semibold uppercase tracking-widest text-white/40">
              Words only · not timed to the song
            </p>
            <p className="lyric-plain">{plain}</p>
          </div>
        )}
      </div>

      {lines && away && at >= 0 && lines[at]?.text && (
        <div
          aria-hidden
          className="lyric-echo pointer-events-none absolute inset-x-0 z-10"
          style={edge === "up" ? { top: 0 } : { bottom: 0 }}
        >
          <p
            style={{
              fontSize: "clamp(1.3rem, 1vw + 1.05rem, 1.9rem)",
              fontWeight: 600,
              lineHeight: 1.26,
              letterSpacing: "-0.02em",
              color: "rgba(255,255,255,0.22)",
              filter: "blur(1.5px)",
              padding: "0.6rem 0",
              maskImage:
                edge === "up"
                  ? "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.6) 55%, transparent 100%)"
                  : "linear-gradient(to top, transparent 0%, rgba(0,0,0,0.6) 55%, transparent 100%)",
              WebkitMaskImage:
                edge === "up"
                  ? "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.6) 55%, transparent 100%)"
                  : "linear-gradient(to top, transparent 0%, rgba(0,0,0,0.6) 55%, transparent 100%)",
            }}
          >
            {lines[at].text}
          </p>
        </div>
      )}

      {lines && away && (
        <>
          <div aria-hidden className="pointer-events-none absolute bottom-0 right-0 top-0 w-5">
            <span className="absolute bottom-2 right-[7px] top-2 w-[2px] rounded-full bg-white/10" />
            <span
              className="absolute right-[7px] top-2 w-[2px] rounded-full bg-white/25"
              style={{ height: `calc(${railPos * 100}% - 0.5rem)` }}
            />
          </div>
          <button
            onClick={resume}
            aria-label={`Back to the current line, ${edge === "up" ? "above" : "below"}`}
            className="pointer-events-auto absolute right-0 w-5 cursor-pointer border-0 bg-transparent p-0"
            style={{ top: `calc(${railPos * 100}% - 1.375rem)`, height: "2.75rem" }}
          >
            <span
              className="lyric-rail-dot absolute right-[4px] top-1/2 h-[8px] w-[8px] -translate-y-1/2 rounded-full"
              style={{
                background: `hsl(var(--lyric-hue,220) 70% 68%)`,
                boxShadow: `0 0 6px 1px hsl(var(--lyric-hue,220) 60% 60% / 0.7)`,
              }}
            />
          </button>
        </>
      )}
    </div>
  );
}

/** Memoised on `at`, so the frame loop never re-renders the list. */
const Lines = memo(function Lines({
  lines,
  at,
  audio,
  active,
  onPick,
}: {
  lines: Line[];
  at: number;
  audio: RefObject<HTMLAudioElement | null>;
  active: RefObject<HTMLButtonElement | null>;
  onPick: () => void;
}) {
  return (
    <ol>
      {lines.map((l, i) => {
        const state = i === at ? "now" : i > at ? "soon" : undefined;
        return (
          <li key={i}>
            <button
              ref={i === at ? active : undefined}
              data-state={state}
              style={
                state === "soon"
                  ? ({ "--d": Math.min(i - at, 4) } as CSSProperties)
                  : undefined
              }
              onClick={() => {
                if (audio.current) audio.current.currentTime = l.t;
                onPick();
              }}
              className="lyric-line"
              title="Play from here"
            >
              {!l.text ? (
                <Interlude />
              ) : l.w ? (
                // Split exactly as the aligner did, so w[k] matches span k.
                l.text.split(" ").map((w, k) => (
                  <Fragment key={k}>
                    {k > 0 && " "}
                    <span className="w">{w}</span>
                  </Fragment>
                ))
              ) : (
                <span className="lyric-text">{l.text}</span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
});

const Interlude = () => (
  <span className="interlude" aria-label="Instrumental">
    {[0, 1, 2].map((i) => (
      <i key={i} style={{ "--i": i } as CSSProperties} />
    ))}
  </span>
);
