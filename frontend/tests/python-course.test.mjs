// The Python course promises in docs/PYTHON_COURSE.md: the markdown subset
// renderer and the unlock/completion helpers.
import test from "node:test";
import assert from "node:assert/strict";
import { parseMarkdown, parseInline } from "../src/lib/python-markdown.mjs";
import {
  buildTopics,
  courseStats,
  isTopicCompleted,
  isTopicUnlocked,
  moduleStats,
  quizPassed,
  resumeTopic,
} from "../src/lib/python-course.mjs";

const text = (tokens) => tokens.filter((token) => token.type === "text").map((token) => token.text).join("");
const types = (tokens) => tokens.map((token) => token.type);

test("markdown headings keep only # and ##, deeper hashes stay text", () => {
  const blocks = parseMarkdown("# Meet Python\n\n## Values and names\n\n### 三\n");
  assert.deepEqual(blocks, [
    { type: "heading", level: 1, text: "Meet Python" },
    { type: "heading", level: 2, text: "Values and names" },
    { type: "paragraph", text: "### 三" },
  ]);
});

test("paragraphs keep their line breaks and blank lines split them", () => {
  const blocks = parseMarkdown("first line\nsecond line\n\nnext\n");
  assert.deepEqual(blocks, [
    { type: "paragraph", text: "first line\nsecond line" },
    { type: "paragraph", text: "next" },
  ]);
});

test("dash and numbered lists become list blocks", () => {
  const blocks = parseMarkdown("- one\n- two\n\n1. first\n2. second\n");
  assert.deepEqual(blocks, [
    { type: "list", ordered: false, items: ["one", "two"] },
    { type: "list", ordered: true, items: ["first", "second"] },
  ]);
});

test("python fences keep the language and code span lines", () => {
  const [block] = parseMarkdown("```python\nfor n in range(3):\n    print(n)\n```\n");
  assert.deepEqual(block, { type: "code", lang: "python", code: "for n in range(3):\n    print(n)" });
});

test("a text fence ending with an empty line keeps that empty line", () => {
  const [block] = parseMarkdown("```text\nhello\n\n```\n");
  assert.equal(block.type, "code");
  assert.equal(block.lang, "text");
  assert.equal(block.code, "hello\n");
});

test("raw HTML and markdown tables stay text, never markup", () => {
  const blocks = parseMarkdown("<b>bold</b>\n\n| a | b |\n| - | - |\n");
  assert.deepEqual(blocks, [
    { type: "paragraph", text: "<b>bold</b>" },
    { type: "paragraph", text: "| a | b |\n| - | - |" },
  ]);
  assert.deepEqual(types(parseInline("<b>bold</b>")), ["text"]);
});

test("inline code, bold and italic become tokens", () => {
  const tokens = parseInline("Use `print()` and **always** *indent* it.");
  assert.deepEqual(tokens, [
    { type: "text", text: "Use " },
    { type: "code", text: "print()" },
    { type: "text", text: " and " },
    { type: "strong", text: "always" },
    { type: "text", text: " " },
    { type: "em", text: "indent" },
    { type: "text", text: " it." },
  ]);
});

test("italic with an apostrophe is not mistaken for a new span", () => {
  const tokens = parseInline("*Monty Python's Flying Circus* is the name.");
  assert.deepEqual(tokens[0], { type: "em", text: "Monty Python's Flying Circus" });
  assert.equal(text(tokens.slice(1)), " is the name.");
});

test("multiplication inside a sentence stays plain text", () => {
  const tokens = parseInline("2 * 2 * 2 equals 8");
  assert.deepEqual(types(tokens), ["text"]);
  assert.equal(text(tokens), "2 * 2 * 2 equals 8");
});

test("a code span wins over emphasis at the same position", () => {
  assert.deepEqual(parseInline("`*a*`"), [{ type: "code", text: "*a*" }]);
  assert.deepEqual(parseInline("**bold `x`**"), [{ type: "strong", text: "bold `x`" }]);
});

