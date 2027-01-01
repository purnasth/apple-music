"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  TbBrandYoutube,
  TbLibrary,
  TbMusic,
  TbPlayerPlayFilled,
  TbPlayerTrackNextFilled,
  TbPlayerTrackPrevFilled,
} from "react-icons/tb";
import { Masthead, TabBar } from "@/components/AppNav";
import Horizon from "@/components/Horizon";
import { Logo } from "@/components/Logo";
import { Backdrop, useArtTone } from "@/components/PlayerKit";
import {
  type Track,
  current,
  fmtTime,
  getLibrary,
  getRecent,
  getSession,
  nearest,
  saveSession,
  saveSessionTime,
} from "@/lib/music";
import { isYouTube } from "@/lib/youtube";

type Play = (tracks: Track[], i: number) => void;
type Card = { track: Track; note: string; guess?: boolean; start: () => void };

const FOUR = "M58 0H92V88H108V114H92V140H62V114H0V86ZM62 88V42L31 88Z";

/** The backdrop picture: four blobs over a base colour, for the drift to stir. */
const NIGHT = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#4a0820"/><circle cx="30" cy="30" r="95" fill="#6b0f3a"/><circle cx="235" cy="60" r="80" fill="#8f1230"/><circle cx="215" cy="235" r="90" fill="#3d0a33"/><circle cx="40" cy="225" r="70" fill="#14030c"/></svg>',
)}`;

const PLACES = [
  { href: "/", name: "Library", note: "Great match", Icon: TbLibrary },
  { href: "/youtube", name: "YouTube", note: "Close enough", Icon: TbBrandYoutube },
];

/** Read top to bottom, the titles tell the story of a wrong turn. */
const STORY = ["Where Do I Go?", "nowhere fast", "Settle Down", "Be My Mistake", "I'm Coming Home"];

/** The covers as a ring: the guesses, then songs for the lost, and round the back to the last one played. */
const deck = (path: string, library: Track[], recent: Track[], play: Play): Card[] => {
  const hits = nearest(path, library);
  const guesses = hits.map((h) => h.track);
  const seen = new Set(guesses.map((t) => t.id));
  const past = recent.filter((t) => !seen.has(t.id)).slice(0, 5);
  past.forEach((t) => seen.add(t.id));
  const lost = STORY.map((title) => library.find((t) => t.title === title)).filter(
    (t): t is Track => !!t && !seen.has(t.id),
  );
  const last = getSession()?.time;
  return [
    ...hits.map((h, i) => ({ ...h, guess: true, start: () => play(guesses, i) })),
    ...lost.map((track, i) => ({ track, note: "For the lost", start: () => play(lost, i) })),
    ...past
      .map((track, i) => ({
        track,
        note: last?.id === track.id && last.t ? `Left off at ${fmtTime(last.t)}` : "Played before",
        start: () => play(past, i),
      }))
      .reverse(),
  ];
};

const still = () => () => {};

/** A fan of covers to flick through, with glass controls on the front one's edge. */
function Deck({ cards }: { cards: Card[] }) {
  const [step, setStep] = useState(0);
  const touch = useRef(0);
  const n = cards.length;
  const at = n ? ((step % n) + n) % n : 0;
  const card = cards[at];
  const skip = "grid size-8 place-items-center rounded-full transition hover:bg-white/15 active:scale-95";
  const reach = Math.min(3, Math.floor((n - 1) / 2));
  // The fade ends with the outermost cover, or at the screen's edge if that comes first.
  const edge = `min(50%, ${90 + reach * 84}px)`;
  const fade = `linear-gradient(to right, transparent calc(50% - ${edge}), #000 calc(50% - ${edge} * 0.56), #000 calc(50% + ${edge} * 0.56), transparent calc(50% + ${edge}))`;
  // White icons vanish on clear glass over a pale cover, so there the glass takes a tint.
  const pale = (useArtTone(card?.track.artwork).lum ?? 0) > 0.45;
  const tint = pale ? { backgroundColor: "rgb(107 15 42 / 0.6)" } : undefined;
  return (
    <section aria-label="Suggested songs" className="relative flex min-h-[17rem] w-full flex-col items-center justify-end">
      {card && (
        <>
          <span
            className={`absolute -top-3 z-20 rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums shadow-lg shadow-black/40 ${
              card.guess ? "bg-label text-canvas" : "liquid text-white"
            }`}
            style={card.guess ? undefined : tint}
          >
            {card.note}
          </span>
          <div
            // Taller than the covers, since the mask would cut their shadows off at its edge.
            className="nf-in relative -mx-4 -mb-20 h-60 w-screen max-w-2xl touch-pan-y [perspective:900px] [perspective-origin:50%_5rem]"
            style={{ maskImage: fade, WebkitMaskImage: fade }}
            onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
            onTouchEnd={(e) => {
              const dx = e.changedTouches[0].clientX - touch.current;
              if (Math.abs(dx) > 30) setStep(step - Math.sign(dx));
            }}
          >
            {cards.map((c, i) => {
              const ahead = (i - at + n) % n;
              const d = ahead > n / 2 ? ahead - n : ahead;
              const far = Math.abs(d);
              return (
                <button
                  key={c.track.id}
                  onClick={d ? () => setStep(step + d) : c.start}
                  aria-label={`${d ? "Show" : "Play"} ${c.track.title} by ${c.track.artist}`}
                  title={`${c.track.title} — ${c.track.artist}`}
                  disabled={far > reach}
                  className="absolute left-1/2 top-0 -ml-20 size-40 transition duration-500 ease-glide"
                  style={{
                    zIndex: 10 - far,
                    opacity: far > reach ? 0 : 1,
                    transform: d
                      ? `translateX(${Math.sign(d) * (36 + far * 84)}px) scale(${0.84 - far * 0.08}) rotateY(${-Math.sign(d) * 28}deg)`
                      : "none",
                  }}
                >
                  {c.track.artwork ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={c.track.artwork}
                      alt=""
                      className="size-full rounded-card object-cover shadow-xl shadow-black/50 ring-1 ring-white/10"
                    />
                  ) : (
                    <span className="grid size-full place-items-center rounded-card bg-elevated-2">
                      <TbMusic size={32} />
                    </span>
                  )}
                  <span
                    className={`absolute inset-0 rounded-card bg-[#2a0512] transition-opacity duration-500 ${d ? "opacity-45" : "opacity-0"}`}
                  />
                </button>
              );
            })}
          </div>
          <div
            className="liquid relative z-20 -mt-5 flex items-center rounded-full p-1 text-white transition-colors duration-500"
            style={tint}
          >
            <button className={skip} onClick={() => setStep(step - 1)} aria-label="Previous" title="Previous">
              <TbPlayerTrackPrevFilled size={14} />
            </button>
            <button
              onClick={card.start}
              aria-label={`Play ${card.track.title}`}
              title="Play"
              className="grid size-8 place-items-center rounded-full bg-white/20 shadow-[inset_0_1px_0_rgb(255_255_255/0.45)] transition hover:bg-white/35 active:scale-95"
            >
              <TbPlayerPlayFilled size={15} />
            </button>
            <button className={skip} onClick={() => setStep(step + 1)} aria-label="Next" title="Next">
              <TbPlayerTrackNextFilled size={14} />
            </button>
          </div>
          <div className="relative z-30 mt-2.5 w-full max-w-64 text-center" aria-live="polite">
            <p className="truncate text-[13px] font-medium">{card.track.title}</p>
            <p className="truncate text-[11px] text-white/70">{card.track.artist}</p>
          </div>
        </>
      )}
      <nav aria-label="Other places to look" className="mt-4 grid w-full max-w-[22.5rem] grid-cols-2 gap-2">
        {PLACES.map(({ href, name, note, Icon }) => (
          <Link
            key={href}
            href={href}
            className="flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white/8 text-[11px] font-medium text-white/90 ring-1 ring-inset ring-white/15 transition hover:bg-white/15 hover:text-white active:scale-[0.97] sm:text-xs"
          >
            <Icon size={15} />
            {name}
            <span className="font-normal text-white/70">{note}</span>
          </Link>
        ))}
      </nav>
    </section>
  );
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The 404 page: hears out the wrong address and offers the nearest songs, and the last ones played. */
export default function NotFound() {
  const router = useRouter();
  const path = useSyncExternalStore(still, () => safeDecode(location.pathname), () => "");
  const [library, setLibrary] = useState<Track[]>([]);
  const [recent, setRecent] = useState<Track[]>([]);
  const none = useRef(null);
  // Horizon measures the screen on its first render, which a prerender does not have.
  const mounted = useSyncExternalStore(still, () => true, () => false);

  useEffect(() => {
    getLibrary().then((lib) => {
      setLibrary(lib);
      setRecent(current(getRecent(), lib).filter((t) => !isYouTube(t)));
    });
  }, []);

  const play: Play = (tracks, i) => {
    if (!tracks[i]) return router.push("/");
    const last = getSession();
    // The song it stopped on: leave its queue and position alone, so it picks up there.
    if (last?.queue[last.index]?.id === tracks[i].id) return router.push("/#play");
    saveSession({
      volume: 1,
      muted: false,
      shuffle: false,
      repeat: "all",
      ...last,
      queue: tracks,
      index: i,
    });
    saveSessionTime(tracks[i].id, 0);
    router.push("/#play");
  };

  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-x-clip text-white [--color-accent:#fff] [--color-label-2:rgb(255_255_255/0.8)] [--color-label-3:rgb(255_255_255/0.8)]">
      <div className="pointer-events-none fixed inset-x-0 bottom-14 top-0 -z-10 sm:bottom-0">
        <Backdrop art={NIGHT} playing dim={0.28} />
        {mounted && (
          <div className="[@media(height<44rem)]:hidden">
            <Horizon
              track={{ id: "404", title: "", artist: "" } as Track}
              playing
              hue={352}
              analyser={none}
              audio={none}
            />
          </div>
        )}
      </div>
      <Masthead clear>{null}</Masthead>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 pb-32 pt-4 sm:px-6 sm:pb-24">
        <div role="img" aria-label="404" className="relative grid size-44 place-items-center">
          <span
            aria-hidden
            className="nf-lamp absolute left-1/2 top-1/2 size-[44rem] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(closest-side,rgb(250_36_60/0.85),rgb(255_46_136/0.4)_45%,transparent)]"
          />
          {[1, 1.7, 2.5, 3.4].map((s, i) => (
            <span key={s} className="absolute inset-0" style={{ scale: s }} aria-hidden>
              <span className="nf-ring block size-full rounded-full bg-white/[0.07]" style={{ animationDelay: `${i * 0.35}s` }} />
            </span>
          ))}
          <div className="relative">
            <Logo size={132} className="nf-lost size-[114px] text-white drop-shadow-2xl sm:size-[132px]" />
            {["right-full mr-1 sm:mr-2", "left-full ml-1 sm:ml-2"].map((side) => (
              <svg
                key={side}
                viewBox="0 0 108 140"
                aria-hidden
                className={`absolute top-[4.55%] h-[90.9%] w-auto max-w-none drop-shadow-2xl ${side}`}
              >
                <path d={FOUR} fill="#fff" fillRule="evenodd" />
              </svg>
            ))}
          </div>
        </div>
        <div className="relative">
          <h2 className="text-center text-2xl font-semibold tracking-tight sm:text-3xl">A little off-key</h2>
          <p className="mx-auto mt-2 max-w-xs text-balance text-center text-sm text-white/75">
            You hummed{" "}
            <span className="inline-block max-w-48 truncate align-bottom font-medium text-white">{path || "a link"}</span>, but we
            can’t place the tune. Was it one of these?
          </p>
        </div>
        <Deck cards={deck(path, library, recent, play)} />
      </main>
      <TabBar />
    </div>
  );
}
