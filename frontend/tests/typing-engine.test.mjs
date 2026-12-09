import test from "node:test";
import assert from "node:assert/strict";
import { AUTO, CORRECT, WRONG, accuracy, begin, consistency, erase, isDone, press, tab, tally, wordsPerMinute } from "../src/lib/typing-engine.mjs";
import { SNIPPETS, TYPING_LANGUAGES } from "../src/lib/typing-snippets.ts";

const typeAll = (state, text) => [...text].reduce((current, key) => press(current, key), state);

test("correct keys light up, wrong keys are marked and counted", () => {
  let state = typeAll(begin("print(1)"), "prunt(1)");
  assert.ok(isDone(state));
  assert.deepEqual(tally(state), { correct: 7, wrong: 1, missed: 0 });
  assert.equal(state.marks[2], WRONG);
  assert.equal(state.errors, 1);
  assert.equal(Math.round(accuracy(state.keystrokes, state.errors)), 88);
});

test("Enter skips the next line's indentation, Backspace takes it all back", () => {
  let state = typeAll(begin("if x:\n    y"), "if x:\n");
  assert.equal(state.index, 10);
  assert.deepEqual(state.marks.slice(6, 10), [AUTO, AUTO, AUTO, AUTO]);
  state = erase(state);
  assert.equal(state.index, 5, "the line break and its indentation are removed together");
  assert.equal(state.marks[5], 0);
});

test("Tab types expected tabs or up to four expected spaces", () => {
  const spaces = tab(begin("    x"));
  assert.equal(spaces.index, 4);
  assert.ok(spaces.marks.slice(0, 4).every((mark) => mark === CORRECT));
  const tabbed = tab(begin("\tx"));
  assert.equal(tabbed.index, 1);
  assert.equal(tabbed.marks[0], CORRECT);
});

test("Ctrl+Backspace deletes back to the start of the word", () => {
  const state = erase(typeAll(begin("let total = 1"), "let tot"), true);
  assert.equal(state.index, 4);
});

test("speed and consistency follow the usual formulas", () => {
  assert.equal(wordsPerMinute(250, 60000), 50);
  assert.equal(consistency([60, 60, 60]), 100);
  assert.ok(consistency([10, 90]) < 30);
});

test("every typing language has snippets, and Go keeps its tabs", () => {
  for (const language of TYPING_LANGUAGES) assert.ok((SNIPPETS[language.id] ?? []).length >= 3, language.id);
  assert.ok(SNIPPETS.go.some((code) => code.includes("\t")));
  for (const list of Object.values(SNIPPETS)) for (const code of list) assert.ok(!code.endsWith("\n") && !/[ \t]+$/m.test(code), "no trailing whitespace to type");
});