test("the first topic is open without any progress", () => {
  assert.equal(isTopicUnlocked(undefined, undefined), true);
});

test("a topic unlocks when the previous topic's quiz was passed", () => {
  assert.equal(isTopicUnlocked(undefined, true), true);
  assert.equal(isTopicUnlocked({ quizPassed: false }, true), true);
  assert.equal(isTopicUnlocked(undefined, false), false);
  assert.equal(isTopicUnlocked({ unlocked: false, quizPassed: true }, true), false);
  assert.equal(isTopicUnlocked({ unlocked: true, quizPassed: false }, false), true);
});

test("across a module border the previous topic still drives the lock", () => {
  const course = {
    topics: [
      { id: "m1", title: "One", lessons: [{ id: "a", title: "A" }, { id: "b", title: "B" }] },
      { id: "m2", title: "Two", lessons: [{ id: "c", title: "C" }] },
    ],
  };
  const progress = { lessons: [{ lessonId: "a", state: "COMPLETED" }] };
  const topics = buildTopics(course, progress);
  assert.deepEqual(topics.map((topic) => [topic.id, topic.unlocked, topic.completed]), [
    ["a", true, true],
    ["b", true, false],
    ["c", false, false],
  ]);
});

test("an intro topic completes on the quiz alone, others need every exercise", () => {
  assert.equal(isTopicCompleted({ quizPassed: true, exercisesTotal: 0, exercisesDone: 0 }), true);
  assert.equal(isTopicCompleted({ quizPassed: true, exercisesTotal: 3, exercisesDone: 2 }), false);
  assert.equal(isTopicCompleted({ quizPassed: true, exercisesTotal: 3, exercisesDone: 3 }), true);
  assert.equal(isTopicCompleted({ quizPassed: false, exercisesTotal: 0 }), false);
  assert.equal(isTopicCompleted({ state: "COMPLETED", exercisesTotal: 1, exercisesDone: 0 }), false);
});

test("legacy progress rows are read through their state", () => {
  assert.equal(quizPassed({ state: "COMPLETED" }), true);
  assert.equal(quizPassed({ state: "STARTED" }), false);
});

test("buildTopics flattens ten modules in order and keeps module titles", () => {
  const modules = Array.from({ length: 10 }, (_, index) => ({
    id: `m${index}`,
    title: `Module ${index + 1}`,
    lessons: Array.from({ length: index === 0 ? 3 : 6 }, (_, at) => ({ id: `t${index}-${at}`, title: `Topic ${index}-${at}` })),
  }));
  const topics = buildTopics({ topics: modules }, null);
  assert.equal(topics.length, 57);
  assert.equal(topics[0].moduleTitle, "Module 1");
  assert.equal(topics.at(-1).moduleTitle, "Module 10");
  assert.deepEqual(topics.map((topic) => topic.index), topics.map((_, index) => index));
  assert.equal(topics[8].completed, false);
});

test("module and course stats count completed topics only", () => {
  const topics = [
    { id: "a", moduleId: "m1", completed: true },
    { id: "b", moduleId: "m1", completed: false },
    { id: "c", moduleId: "m2", completed: true },
  ];
  assert.deepEqual(moduleStats(topics, "m1"), { done: 1, total: 2 });
  assert.deepEqual(courseStats(topics), { done: 2, total: 3 });
});

test("resume picks the first open unfinished topic, then the first topic", () => {
  const topics = [
    { id: "a", unlocked: true, completed: true },
    { id: "b", unlocked: true, completed: false },
    { id: "c", unlocked: false, completed: false },
  ];
  assert.equal(resumeTopic(topics).id, "b");
  assert.equal(resumeTopic([{ id: "a", unlocked: true, completed: true }]).id, "a");
  assert.equal(resumeTopic([]), null);
});
