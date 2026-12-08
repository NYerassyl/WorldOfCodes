import { useEffect, useRef, useState } from "react";

/** Wall clock that ticks only while `enabled`. */
export function useNow(intervalMs: number, enabled = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, enabled]);
  return now;
}

const REDUCED = "(prefers-reduced-motion: reduce)";
export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof matchMedia === "function" && matchMedia(REDUCED).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(REDUCED);
    const change = () => setReduced(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return reduced;
}

export function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

export function usePrevious<T>(value: T) {
  const ref = useRef<T | undefined>(undefined);
  useEffect(() => {
    ref.current = value;
  });
  return ref.current;
}

/** Eases a number from `from` to `target`; jumps straight to the target when motion is off. */
export function useAnimatedNumber(
  target: number,
  { from, duration = 1200, delay = 0, enabled = true }: { from?: number; duration?: number; delay?: number; enabled?: boolean } = {},
) {
  const [value, setValue] = useState(enabled && from !== undefined ? from : target);
  useEffect(() => {
    if (!enabled || from === undefined || from === target) {
      setValue(target);
      return;
    }
    setValue(from);
    let frame = 0;
    let begin = 0;
    const timer = setTimeout(() => {
      const step = (time: number) => {
        if (!begin) begin = time;
        const progress = Math.min(1, (time - begin) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        setValue(from + (target - from) * eased);
        if (progress < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    }, delay);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [target, from, duration, delay, enabled]);
  return value;
}

/** Sets a short-lived flag when `key` changes (after the first render), for one-shot CSS effects. */
export function usePulse(key: unknown, ms = 700) {
  const [active, setActive] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setActive(true);
    const timer = setTimeout(() => setActive(false), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return active;
}

const GLYPHS = ["{", "}", ";", "</>", "=>", "()", "[]", "01", "if", "#", "&&"];

/**
 * Code confetti: paper strips mixed with code glyphs, drawn on a throwaway
 * canvas over `host`. Returns a cleanup function. Callers skip it when the
 * player prefers reduced motion.
 */
export function launchConfetti(host: HTMLElement, colors: string[], { count = 150, duration = 2800 } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "arena-confetti";
  canvas.setAttribute("aria-hidden", "true");
  host.appendChild(canvas);
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, host.clientWidth * ratio);
  canvas.height = Math.max(1, host.clientHeight * ratio);
  const context = canvas.getContext("2d");
  if (!context) {
    canvas.remove();
    return () => {};
  }
  const width = canvas.width;
  const height = canvas.height;
  const pieces = Array.from({ length: count }, (_, index) => ({
    x: width / 2 + (Math.random() - 0.5) * width * 0.25,
    y: height * 0.32,
    vx: (Math.random() - 0.5) * 16 * ratio,
    vy: (-Math.random() * 15 - 5) * ratio,
    gravity: (0.3 + Math.random() * 0.18) * ratio,
    size: (7 + Math.random() * 7) * ratio,
    spin: Math.random() * Math.PI,
    spinSpeed: (Math.random() - 0.5) * 0.32,
    color: colors[index % colors.length],
    glyph: index % 4 === 0 ? GLYPHS[index % GLYPHS.length] : null,
  }));
  let frame = 0;
  const start = performance.now();
  const draw = (time: number) => {
    const progress = (time - start) / duration;
    context.clearRect(0, 0, width, height);
    context.globalAlpha = Math.max(0, 1 - Math.max(0, progress - 0.65) / 0.35);
    for (const piece of pieces) {
      piece.vx *= 0.985;
      piece.vy += piece.gravity;
      piece.x += piece.vx;
      piece.y += piece.vy;
      piece.spin += piece.spinSpeed;
      context.save();
      context.translate(piece.x, piece.y);
      context.rotate(piece.spin);
      context.fillStyle = piece.color;
      if (piece.glyph) {
        context.font = `700 ${Math.round(piece.size * 1.5)}px "JetBrains Mono Variable", monospace`;
        context.fillText(piece.glyph, 0, 0);
      } else {
        context.fillRect(-piece.size / 2, -piece.size / 4, piece.size, (piece.size / 2) * Math.abs(Math.cos(piece.spin * 2)) + 1);
      }
      context.restore();
    }
    if (progress < 1) frame = requestAnimationFrame(draw);
    else canvas.remove();
  };
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    canvas.remove();
  };
}
