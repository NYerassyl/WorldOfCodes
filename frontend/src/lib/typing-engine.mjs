// Typing Lab engine: one cursor over the target code. Each key either matches
// the next character (correct) or not (wrong, shown in red); Backspace takes
// it back. Enter on a line end also skips the next line's indentation, which
// counts as neither typed nor correct. Pure functions, so the page and the
// tests share the same rules.

export const UNTYPED = 0;
export const CORRECT = 1;
export const WRONG = 2;
export const AUTO = 3;

/**
 * @typedef {{ target: string, marks: number[], typed: string[], index: number, keystrokes: number, errors: number }} TypingState
 */

/** @param {string} target @returns {TypingState} */
export function begin(target) {
  return { target, marks: Array(target.length).fill(UNTYPED), typed: Array(target.length).fill(""), index: 0, keystrokes: 0, errors: 0 };
}

/** @param {TypingState} state */
export const isDone = (state) => state.index >= state.target.length;

/** @param {TypingState} state @param {string} key @returns {TypingState} */
export function press(state, key) {
  if (isDone(state)) return state;
  const marks = state.marks.slice();
  const typed = state.typed.slice();
  const expected = state.target[state.index];
  const ok = key === expected;
  marks[state.index] = ok ? CORRECT : WRONG;
  typed[state.index] = key;
  let index = state.index + 1;
  // A correct line break lands on the first real character of the next line.
  if (ok && key === "\n") {
    while (index < state.target.length && (state.target[index] === " " || state.target[index] === "\t")) {
      marks[index] = AUTO;
      index += 1;
    }
  }
  return { ...state, marks, typed, index, keystrokes: state.keystrokes + 1, errors: state.errors + (ok ? 0 : 1) };
}

/** Tab types a tab where one is expected, otherwise up to four expected spaces. @param {TypingState} state */
export function tab(state) {
  if (isDone(state)) return state;
  if (state.target[state.index] === "\t") return press(state, "\t");
  if (state.target[state.index] !== " ") return press(state, "\t");
  let next = state;
  for (let step = 0; step < 4 && !isDone(next) && next.target[next.index] === " "; step += 1) next = press(next, " ");
  return next;
}

/**
 * Backspace removes the last typed character; at the start of an auto-indented
 * line it also removes the indentation and the line break. With `word`, it
 * removes back to the previous space or line start (Ctrl/Alt + Backspace).
 * @param {TypingState} state @param {boolean} [word]
 * @returns {TypingState}
 */
export function erase(state, word = false) {
  if (state.index === 0) return state;
  const marks = state.marks.slice();
  const typed = state.typed.slice();
  let index = state.index;
  const back = () => {
    index -= 1;
    marks[index] = UNTYPED;
    typed[index] = "";
  };
  while (index > 0 && marks[index - 1] === AUTO) back();
  if (index > 0) back();
  if (word) {
    while (index > 0 && state.target[index - 1] !== " " && state.target[index - 1] !== "\n" && marks[index - 1] !== AUTO) back();
  }
  return { ...state, marks, typed, index };
}

/** @param {TypingState} state */
export function tally(state) {
  let correct = 0;
  let wrong = 0;
  let missed = 0;
  state.marks.forEach((mark, index) => {
    if (mark === CORRECT) correct += 1;
    else if (mark === WRONG) wrong += 1;
    else if (mark === UNTYPED && index < state.target.length) missed += 1;
  });
  return { correct, wrong, missed };
}

/** Net words per minute: correct characters / 5 per minute. @param {number} chars @param {number} ms */
export const wordsPerMinute = (chars, ms) => (ms > 0 ? chars / 5 / (ms / 60000) : 0);

/** Share of keystrokes that were right the first time. @param {number} keystrokes @param {number} errors */
export const accuracy = (keystrokes, errors) => (keystrokes > 0 ? Math.max(0, ((keystrokes - errors) / keystrokes) * 100) : 100);

/** 100 minus the coefficient of variation of per-second speeds, kept in 0..100. @param {number[]} samples */
export function consistency(samples) {
  const values = samples.filter((value) => Number.isFinite(value));
  if (values.length < 2) return 100;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean <= 0) return 0;
  const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  return Math.max(0, Math.min(100, 100 * (1 - deviation / mean)));
}
