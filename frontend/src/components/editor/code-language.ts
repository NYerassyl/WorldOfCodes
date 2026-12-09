/** Shared by the eager Editor shell and the lazily loaded CodeMirror chunk. */
export type CodeLanguage = "python" | "javascript" | "java" | "cpp" | "sql" | "html" | "css" | "text";
export type CursorInfo = { line: number; column: number; selected: number };

/** Indent unit per language: four spaces for Python, Java and C++, two elsewhere. */
export const INDENT: Record<CodeLanguage, string> = {
  python: "    ",
  java: "    ",
  cpp: "    ",
  javascript: "  ",
  sql: "  ",
  html: "  ",
  css: "  ",
  text: "    ",
};
