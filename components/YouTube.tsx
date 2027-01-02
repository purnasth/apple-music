"use client";

import { CSSProperties, RefObject, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  TbArrowsShuffle,
  TbBrandYoutube,
  TbClock,
  TbArrowUpRight,
  TbExternalLink,
  TbHistory,
  TbHistoryOff,
  TbMicrophone2,
  TbPlayerPlayFilled,
  TbArrowsMaximize,
  TbArrowsMinimize,
  TbPlaylist,
  TbPlaylistAdd,
  TbSearch,
  TbShare3,
  TbUserCircle,
  TbViewportNarrow,
  TbViewportWide,
} from "react-icons/tb";
import { Masthead, TabBar } from "@/components/AppNav";
import { PlayerBar } from "@/components/Player";
import { Backdrop, Btn, useArtTone, usePlayingTitle } from "@/components/PlayerKit";
import { backdropDim } from "@/lib/tone";
import { loopPath, waveHeights, waveStops } from "@/lib/wave";
import { ClearButton, RecentStrip, Row, SkeletonRows } from "@/components/Row";
import { AddToSheet, MonthSection, Mosaic } from "@/components/Playlists";
import { MixDot, MoodPill, MoodSheet } from "@/components/Moods";
import LyricsPanel from "@/components/Lyrics";
import type { ViewProps } from "@/components/MusicShell";
import { getLyrics } from "@/lib/lyrics";
import { toast } from "@/lib/toast";
import {
  Mood,
  Playlists,
  Track,
  fixMood,
  getLibrary,
  getMoodFixes,
  getPlays,
  getPlaylists,
  getRecent,
  monthStats,
  mostPlayed,
  pushRecent,
  recordPlay,
  savePlaylists,
  shuffled,
} from "@/lib/music";
import {
  aboutVideo,
  cover,
  getResume,
  getYtSession,
  hasKey,
  isYouTube,
  musicChart,
  onYouTube,
  resumeAt,
  saveResume,
  saveYtSession,
  songOf,
  searchYouTube,
  videoId,
  videos,
  type YtSession,
} from "@/lib/youtube";

type Picks = { tracks: Track[]; from: "youtube" | "mine" | "chart" };

