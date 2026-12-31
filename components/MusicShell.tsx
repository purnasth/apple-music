"use client";

import {
  Dispatch,
  SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import Home from "@/components/Home";
import YouTube from "@/components/YouTube";
import type { Playlists, Plays, Track } from "@/lib/music";
import type { Source, YtSession } from "@/lib/youtube";

export type ViewProps = {
  /** This view's page is the one open. */
  here: boolean;
  /** This view's player has the player bar and the keys. */
  active: boolean;
  onPlaying: (source: Source, on: boolean) => void;
  playlists: Playlists;
  setPlaylists: Dispatch<SetStateAction<Playlists>>;
  recent: Track[];
  setRecent: Dispatch<SetStateAction<Track[]>>;
  plays: Plays;
  setPlays: Dispatch<SetStateAction<Plays>>;
};

/**
 * Keeps the library and YouTube views mounted across navigation: each owns its
 * player, so unmounting one stops its music.
 */
export default function MusicShell() {
  const page: Source = usePathname().startsWith("/youtube") ? "youtube" : "library";
  const [seen, setSeen] = useState<Source[]>([page]);
  if (!seen.includes(page)) setSeen([...seen, page]);

  const [owner, setOwner] = useState<Source>(page);
  const sounding = useRef<Source | null>(null);
  const onPlaying = useCallback((source: Source, on: boolean) => {
    if (on) {
      sounding.current = source;
      setOwner(source);
    } else if (sounding.current === source) sounding.current = null;
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
    if (!sounding.current) setOwner(page);
  }, [page]);

  const [ytPick, setYtPick] = useState<YtSession | null>(null);
  const [playlists, setPlaylists] = useState<Playlists>({});
  const [recent, setRecent] = useState<Track[]>([]);
  const [plays, setPlays] = useState<Plays>({});

  const props = (source: Source): ViewProps => ({
    here: page === source,
    active: owner === source,
    onPlaying,
    playlists,
    setPlaylists,
    recent,
    setRecent,
    plays,
    setPlays,
  });

  return (
    <>
      {seen.includes("library") && (
        <Home {...props("library")} playOnYouTube={setYtPick} />
      )}
      {seen.includes("youtube") && (
        <YouTube {...props("youtube")} pick={ytPick} />
      )}
    </>
  );
}
