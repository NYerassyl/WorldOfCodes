import { useEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../../lib/i18n";
import type { WorldTrack } from "../../lib/world-tracks";
import type { PlanetHandle, PlanetLayout } from "./planet-scene";
import { useReducedMotion } from "../battle/arena-fx";

/** Practice modes orbit the planet as moons; each label is a link. */
const MOONS = [
  { id: "moon-duel", href: "#duel", label: t("Duel Arena"), color: "#ff6b2c", radius: 2.3, tilt: 0.42, speed: 0.21, phase: 0.6 },
  { id: "moon-algorithms", href: "#algorithms", label: t("Challenges"), color: "#ffc94a", radius: 2.65, tilt: -0.32, speed: 0.15, phase: 2.5 },
  { id: "moon-copy", href: "#copy", label: t("Typing Lab"), color: "#3ec5ff", radius: 3.0, tilt: 0.16, speed: 0.11, phase: 4.4 },
];

function supportsWebGL() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

const continentsOf = (tracks: WorldTrack[]) => tracks.map(({ id, color, progress }) => ({ id, color, progress }));

/** Space the canvas may take to the right of the hero (the page margin), unless the hero clips. */
function bleedFor(hero: HTMLElement | null) {
  if (!hero) return 0;
  const style = getComputedStyle(hero);
  if (style.overflowX !== "visible") return 0;
  return Math.max(0, Math.floor(document.documentElement.clientWidth - hero.getBoundingClientRect().right));
}

/** The planet column inside the canvas, and the part of the canvas on screen. */
function measure(canvasHost: HTMLElement, column: HTMLElement): PlanetLayout {
  const canvas = canvasHost.getBoundingClientRect();
  const box = column.getBoundingClientRect();
  const hero = canvasHost.closest<HTMLElement>(".world-hero");
  const clip = hero && getComputedStyle(hero).overflowX !== "visible" ? hero.getBoundingClientRect() : null;
  const viewRight = document.documentElement.clientWidth;
  return {
    frame: { x: box.left - canvas.left, y: box.top - canvas.top, w: box.width, h: box.height },
    visible: {
      left: Math.max(0, (clip?.left ?? 0) - canvas.left),
      right: Math.min(canvas.width, (clip?.right ?? viewRight) - canvas.left, viewRight - canvas.left),
      top: 0,
      bottom: canvas.height,
    },
  };
}
const percent = (track: WorldTrack) => Math.round(track.progress * 100);

/**
 * Interactive globe of code glyphs. three.js loads only here, on demand. When
 * WebGL is missing the page keeps a calm CSS orb; the track list next to the
 * planet is the accessible way to reach every course either way.
 */
export default function CodePlanet({ tracks }: { tracks: WorldTrack[] }) {
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const labels = useRef(new Map<string, HTMLElement>());
  const planet = useRef<PlanetHandle | null>(null);
  const latest = useRef(tracks);
  latest.current = tracks;
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [hover, setHover] = useState<string | null>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    if (!supportsWebGL()) {
      setStatus("failed");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    // The canvas covers the whole hero (and the page margin to its right), so
    // moons and stars never stop at an invisible edge.
    const bleed = () => root.current?.style.setProperty("--planet-bleed", `${bleedFor(container.closest<HTMLElement>(".world-hero"))}px`);
    bleed();
    window.addEventListener("resize", bleed);
    import("./planet-scene")
      .then(({ mountPlanet }) =>
        mountPlanet(container, {
          continents: continentsOf(latest.current),
          satellites: MOONS,
          labels: () => labels.current,
          layout: () => (column.current ? measure(container, column.current) : null),
          reducedMotion: reduced,
          onHover: setHover,
          onSelect: (id) => {
            const track = latest.current.find((item) => item.id === id);
            if (track) location.hash = track.href;
          },
        }),
      )
      .then((handle) => {
        if (cancelled) {
          handle.dispose();
          return;
        }
        planet.current = handle;
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("failed");
      });
    return () => {
      cancelled = true;
      window.removeEventListener("resize", bleed);
      planet.current?.dispose();
      planet.current = null;
    };
  }, [reduced]);

  const signature = tracks.map((track) => `${track.id}:${track.progress.toFixed(3)}`).join("|");
  useEffect(() => {
    planet.current?.update(continentsOf(latest.current));
  }, [signature, status]);

  const bind = (id: string) => (element: HTMLElement | null) => {
    if (element) labels.current.set(id, element);
    else labels.current.delete(id);
  };

  return (
    <div ref={root} className={`planet is-${status}`}>
      <div ref={host} className="planet-stage" />
      <div className="planet-labels" aria-hidden="true">
        {tracks.map((track) => (
          <a
            key={track.id}
            ref={bind(track.id)}
            className={`planet-label${hover === track.id ? " is-hover" : ""}`}
            href={track.href}
            tabIndex={-1}
            data-visible="false"
            style={{ "--track": track.color } as CSSProperties}
          >
            <span className="planet-label-dot" />
            <span className="planet-label-name">{track.name}</span>
            <span className="planet-label-value">{percent(track)}%</span>
          </a>
        ))}
        {MOONS.map((moon) => (
          <a
            key={moon.id}
            ref={bind(moon.id)}
            className="planet-moon"
            href={moon.href}
            tabIndex={-1}
            data-visible="false"
            style={{ "--track": moon.color } as CSSProperties}
          >
            {moon.label}
          </a>
        ))}
      </div>
      <div ref={column} className="planet-frame">
        {status !== "ready" && (
          <div className="planet-fallback" aria-hidden="true">
            <span className="planet-orb" />
          </div>
        )}
        {status === "ready" && <p className="planet-hint">{t("Drag to turn the planet. Click a continent to open its course.")}</p>}
      </div>
    </div>
  );
}
