import { useEffect, useState } from "react";
import { t } from "./i18n";
import { useAuth } from "./auth";
import { useStore } from "./store";
import * as learningApi from "./learning-api";
import { languages, trackProgress, firstUnfinished } from "./curriculum";

/** One language track, drawn as a continent on the home planet and as a card. */
export type WorldTrack = {
  id: string;
  name: string;
  badge: string;
  tagline: string;
  color: string;
  done: number;
  total: number | null;
  progress: number;
  href: string;
  next: string | null;
  synced: boolean;
};

/** Identity colour of each continent; kept distinct on the night background. */
export const TRACK_COLORS: Record<string, string> = {
  python: "#4fa3ff",
  javascript: "#ffd23f",
  html: "#ff7043",
  css: "#8c7cff",
  java: "#ff4f6d",
  cpp: "#2fe0c0",
  sql: "#8be36b",
};

type ServerState = { courses: learningApi.Course[]; completed: Set<string> };

/**
 * Progress for every track: Python and SQL come from the account (server),
 * the other tracks from local practice. SQL is always listed so the planet
 * keeps a stable set of continents while the catalog loads.
 */
export function useWorldTracks() {
  const { user } = useAuth();
  const { state } = useStore();
  const [server, setServer] = useState<ServerState | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([
      learningApi.courses(),
      user ? learningApi.progress() : Promise.resolve({ lessons: [], completedProblems: [] }),
    ])
      .then(([catalog, progress]) => {
        if (!active) return;
        setServer({
          courses: catalog.courses,
          completed: new Set(progress.lessons.filter((item) => item.state === "COMPLETED").map((item) => item.lessonId)),
        });
      })
      .catch(() => {
        if (active) setServer({ courses: [], completed: new Set() });
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  const serverLessons = (language: string) =>
    server?.courses.filter((course) => course.language === language).flatMap((course) => course.topics).flatMap((topic) => topic.lessons);
  const countDone = (lessons?: { id: string }[]) => lessons?.filter((lesson) => server?.completed.has(lesson.id)).length ?? 0;

  const tracks: WorldTrack[] = languages.map((language) => {
    const synced = language.id === "python";
    const saved = synced ? serverLessons("python") : undefined;
    const total = synced ? saved?.length ?? null : language.lessons.length;
    const done = synced ? countDone(saved) : trackProgress(state.practice, language);
    const next = !synced && done < language.lessons.length ? t(firstUnfinished(state.practice, language).title) : null;
    return {
      id: language.id,
      name: language.name,
      badge: language.badge,
      tagline: t(language.tagline),
      color: TRACK_COLORS[language.id] ?? "#8e99bf",
      done,
      total,
      progress: total ? Math.min(1, done / total) : 0,
      href: `#learn/${language.id}`,
      next,
      synced,
    };
  });
  const sql = serverLessons("sql");
  const sqlTotal = sql?.length || null;
  tracks.push({
    id: "sql",
    name: "SQL",
    badge: "SQL",
    tagline: t("Explore joins, aggregation and window queries with real test data."),
    color: TRACK_COLORS.sql,
    done: countDone(sql),
    total: sqlTotal,
    progress: sqlTotal ? Math.min(1, countDone(sql) / sqlTotal) : 0,
    href: "#learn/sql",
    next: null,
    synced: true,
  });
  return { tracks, loading: server === null };
}

/** Where "Continue" should lead: the first started but unfinished track, else Python. */
export function nextTrack(tracks: WorldTrack[]) {
  return (
    tracks.find((track) => track.done > 0 && track.total !== null && track.done < track.total) ??
    tracks.find((track) => track.id === "python") ??
    tracks[0]
  );
}