type YTPlayer = {
  loadVideoById(id: string, startSeconds?: number): void;
  cueVideoById(id: string, startSeconds?: number): void;
  cuePlaylist(o: { list: string; listType: string }): void;
  getPlaylist(): string[] | null;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(t: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoLoadedFraction(): number;
  setVolume(v: number): void;
  mute(): void;
  unMute(): void;
  destroy(): void;
};

type YTGlobal = {
  Player: new (
    el: HTMLElement,
    opts: {
      width: string;
      height: string;
      playerVars: Record<string, number>;
      events: {
        onReady(): void;
        onStateChange(e: { data: number }): void;
      };
    },
  ) => YTPlayer;
};

const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

/**
 * How long the For you tile keeps the cover up after playback settles. YouTube's
 * overlay outlasts its own 3s timer by its fade: 3.5s still let it peek through,
 * 5s hid it with time to spare.
 */
const VEIL_MS = 4000;

/** Up next keeps at least this many songs ahead of the one playing. */
const AHEAD = 20;

/** "Good morning", "Good afternoon" or "Good evening", by the clock here. */
const greeting = (h = new Date().getHours()) =>
  h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";

let api: Promise<YTGlobal> | undefined;

/** YouTube's IFrame Player API, loaded once. */
const loadApi = () =>
  (api ??= new Promise((resolve) => {
    const w = window as unknown as {
      YT?: YTGlobal;
      onYouTubeIframeAPIReady?: () => void;
    };
    w.onYouTubeIframeAPIReady = () => resolve(w.YT!);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    document.head.append(s);
  }));

export default function YouTube({
  here,
  active,
  onPlaying,
  pick,
  playlists,
  setPlaylists,
  recent,
  setRecent,
  plays,
  setPlays,
}: ViewProps & {
  /** Songs the library page sent here to play. */
  pick: YtSession | null;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [view, setView] = useState<"home" | "next" | "results">("next");

  const [queue, setQueue] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);
  const collapseOverlayRef = useRef<(() => void) | null>(null);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatOne, setRepeatOne] = useState(false);
  const [radioLoading, setRadioLoading] = useState(false);
  const [apiReady, setApiReady] = useState(false);
  // Up next with the video across the page and the list below, as YouTube's theater.
  const [theater, setTheater] = useState(false);
  const [historyOn, setHistoryOn] = useState<boolean | null>(null);
  const [lyricsOn, setLyricsOn] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  // What For you opens on: YouTube Music's Quick picks through extension/, else your own
  // favourites, else the chart before you have any.
  const [picks, setPicks] = useState<Picks | null>(null);
  const [similar, setSimilar] = useState<{ seed: Track; tracks: Track[] } | null>(
    null,
  );

  const [addTo, setAddTo] = useState<Track | null>(null);
  // The mood picker, or with a track, the sheet that sets that song's mood.
  const [moodFor, setMoodFor] = useState<{ track?: Track } | null>(null);
  // A mood's station, known by the song it started from: any other station replaces that song.
  const [mix, setMix] = useState<{ mood: Mood; seed: string } | null>(null);
  const mood = mix && queue[0]?.id === mix.seed ? mix.mood : null;

  const host = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  // The lyrics panel reads and sets an audio element's time; YouTube's player stands in.
  const clock = useRef({
    get currentTime() {
      return player.current?.getCurrentTime() ?? 0;
    },
    set currentTime(t: number) {
      player.current?.seekTo(t, true);
    },
  } as unknown as HTMLAudioElement);
  // Set once the player reports ready: before that its methods don't exist yet.
  const player = useRef<YTPlayer | null>(null);
  // A pick made while the player was still loading, played the moment it's ready.
  const pending = useRef<Track | null>(null);
  const state = useRef(-1);
  // A second, never-playing player reads Mixes, so the one playing is never interrupted.
  const scoutHost = useRef<HTMLDivElement>(null);
  // The search results a station was picked from: YouTube's own ranking, which
  // carries on where YouTube makes no Mix (a trailer).
  const rest = useRef<Track[]>([]);
  const channels = useRef(new Set<string>());
  // Bumped per station, so a lookup still running for the last one is dropped.
  const station = useRef(0);
  const extending = useRef(false);
  const seeded = useRef(new Set<string>());
  const more = useRef<HTMLDivElement>(null);
  const unshuffled = useRef<Track[] | null>(null);
  const lastTime = useRef(0);
  const [resume, setResume] = useState<Record<string, number>>({});
  // YouTube flashes its own title and controls on every state change; see VEIL_MS.
  const [veiled, setVeiled] = useState(true);
  const unveil = useRef(0);
  // YouTube's callbacks outlive renders, so they read the latest state from here.
  const live = useRef({ queue, index, repeatOne, onEnded: () => {} });

  const track = queue[index];
  const art = track?.artworkLarge ?? track?.artwork;
  const { lum, hue } = useArtTone(art);

  function play(i: number, q = queue) {
    const t = q[i];
    if (!t) return;
    setIndex(i);
    lastTime.current = 0;
    if (player.current) player.current.loadVideoById(videoId(t), resumeAt(t));
    else pending.current = t;
    setRecent(pushRecent(t));
    // Browsers let sound start only shortly after a tap; a player that took
    // longer to load is refused, and waits at 0:00 for another one.
    const id = t.id;
    setTimeout(() => {
      if (state.current === PLAYING || state.current === BUFFERING) return;
      if (live.current.queue[live.current.index]?.id !== id) return;
      toast("Tap to play", {
        id: "autoplay",
        duration: 10000,
        description: `${t.title} — ${t.artist}`,
        action: { label: "Play", onClick: () => player.current?.playVideo() },
      });
    }, 4000);
  }

  /** A list from Listening plays from the tapped song, and radio carries on after it. */
  function playList(tracks: Track[], i: number) {
    rest.current = [];
    unshuffled.current = null;
    seeded.current.clear();
    channels.current.clear();
    station.current++;
    setShuffle(false);
    setQueue(tracks);
    play(i, tracks);
  }

  /**
   * A YouTube playlist's video ids, read by cueing it in a throwaway player: no API
   * quota. A reused player hands lists back late and out of order, so each read
   * gets a fresh one.
   */
  async function listOf(list: string): Promise<string[]> {
    const YT = await loadApi();
    const el = scoutHost.current?.appendChild(document.createElement("div"));
    if (!el) return [];
    return new Promise((resolve) => {
      let tries = 0;
      const p: YTPlayer = new YT.Player(el, {
        width: "1",
        height: "1",
        playerVars: {},
        events: {
          onReady: () => {
            p.cuePlaylist({ list, listType: "playlist" });
            const poll = () => {
              const ids = p.getPlaylist() ?? [];
              if (!ids.length && ++tries < 20) return void setTimeout(poll, 200);
              p.destroy();
              resolve(ids);
            };
            poll();
          },
          onStateChange: () => {},
        },
      });
    });
  }

  /** YouTube's Mix for a song; empty for a video YouTube makes none of (a trailer). */
  const mixOf = (t: Track) => listOf(`RD${videoId(t)}`);

  /**
   * Appends what YouTube would play after the queue's last song not yet used as a
   * seed, and hands back the longer queue. Each call costs 1 unit of quota.
   */
  async function extend(): Promise<Track[]> {
    const q = live.current.queue;
    const seed = q.findLast((t) => !seeded.current.has(t.id));
    if (extending.current || !seed) return q;
    extending.current = true;
    seeded.current.add(seed.id);
    const mine = station.current;
    setRadioLoading(true);
    try {
      // YouTube's own lists, in order: the song's Mix; for a video with none (a
      // trailer), the search it was picked from, else its channel's uploads,
      // which is what YouTube's embed suggests after such a video.
      const ids = await mixOf(seed);
      const have = new Set(live.current.queue.map((x) => x.id));
      let fresh = await videos(
        ids.filter((id) => !have.has(`yt:${id}`)).slice(0, 50),
      );
      if (!ids.length) {
        fresh = rest.current.filter((x) => !have.has(x.id));
        rest.current = [];
        const channel =
          seed.channel ?? (await videos([videoId(seed)]))[0]?.channel;
        if (!fresh.length && channel && !channels.current.has(channel)) {
          channels.current.add(channel);
          const uploads = await listOf(`UU${channel.slice(2)}`);
          fresh = await videos(
            uploads.filter((id) => !have.has(`yt:${id}`)).slice(0, 50),
          );
        }
      }
      if (mine !== station.current) return live.current.queue;
      const next = [...live.current.queue, ...fresh];
      live.current.queue = next;
      setQueue(next);
      return next;
    } catch (e) {
      toast.error("Couldn't load similar songs", {
        description: (e as Error).message,
      });
      return live.current.queue;
    } finally {
      extending.current = false;
      setRadioLoading(false);
    }
  }

  /** Your most played and recent YouTube songs, shuffled; the chart if there are none. */
  async function loadPicks() {
    const yt = Object.fromEntries(
      Object.entries(getPlays()).filter(([id]) => id.startsWith("yt:")),
    );
    const seen = new Set<string>();
    const mine = [
      ...mostPlayed(yt, 0, 12).map((x) => x.track),
      ...getRecent().filter(isYouTube),
    ].filter((t) => !seen.has(t.id) && seen.add(t.id));
    // YouTube's picks may have landed first, and outrank these.
    const keep = (next: Picks) =>
      setPicks((p) => (p?.from === "youtube" ? p : next));
    if (mine.length) return keep({ tracks: shuffled(mine.slice(0, 12)), from: "mine" });
    if (!hasKey) return;
    const chart = await musicChart().catch(() => []);
    keep({ tracks: chart.slice(0, 12), from: "chart" });
  }

  /** A pick starts a station: the song now, its Mix right behind it, or the rest of its search results. */
  function startRadio(t: Track, from: Track[] = []) {
    rest.current = from.filter((x) => x.id !== t.id);
    unshuffled.current = null;
    seeded.current.clear();
    channels.current.clear();
    station.current++;
    setShuffle(false);
    setQueue([t]);
    play(0, [t]);
  }

  /** Sets a song's mood by hand; one that no longer fits the playing mix is skipped. */
  function setMood(t: Track, m: Mood) {
    fixMood(t, m);
    const skip = !!mood && m !== mood && track?.id === t.id && index + 1 < queue.length;
    if (skip) play(index + 1);
    toast.success(`Moved to ${m}`, {
      description: skip ? `${t.title} is out of this mix.` : t.title,
    });
  }

  /** A mood starts a station from a random library song of that mood. */
  async function playMood(m: Mood) {
    const pool = (await getLibrary()).filter((t) => t.mood === m);
    const seed = pool[Math.floor(Math.random() * pool.length)];
    try {
      const hit = seed && (await onYouTube(seed));
      if (!hit) throw new Error(`No ${m.toLowerCase()} songs found.`);
      startRadio(hit);
      setMix({ mood: m, seed: hit.id });
      setView("next");
    } catch (e) {
      toast.error(`Couldn't start a ${m.toLowerCase()} station`, {
        description: (e as Error).message,
      });
    }
  }

  useEffect(() => {
    live.current.queue = queue;
    live.current.index = index;
    live.current.repeatOne = repeatOne;
    // The queue ran out: carry on with what YouTube would play next, as YouTube does.
    live.current.onEnded = async () => {
      if (repeatOne) {
        player.current?.seekTo(0, true);
        return player.current?.playVideo();
      }
      if (index + 1 < queue.length) return play(index + 1);
      const q = await extend();
      if (q.length > index + 1) play(index + 1, q);
    };
    if (queue.length) saveYtSession({ queue, index });
  });

  useEffect(() => {
    setPlaylists(getPlaylists());
    setRecent(getRecent());
    setPlays(getPlays());
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after hydration.
    setResume(getResume());
    try {
      setTheater(!!localStorage.getItem("yt-theater"));
    } catch {}
    loadPicks();
    const s = getYtSession();
    if (!s) setView("home");
    let gone = false;
    let created: YTPlayer | undefined;
    loadApi().then((YT) => {
      if (gone) return;
      setApiReady(true);
      // The API swaps its element for an iframe, so it gets one React doesn't own.
      const el = host.current!.appendChild(document.createElement("div"));
      const p: YTPlayer = (created = new YT.Player(el, {
        width: "100%",
        height: "100%",
        playerVars: { playsinline: 1, rel: 0 },
        events: {
          onReady: () => {
            player.current = p;
            const want = pending.current;
            if (want) return p.loadVideoById(videoId(want), resumeAt(want));
            if (!s) return;
            setQueue(s.queue);
            setIndex(s.index);
            const t = s.queue[s.index];
            p.cueVideoById(videoId(t), resumeAt(t));
          },
          onStateChange: ({ data }) => {
            setVeiled(true);
            clearTimeout(unveil.current);
            if (data === PLAYING)
              unveil.current = window.setTimeout(() => setVeiled(false), VEIL_MS);
            state.current = data;
            if (data === PLAYING) setPlaying(true);
            if (data === PAUSED || data === ENDED) setPlaying(false);
            if (data === ENDED) live.current.onEnded();
          },
        },
      }));
    });
    return () => {
      gone = true;
      created?.destroy();
      player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!pick) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- plays what the library page sent.
    setView("next");
    playList(pick.queue, pick.index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick]);

  useEffect(() => onPlaying("youtube", playing), [playing, onPlaying]);
  useEffect(() => {
    if (!active && playing) player.current?.pauseVideo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Up next never runs dry: it keeps a run of songs ahead, and grows for as
  // long as you scroll to its end.
  useEffect(() => {
    const short = queue.length - index - 1 < AHEAD;
    if (apiReady && !radioLoading && queue.length && (short || atEnd))
      extend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiReady, queue, index, radioLoading, atEnd]);

  const hasQueue = queue.length > 0;
  useEffect(() => {
    const el = more.current;
    if (!el || view !== "next") return setAtEnd(false);
    const io = new IntersectionObserver(([e]) => setAtEnd(e.isIntersecting), {
      rootMargin: "400px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [here, view, hasQueue]);

  // "More like" your top song, read once from its Mix.
  const seedPick = picks && picks.from !== "chart" ? picks.tracks[0] : undefined;
  useEffect(() => {
    if (!apiReady || !seedPick || !hasKey) return;
    let gone = false;
    mixOf(seedPick)
      .then((ids) =>
        videos(ids.filter((id) => id !== videoId(seedPick)).slice(0, 15)),
      )
      .then((tracks) => !gone && setSimilar({ seed: seedPick, tracks }))
      .catch(() => {});
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiReady, seedPick]);

  // Songs saved before tracks carried their aspect learn it when they play: 1 unit.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!track || track.aspect || !hasKey || asked.current.has(track.id)) return;
    asked.current.add(track.id);
    videos([videoId(track)])
      .then(([v]) => {
        if (!v?.aspect) return;
        setQueue((q) =>
          q.map((t) => (t.id === v.id ? { ...t, aspect: v.aspect } : t)),
        );
      })
      .catch(() => {});
  }, [track]);

  // extension/ answers this ping; without it, nothing heard here reaches YouTube history,
  // and For you can't have YouTube Music's own picks.
  useEffect(() => {
    let on = false;
    let gone = false;
    const hear = (e: MessageEvent) => {
      if (e.source !== window) return;
      if (e.data?.ytHistoryReady && !on) {
        on = true;
        setHistoryOn(true);
        if (hasKey) window.postMessage({ ytPicksAsk: true }, location.origin);
      }
      const ids = e.data?.ytPicks;
      if (Array.isArray(ids) && ids.length)
        videos(ids.slice(0, 18))
          .then((tracks) => !gone && tracks.length && setPicks({ tracks, from: "youtube" }))
          .catch(() => {});
    };
    addEventListener("message", hear);
    window.postMessage({ ytHistoryPing: true }, location.origin);
    const id = setTimeout(() => !on && setHistoryOn(false), 1500);
    return () => {
      gone = true;
      removeEventListener("message", hear);
      clearTimeout(id);
    };
  }, []);

  // The iframe has no time events, so the clock is polled.
  useEffect(() => {
    if (!playing || !track) return;
    // Kept from the last tick: on a skip, the player already reports the next video.
    let at = 0;
    let len = 0;
    let saved = 0;
    // Read by extension/, which reports the watch to YouTube's history.
    const watched = (t: number, len: number) =>
      window.postMessage({ ytWatched: { id: videoId(track), t, len } }, location.origin);
    const id = setInterval(() => {
      const p = player.current;
      if (!p) return;
      const t = p.getCurrentTime();
      const d = p.getDuration();
      at = t;
      len = d;
      if (d && Math.abs(t - saved) >= 5) {
        saved = t;
        setResume(saveResume(track, t, d));
      }
      setTime(t);
      setDur(d);
      setBuffered(p.getVideoLoadedFraction() * d);
      // A play is 30 seconds heard (half of a shorter song), as in the main player.
      const mark = Math.min(30, (d || 60) / 2);
      const was = lastTime.current;
      lastTime.current = t;
      if (was < mark && t >= mark && t - was < 2) {
        setPlays(recordPlay(track));
        watched(t, d);
      }
    }, 500);
    return () => {
      clearInterval(id);
      if (len) setResume(saveResume(track, at, len));
      if (len && at >= Math.min(30, len / 2)) watched(at, len);
    };
  }, [playing, track, setPlays]);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    p.setVolume(volume * 100);
    if (muted) p.mute();
    else p.unMute();
  }, [volume, muted]);

  usePlayingTitle(playing ? track : undefined);

  const toggle = () =>
    playing ? player.current?.pauseVideo() : player.current?.playVideo();
  const next = () => live.current.onEnded();
  const prev = () => {
    if (time > 3 || index === 0) return seek(0);
    play(index - 1);
  };
  const seek = (t: number) => {
    setTime(t);
    player.current?.seekTo(t, true);
  };

  /** Shuffles what's still to come, as YouTube does; off puts it back in order. */
  const toggleShuffle = () => {
    if (!shuffle) {
      unshuffled.current = queue;
      setQueue([
        ...queue.slice(0, index + 1),
        ...shuffled(queue.slice(index + 1)),
      ]);
    } else if (unshuffled.current) {
      const orig = unshuffled.current;
      const ids = new Set(orig.map((t) => t.id));
      const q = [...orig, ...queue.filter((t) => !ids.has(t.id))];
      setQueue(q);
      setIndex(q.findIndex((t) => t.id === track?.id));
      unshuffled.current = null;
    }
    setShuffle(!shuffle);
    toast(shuffle ? "Shuffle off" : "Shuffle on", { id: "shuffle" });
  };

  const toggleRepeat = () => {
    setRepeatOne(!repeatOne);
    toast(repeatOne ? "Repeat one off" : "Repeat one", {
      id: "repeat",
      description: repeatOne
        ? "Similar songs play on after the queue."
        : "This song plays on a loop.",
    });
  };

  /** From the player bar, which can be far down the page: land at the top of the view. */
  const switchTo = (v: typeof view) => {
    setView(v);
    if (!here) return router.push("/youtube");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const toggleUpNext = () => switchTo(here && view === "next" ? "home" : "next");

  const toggleTheater = () => {
    setTheater(!theater);
    try {
      localStorage.setItem("yt-theater", theater ? "" : "1");
    } catch {}
  };

  /** The video alone, filling the screen; Escape brings it back. */
  const fullScreen = () => {
    if (document.fullscreenElement) return void document.exitFullscreen();
    screen.current?.requestFullscreen().catch(() => {});
  };

  // The main player's keys, the ones that make sense for a video.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? "")) return;
      if (el?.closest("dialog[open]") || e.metaKey || e.ctrlKey || e.altKey)
        return;
      if (!track || !active) return;
      const keys: Record<string, () => void> = {
        Space: toggle,
        KeyK: toggle,
        KeyJ: () => seek(Math.max(time - 10, 0)),
        KeyL: () => seek(Math.min(time + 10, dur)),
        KeyM: () => setMuted(!muted),
        KeyS: toggleShuffle,
        KeyR: toggleRepeat,
        KeyQ: toggleUpNext,
      };
      if (here && view === "next")
        Object.assign(keys, {
          KeyT: toggleTheater,
          KeyF: fullScreen,
          KeyY: () => setLyricsOn(!lyricsOn),
        });
      if (e.shiftKey) Object.assign(keys, { KeyN: next, KeyP: prev });
      const run = keys[e.code];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function onSearch(e: React.FormEvent) {
    e.preventDefault();
    search(query);
  }

  async function search(query: string) {
    if (!query.trim() || !hasKey) return;
    setSearching(true);
    setError("");
    setView("results");
    try {
      setResults(await searchYouTube(query));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  const enqueue = (t: Track, mode: "next" | "end") => {
    if (!queue.length) return void startRadio(t);
    const q = queue.filter((x) => x.id !== t.id);
    const at = q.findIndex((x) => x.id === track?.id);
    q.splice(mode === "next" ? at + 1 : q.length, 0, t);
    setQueue(q);
    setIndex(at);
    toast.success(mode === "next" ? "Playing next" : "Added to the queue", {
      description: `${t.title} — ${t.artist}`,
    });
  };

  const editPlaylists = (p: Playlists) => {
    setPlaylists(p);
    savePlaylists(p);
  };

  const list =
    view === "results" ? results : view === "next" ? queue.slice(index) : [];
  const empty =
    view !== "home" &&
    !list.length &&
    !(view === "results" && (searching || error));

  // The same listening the main page shows, kept to what played here.
  const ytPlays = Object.fromEntries(
    Object.entries(plays).filter(([id]) => id.startsWith("yt:")),
  );
  const month = monthStats(ytPlays);
  const top = mostPlayed(ytPlays);
  const topTracks = top.map((x) => x.track);
  const ytRecent = recent.filter(isYouTube);
  const heard = (t: Track) =>
    resume[t.id] && t.duration ? resume[t.id] / t.duration : undefined;

  return (
    <div
      className={
        here
          ? "isolate flex min-h-dvh flex-col bg-canvas pb-40 text-label sm:pb-28"
          : "contents"
      }
    >
      {here && view !== "results" && track && (
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <Backdrop art={art} playing={playing} dim={Math.min(backdropDim(lum) + 0.2, 0.85)} />
        </div>
      )}
      {here && <Masthead current="youtube" clear={view !== "results" && !!track}>
        <form onSubmit={onSearch}>
          <TbSearch
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-label-3"
            size={14}
          />
          {/* Searches on Enter, not per keystroke: each one spends 1% of the daily quota. */}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            enterKeyHint="search"
            placeholder="Search YouTube, then press Enter"
            className="h-9 w-full rounded-control bg-fill pl-9 pr-9 text-sm outline-none transition placeholder:text-label-3 focus:bg-fill-2"
          />
          {!!query && (
            <ClearButton label="Clear search" onClick={() => setQuery("")} />
          )}
        </form>
      </Masthead>}

      <main
        className={
          here
            ? `mx-auto grid w-full max-w-6xl flex-1 content-start gap-x-8 gap-y-5 px-4 py-5 ${
                view === "home"
                  ? "lg:grid-cols-[minmax(0,1fr)_auto]"
                  : "lg:grid-cols-[minmax(0,1fr)_400px]"
              }`
            : "contents"
        }
      >
        {here && <div className="col-span-full flex flex-wrap items-center gap-2">
          {(
            [
              ["home", "For you"],
              ["next", "Up next"],
              ["results", "Results"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setView(id)}
              aria-pressed={view === id}
              className={`h-7 rounded-full px-3 text-xs font-medium transition ${
                view === id
                  ? "bg-label text-canvas"
                  : "bg-fill text-label-2 hover:bg-fill-2 hover:text-label"
              }`}
            >
              {label}
              {id === "next" && queue.length > index + 1
                ? ` (${queue.length - index - 1})`
                : id === "results" && results.length
                  ? ` (${results.length})`
                  : ""}
            </button>
          ))}
          {hasKey && (
            <MoodPill mix={mood} onClick={() => setMoodFor({})} />
          )}
          {historyOn !== null && <HistoryStatus on={historyOn} />}
          {view === "next" && track && (
            <div className="ml-auto hidden items-center gap-1 lg:flex">
              <Btn
                onClick={toggleTheater}
                active={theater}
                label={theater ? "Default view (T)" : "Theater mode (T)"}
              >
                {theater ? <TbViewportNarrow /> : <TbViewportWide />}
              </Btn>
              <Btn onClick={fullScreen} label="Full screen (F)">
                <TbArrowsMaximize />
              </Btn>
            </div>
          )}
        </div>}

        <section
          className={`${track ? "" : "hidden"} ${
            !here || view === "results"
              ? // Out of sight but still on the page: removed or hidden, it stops the music.
                "pointer-events-none fixed left-0 top-0 size-px overflow-hidden opacity-0"
              : view === "home"
                ? "pointer-events-none lg:col-start-2 lg:row-start-2 lg:w-100"
                : theater
                  ? "lg:col-span-2"
                  : "lg:sticky lg:top-20 lg:self-start"
          }`}
        >
          <div
            ref={screen}
            className="relative aspect-video overflow-hidden rounded-card bg-elevated shadow-2xl shadow-black/50 ring-1 ring-white/10 [&:fullscreen]:rounded-none [&:fullscreen]:bg-black"
          >
            {/* YouTube pads a video that isn't 16:9 with black, and many uploads
                have bars baked into the picture that no API reports. The tile is
                only a screen, so it always zooms past typical bars, or further when
                the video's own shape needs it, the way object-fit: cover would. */}
            <div
              ref={host}
              className="size-full transition-transform duration-300"
              style={{
                transform: `scale(${view === "home" ? Math.max(cover(track?.aspect), 1.34) : 1})`,
              }}
            />
            {/* On For you the cover stands in while YouTube's overlay is up. */}
            {view === "home" && (track?.artworkLarge ?? track?.artwork) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={track.artworkLarge ?? track.artwork}
                alt=""
                aria-hidden
                className={`absolute inset-0 size-full object-cover transition-opacity duration-500 ${
                  veiled ? "opacity-100" : "opacity-0"
                }`}
              />
            )}
          </div>
          {here && view === "next" && track && (
            <div className="relative mt-2 h-8">
              <Pulse key={track.id} seed={track.id} playing={playing} hue={hue} clock={clock} />
            </div>
          )}
          {here && view === "next" && !theater && track && (
            <NowPlaying
              key={track.id}
              track={track}
              clock={clock}
              onAddTo={() => setAddTo(track)}
              lyricsOn={lyricsOn}
              toggleLyrics={() => setLyricsOn(!lyricsOn)}
              playing={playing}
              onToggle={toggle}
              prev={prev}
              next={next}
              time={time}
              dur={dur || track.duration || 0}
              onSeek={seek}
              onExpandedChange={setLyricsExpanded}
              collapseRef={collapseOverlayRef}
            />
          )}
        </section>

        {/* For you lays its blocks straight into the page grid, so its first
            one can share a row with the video. */}
        {here && <section
          className={
            view === "home"
              ? "contents"
              : `flex min-w-0 flex-col ${track && view !== "results" && !(view === "next" && theater) ? "" : "lg:col-span-2"}`
          }
        >
          {view === "results" && searching && <SkeletonRows />}
          {view === "results" && error && (
            <p className="py-8 text-center text-sm text-accent">{error}</p>
          )}

          {empty && (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 py-16 text-center">
              <TbBrandYoutube className="text-label-3" size={32} />
              <p className="max-w-xs text-sm text-label-2">
                {view === "results" && !hasKey
                  ? "Add a YouTube Data API key to .env.local as NEXT_PUBLIC_YT_KEY to search."
                  : view === "results"
                    ? "Search YouTube for full songs. Picking one starts a station of similar songs."
                    : "Nothing queued yet. Search for a song to start a station."}
              </p>
            </div>
          )}

          {view === "home" &&
            (picks?.tracks.length ? (
              <>
                <section
                  className={`@container relative min-w-0 overflow-hidden rounded-sheet bg-white/5 shadow-2xl shadow-black/40 ring-1 ring-white/10 ${
                    track ? "lg:col-start-1 lg:row-start-2" : "col-span-full"
                  }`}
                >
                  {picks.tracks[0].artwork && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={picks.tracks[0].artwork}
                      alt=""
                      aria-hidden
                      className="pointer-events-none absolute inset-0 size-full scale-150 object-cover opacity-30 blur-3xl saturate-150"
                    />
                  )}
                  <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/20" />
                  <div className="relative flex h-full items-center gap-3.5 p-3 @lg:gap-5 @lg:p-[26px]">
                    {/* 173px + 26px padding twice = 225px, the height of the 400px-wide video beside it. */}
                    <Mosaic
                      tracks={picks.tracks}
                      className="size-20 shrink-0 rounded-control ring-1 ring-white/10 @lg:size-[173px] @lg:rounded-card"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold uppercase tracking-widest text-label-2 @lg:text-xxs">
                        {picks.from === "youtube"
                          ? "From your YouTube"
                          : picks.from === "mine"
                            ? "For you"
                            : "Popular now"}
                      </p>
                      <h2 className="mt-1 hidden text-3xl font-semibold tracking-tight @lg:block">
                        {greeting()}
                      </h2>
                      <p className="mt-0.5 line-clamp-2 max-w-md text-xxs text-label-2 @lg:mt-1.5 @lg:text-[15px]">
                        {picks.from === "youtube"
                          ? "YouTube Music's quick picks for you, with more like them after."
                          : picks.from === "mine"
                            ? "The songs you keep coming back to, with more like them after."
                            : "What's popular on YouTube right now. Your own picks show up here as you listen."}
                      </p>
                      <div className="mt-2.5 flex gap-2 @lg:mt-4">
                        <button
                          onClick={() => playList(picks.tracks, 0)}
                          className="flex h-9 items-center gap-1.5 rounded-control bg-accent px-4 text-xs font-semibold text-white transition hover:brightness-110 active:scale-[0.97]"
                        >
                          <TbPlayerPlayFilled size={12} />
                          Play
                        </button>
                        <button
                          onClick={() => playList(shuffled(picks.tracks), 0)}
                          className="flex h-9 items-center gap-1.5 rounded-control bg-fill px-4 text-xs font-medium text-label transition hover:bg-fill-2 active:scale-[0.97]"
                        >
                          <TbArrowsShuffle size={13} />
                          Shuffle
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                <div className="@container col-span-full min-w-0">
                <section className="mb-8">
                  <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-label-3">
                    Quick picks
                  </h2>
                  <ul className="grid grid-cols-1 gap-x-6 @2xl:grid-cols-2 @5xl:grid-cols-3">
                    {picks.tracks.map((t) => (
                      <Row
                        key={t.id}
                        track={t}
                        active={t.id === track?.id}
                        playing={t.id === track?.id && playing}
                        heard={heard(t)}
                        onPlay={() =>
                          t.id === track?.id ? toggle() : startRadio(t)
                        }
                        onAddTo={() => setAddTo(t)}
                      />
                    ))}
                  </ul>
                </section>

                {!!similar?.tracks.length && (
                  <RecentStrip
                    title={`More like ${similar.seed.title}`}
                    tracks={similar.tracks}
                    onPlay={(i) => startRadio(similar.tracks[i])}
                    heard={heard}
                  />
                )}

                {!!ytRecent.length && (
                  <RecentStrip
                    tracks={ytRecent}
                    onPlay={(i) => playList(ytRecent, i)}
                    heard={heard}
                  />
                )}

                {month && (
                  <div className="mt-8">
                    <MonthSection
                      month={month}
                      onArtist={(name) => {
                        setQuery(name);
                        search(name);
                      }}
                    />
                  </div>
                )}

                {!!top.length && (
                  <section>
                    <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-label-3">
                      Most played
                    </h2>
                    <ul>
                      {top.map(({ track: t, n }, i) => (
                        <Row
                          key={t.id}
                          track={t}
                          active={t.id === track?.id}
                          playing={t.id === track?.id && playing}
                          heard={heard(t)}
                          onPlay={() =>
                            t.id === track?.id ? toggle() : playList(topTracks, i)
                          }
                          onAddTo={() => setAddTo(t)}
                          plays={n}
                        />
                      ))}
                    </ul>
                  </section>
                )}
                </div>
              </>
            ) : (
              <div className="col-span-full flex flex-1 flex-col items-center justify-center gap-2.5 py-16 text-center">
                <TbBrandYoutube className="text-label-3" size={32} />
                <p className="max-w-xs text-sm text-label-2">
                  {hasKey
                    ? "Search for a song to start. Your favourites gather here as you listen."
                    : "Add a YouTube Data API key to .env.local as NEXT_PUBLIC_YT_KEY to search."}
                </p>
              </div>
            ))}

          {view !== "home" && !(view === "results" && searching) && (
            <ul>
              {list.map((t, i) => {
                const at = view === "results" ? -1 : index + i;
                const now = t.id === track?.id;
                return (
                  <Row
                    key={t.id}
                    track={t}
                    active={now}
                    playing={now && playing}
                    heard={heard(t)}
                    onPlay={() => {
                      if (now) return toggle();
                      if (at >= 0) return play(at);
                      startRadio(t, results);
                      switchTo("next");
                    }}
                    onAddTo={() => setAddTo(t)}
                  />
                );
              })}
            </ul>
          )}
          {view === "next" && !!queue.length && (
            <div
              ref={more}
              className="py-4 text-center text-xs text-label-2"
            >
              {radioLoading ? "Finding similar songs…" : ""}
            </div>
          )}
        </section>}
      </main>

      {active && track && (() => {
        const playerBarJsx = (extraClass?: string) => (
          <PlayerBar
            track={track}
            className={extraClass}
            playing={playing}
            onToggle={toggle}
            onOpen={() => switchTo("next")}
            time={time}
            dur={dur || track.duration || 0}
            buffered={buffered}
            onSeek={seek}
            prev={prev}
            next={next}
            shuffle={shuffle}
            toggleShuffle={toggleShuffle}
            repeat={repeatOne ? "one" : "all"}
            toggleRepeat={toggleRepeat}
            volume={volume}
            setVolume={setVolume}
            muted={muted}
            setMuted={setMuted}
          >
            {here && lyricsExpanded ? (
              <Btn
                onClick={() => collapseOverlayRef.current?.()}
                active
                label="Collapse lyrics"
              >
                <TbArrowsMinimize />
              </Btn>
            ) : (
              <Btn
                onClick={toggleUpNext}
                active={here && view === "next"}
                label="Up next (Q)"
              >
                <TbPlaylist />
              </Btn>
            )}

            <a
              href={track.appleUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open on YouTube"
              title="Open on YouTube"
              className="grid h-8 w-8 place-items-center rounded-full text-sm text-label-2 transition hover:bg-fill hover:text-label"
            >
              <TbExternalLink />
            </a>
            {mood && (
              <MixDot
                mood={mood}
                playing={playing}
                label={`${mood} mix: not ${mood.toLowerCase()}? Change this song's mood`}
                onClick={() => setMoodFor({ track })}
              />
            )}
          </PlayerBar>
        );
        return here && lyricsExpanded
          ? createPortal(playerBarJsx("!z-[200]"), document.body)
          : playerBarJsx();
      })()}

      <div
        ref={scoutHost}
        aria-hidden
        className="pointer-events-none fixed left-0 top-0 size-px overflow-hidden opacity-0"
      />

      {here && <TabBar current="youtube" />}

      {moodFor && (
        <MoodSheet
          title={moodFor.track ? `What mood is “${moodFor.track.title.split(" | ")[0]}”?` : "How are you feeling?"}
          current={
            (moodFor.track && getMoodFixes()[moodFor.track.id]) || (mood ?? undefined)
          }
          onPick={(m) => (moodFor.track ? setMood(moodFor.track, m) : playMood(m))}
          onOff={mood ? () => setMix(null) : undefined}
          onClose={() => setMoodFor(null)}
        />
      )}

      {addTo && (
        <AddToSheet
          track={addTo}
          playlists={playlists}
          onToggle={(name) => {
            const had = playlists[name]?.some((t) => t.id === addTo.id);
            editPlaylists({
              ...playlists,
              [name]: had
                ? playlists[name].filter((t) => t.id !== addTo.id)
                : [...(playlists[name] ?? []), addTo],
            });
            toast.success(
              had ? `Removed from “${name}”` : `Added to “${name}”`,
              { description: `${addTo.title} — ${addTo.artist}` },
            );
          }}
          onCreate={(want) => {
            let name = want;
            for (let i = 2; playlists[name]; i++) name = `${want} (${i})`;
            editPlaylists({ ...playlists, [name]: [addTo] });
            toast.success(`Created “${name}”`, {
              description: `${addTo.title} is in it.`,
            });
          }}
          onQueue={(mode) => enqueue(addTo, mode)}
          onClose={() => setAddTo(null)}
        />
      )}
    </div>
  );
}

/** New wave shapes per second of the song. */
const BEAT = 3;

/** Seeded heights spread from near flat to full, so short loops read as short. */
const shape = (seed: string, n: number) =>
  waveHeights(seed, n).map((h) => 0.05 + 0.95 * ((h - 0.3) / 0.7) ** 2.2);

/** Up next's wave: loops that rise and fall in place, shaped by the playhead, so a seek reshapes it. */
const EXTENSION_URL = "https://github.com/purnasth/apple-music/tree/main/extension#setup";

/** Whether plays here reach YouTube watch history, and how to make them. Desktop only: phones can't run the extension. */
function HistoryStatus({ on }: { on: boolean }) {
  return (
    <div className="group relative hidden md:block">
      <button
        aria-describedby="yt-history-card"
        className={`flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition ${
          on
            ? "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
            : "bg-accent/15 text-accent hover:bg-accent/25"
        }`}
      >
        {on ? <TbHistory size={14} /> : <TbHistoryOff size={14} />}
        YouTube history {on ? "on" : "off"}
      </button>
      <div
        id="yt-history-card"
        role="tooltip"
        className="invisible absolute left-0 top-full z-30 pt-2 opacity-0 transition group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        <div className="glass-thick w-72 overflow-hidden rounded-card text-xs text-label-2 shadow-2xl shadow-black/50 ring-1 ring-white/10">
          <div className="flex items-center gap-3 px-4 pb-3 pt-4">
            <span
              className={`grid size-9 shrink-0 place-items-center rounded-full ${
                on ? "bg-emerald-500/15 text-emerald-400" : "bg-accent/15 text-accent"
              }`}
            >
              {on ? <TbHistory size={18} /> : <TbHistoryOff size={18} />}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-label">
                {on ? "Saving to your history" : "Not saving to your history"}
              </p>
              <p>{on ? "YouTube learns from what you play." : "YouTube doesn't count plays here."}</p>
            </div>
          </div>
          {on ? (
            <ul className="space-y-2 px-4 pb-4">
              <li className="flex items-center gap-2.5">
                <TbClock size={15} className="shrink-0 text-label-3" />A song counts after 30 seconds
              </li>
              <li className="flex items-center gap-2.5">
                <TbUserCircle size={15} className="shrink-0 text-label-3" />
                For the YouTube account signed in here
              </li>
            </ul>
          ) : (
            <ol className="space-y-2 px-4 pb-4">
              {[
                "Sign in to YouTube in this browser",
                "Add the history extension (desktop Chrome)",
                "Reload this page",
              ].map((step, i) => (
                <li key={step} className="flex items-center gap-2.5">
                  <span className="grid size-4 shrink-0 place-items-center rounded-full bg-fill-2 text-[10px] font-semibold text-label">
                    {i + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          )}
          <a
            href={EXTENSION_URL}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between border-t border-separator px-4 py-2.5 font-medium text-label transition hover:bg-fill"
          >
            {on ? "How it works" : "Set up the extension"}
            <TbArrowUpRight size={14} className="text-label-3" />
          </a>
        </div>
      </div>
    </div>
  );
}

function Pulse({
  seed,
  playing,
  hue,
  clock,
}: {
  seed: string;
  playing: boolean;
  hue: number | null;
  clock: RefObject<HTMLAudioElement>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const grad = useId();
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 24;
  const step = 5;
  const n = Math.floor(w / step / 2) * 2;

  useEffect(() => {
    const path = box.current?.querySelector("path");
    if (!path || !n) return;
    const shown = shape(seed, n);
    path.setAttribute("d", loopPath(shown, step, H));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // The player's time moves in coarse steps; a local clock keeps the motion smooth.
    let t = clock.current.currentTime;
    let beat = NaN;
    let target = shown;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const real = clock.current.currentTime;
      if (playing) t += dt;
      if (!playing || Math.abs(real - t) > 0.3) t = real;
      const k = Math.floor(t * BEAT);
      if (k !== beat) target = shape(`${seed}:${(beat = k)}`, n);
      const ease = 1 - Math.exp(-dt / 0.12);
      let moved = false;
      for (let i = 0; i < n; i++) {
        const d = target[i] - shown[i];
        if (Math.abs(d) > 0.002) moved = true;
        shown[i] += d * ease;
      }
      if (moved) path.setAttribute("d", loopPath(shown, step, H));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seed, playing, n, clock]);

  const stops = waveStops(hue);
  return (
    <div
      ref={box}
      aria-hidden
      data-playing={playing || undefined}
      data-reactive=""
      className="horizon pointer-events-none absolute inset-0"
      style={{ "--glow": stops[1], "--k": 1, "--pad": "4px" } as CSSProperties}
    >
      <div className="horizon-band" style={{ height: H + 8 }}>
        <div className="horizon-line">
          <svg width={n * step} height={H} className="mx-auto block">
            <defs>
              <linearGradient id={grad} gradientUnits="userSpaceOnUse" x1="0" y1={H} x2="0" y2="0">
                {stops.map((c, i) => (
                  <stop key={i} offset={i / 2} stopColor={c} />
                ))}
              </linearGradient>
            </defs>
            <path style={{ stroke: `url(#${CSS.escape(grad)})` }} />
          </svg>
        </div>
      </div>
    </div>
  );
}

/** Under the video on Up next: what's playing, and its lyrics or, failing those, its description. */
function NowPlaying({
  track,
  clock,
  onAddTo,
  lyricsOn,
  toggleLyrics,
  playing,
  onToggle,
  prev,
  next,
  time,
  dur,
  onSeek,
  onExpandedChange,
  collapseRef,
}: {
  track: Track;
  clock: RefObject<HTMLAudioElement>;
  onAddTo: () => void;
  lyricsOn: boolean;
  toggleLyrics: () => void;
  playing: boolean;
  onToggle: () => void;
  prev: () => void;
  next: () => void;
  time: number;
  dur: number;
  onSeek: (t: number) => void;
  onExpandedChange?: (v: boolean) => void;
  collapseRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const song = songOf(track);
  const { hue } = useArtTone(track.artworkLarge ?? track.artwork);
  const [lyrics, setLyrics] = useState<boolean | null>(null);
  const [about, setAbout] = useState("");
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let gone = false;
    getLyrics(song)
      .then((l) => !gone && setLyrics(!!l))
      .catch(() => !gone && setLyrics(false));
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by track.id
  }, []);

  const showLyrics = lyrics !== false && lyricsOn;

  useEffect(() => {
    if (!showLyrics) setExpanded(false);
  }, [showLyrics]);

  useEffect(() => {
    if (collapseRef) collapseRef.current = () => setExpanded(false);
  }, [collapseRef]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  useEffect(() => {
    onExpandedChange?.(expanded && showLyrics);
  }, [expanded, showLyrics]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (showLyrics || about || !hasKey) return;
    let gone = false;
    aboutVideo(videoId(track))
      .then((d) => !gone && setAbout(d))
      .catch(() => {});
    return () => void (gone = true);
  }, [showLyrics, about, track]);

  const share = async () => {
    const url = track.appleUrl!;
    try {
      if (navigator.share) return await navigator.share({ title: track.title, url });
      await navigator.clipboard.writeText(url);
      toast.success("Link copied", { description: `${track.title} — ${track.artist}` });
    } catch {}
  };

  return (
    <div className="mt-2 hidden lg:block">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-2 text-lg font-semibold tracking-tight">
            {track.title}
          </h2>
          <p className="mt-0.5 truncate text-sm text-label-2">{track.artist}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Btn
            onClick={toggleLyrics}
            active={lyrics !== false && lyricsOn}
            label="Lyrics (Y)"
            unavailable={lyrics === false && "No lyrics for this song"}
            busy={lyrics === null && "Looking for lyrics…"}
          >
            <TbMicrophone2 />
          </Btn>
          <Btn onClick={onAddTo} label="Add to playlist or queue">
            <TbPlaylistAdd />
          </Btn>
          <Btn onClick={share} label="Share">
            <TbShare3 />
          </Btn>
          <a
            href={track.appleUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open on YouTube"
            title="Open on YouTube"
            className="grid h-8 w-8 place-items-center rounded-full text-sm text-label-2 transition hover:bg-fill hover:text-label"
          >
            <TbExternalLink />
          </a>
        </div>
      </div>

      {showLyrics && !expanded ? (
        <div className="group relative mt-2 h-[max(14rem,calc(100dvh-40rem))] [&_.lyric-line]:text-xl! [&_.lyric-plain]:text-base! [&_.lyric-text]:[--p:1]!" style={{ '--lyric-hue': hue ?? 220 } as React.CSSProperties}>
          <LyricsPanel track={song} audio={clock} />
          <button
            onClick={() => setExpanded(true)}
            aria-label="Expand lyrics"
            title="Expand lyrics"
            className="absolute right-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-full text-sm text-label-2 opacity-60 transition hover:bg-fill hover:opacity-100 hover:text-label active:scale-95"
          >
            <TbArrowsMaximize size={14} />
          </button>
        </div>
      ) : (
        about && (
          <p className="mt-3 line-clamp-[10] whitespace-pre-line text-sm text-label-2">
            {about}
          </p>
        )
      )}

      {expanded && showLyrics && createPortal(
        <div className="fixed inset-0 z-[150] flex flex-col overflow-hidden">
          {/* Same animated art backdrop as the page */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
            <Backdrop art={track.artworkLarge ?? track.artwork} playing={playing} dim={0.35} />
          </div>

          {/* Header */}
          <div className="relative flex flex-shrink-0 items-start px-12 pb-4 pt-8">
            <div>
              <p className="text-xxs font-semibold uppercase tracking-widest text-white/40">
                {track.artist}
              </p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight">
                {track.title.split(" | ")[0]}
              </h2>
            </div>
          </div>

          {/* Lyrics — force .stage-lyrics to fill the flex-1 container */}
          <div className="relative min-h-0 flex-1 [&_.stage-lyrics]:!absolute [&_.stage-lyrics]:!inset-0 [&_.lyric-line]:![font-size:clamp(1.6rem,1.4vw+0.8rem,2.6rem)] [&_.lyric-plain]:![font-size:clamp(1rem,0.8vw+0.5rem,1.5rem)] [&_.stage-lyrics-view]:!pl-12 [&_.stage-lyrics-view]:!pr-12 [&_.lyric-echo]:!px-12" style={{ '--lyric-hue': hue ?? 220 } as React.CSSProperties}>
            <LyricsPanel track={song} audio={clock} />
          </div>

          {/* Spacer so the portaled PlayerBar (z-200) has room at the bottom */}
          <div className="h-20 flex-shrink-0" />
        </div>,
        document.body
      )}
    </div>
  );
}
