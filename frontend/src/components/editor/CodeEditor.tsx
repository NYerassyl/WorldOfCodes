import { useEffect, useRef } from "react";
import { Compartment, EditorSelection, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder as placeholderText,
  rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, insertNewlineAndIndent } from "@codemirror/commands";
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentService,
  indentUnit,
  syntaxHighlighting,
  type LanguageSupport,
} from "@codemirror/language";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completeAnyWord,
  completeFromList,
  completionKeymap,
  snippetCompletion,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { python, pythonLanguage } from "@codemirror/lang-python";
import { javascript, javascriptLanguage } from "@codemirror/lang-javascript";
import { java, javaLanguage } from "@codemirror/lang-java";
import { cpp, cppLanguage } from "@codemirror/lang-cpp";
import { sql } from "@codemirror/lang-sql";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";

import { INDENT, type CodeLanguage, type CursorInfo } from "./code-language";

// ---------- completions: keywords and competitive-programming snippets ----------
const words = (list: string, type: string) => list.split(" ").map((label) => ({ label, type }));

const PYTHON_SNIPPETS = [
  snippetCompletion("n = int(input())", { label: "inp", detail: "read one integer", type: "text" }),
  snippetCompletion("${a} = list(map(int, input().split()))", { label: "inl", detail: "read a line of integers", type: "text" }),
  snippetCompletion("${a}, ${b} = map(int, input().split())", { label: "inm", detail: "read several integers", type: "text" }),
  snippetCompletion("import sys\ninput = sys.stdin.readline\n", { label: "fastio", detail: "fast input", type: "text" }),
  snippetCompletion("for ${i} in range(${n}):\n\t${}", { label: "fori", detail: "for loop", type: "keyword" }),
  snippetCompletion("def ${name}(${params}):\n\t${}", { label: "def", detail: "function", type: "keyword" }),
  snippetCompletion("if __name__ == \"__main__\":\n\t${main()}", { label: "ifmain", detail: "entry point", type: "keyword" }),
];
const JS_SNIPPETS = [
  snippetCompletion("const lines = require(\"fs\").readFileSync(0, \"utf8\").trim().split(\"\\n\");\n", { label: "readall", detail: "read all of stdin", type: "text" }),
  snippetCompletion("const ${nums} = lines[${0}].split(\" \").map(Number);", { label: "nums", detail: "parse a line of numbers", type: "text" }),
  snippetCompletion("for (let ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}", { label: "fori", detail: "for loop", type: "keyword" }),
  snippetCompletion("console.log(${});", { label: "log", detail: "print a line", type: "function" }),
];
const JAVA_SNIPPETS = [
  snippetCompletion(
    "import java.util.*;\nimport java.io.*;\n\npublic class Main {\n\tpublic static void main(String[] args) throws IOException {\n\t\tBufferedReader in = new BufferedReader(new InputStreamReader(System.in));\n\t\t${}\n\t}\n}\n",
    { label: "main", detail: "program template", type: "class" },
  ),
  snippetCompletion("System.out.println(${});", { label: "sout", detail: "print a line", type: "function" }),
  snippetCompletion("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}", { label: "fori", detail: "for loop", type: "keyword" }),
  snippetCompletion("StringTokenizer ${st} = new StringTokenizer(in.readLine());", { label: "tok", detail: "split a line", type: "text" }),
  snippetCompletion("Integer.parseInt(${st}.nextToken())", { label: "nexti", detail: "next integer", type: "function" }),
];
const CPP_SNIPPETS = [
  snippetCompletion(
    "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n\tios::sync_with_stdio(false);\n\tcin.tie(nullptr);\n\t${}\n\treturn 0;\n}\n",
    { label: "main", detail: "program template", type: "class" },
  ),
  snippetCompletion("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}", { label: "fori", detail: "for loop", type: "keyword" }),
  snippetCompletion("vector<${int}> ${a}(${n});", { label: "vec", detail: "vector", type: "type" }),
  snippetCompletion("long long", { label: "ll", detail: "64-bit integer", type: "type" }),
  snippetCompletion("cout << ${} << '\\n';", { label: "cout", detail: "print a line", type: "function" }),
];
const JAVA_WORDS = words(
  "abstract boolean break byte case catch char class continue default do double else enum extends final finally float for if implements import instanceof int interface long new null package private protected public return short static super switch this throw throws try void while var true false String Integer Long Math List ArrayList Map HashMap Set HashSet Arrays Collections Scanner StringBuilder",
  "keyword",
);
const CPP_WORDS = words(
  "auto bool break case char class const continue default do double else enum false float for if include int long namespace nullptr return short signed sizeof static struct switch template true typedef unsigned using void while vector string map set unordered_map unordered_set pair queue stack deque priority_queue sort reverse min max swap cin cout endl getline",
  "keyword",
);

const completions: Record<string, CompletionSource[]> = {
  python: [completeFromList(PYTHON_SNIPPETS)],
  javascript: [completeFromList(JS_SNIPPETS)],
  java: [completeFromList([...JAVA_SNIPPETS, ...JAVA_WORDS]), completeAnyWord],
  cpp: [completeFromList([...CPP_SNIPPETS, ...CPP_WORDS]), completeAnyWord],
};

/** SQL has no indentation rules in its grammar: keep the previous line's indent, one level deeper after "(". */
const sqlIndent = indentService.of((context, pos) => {
  const doc = context.state.doc;
  const here = doc.lineAt(pos);
  // Text before the cursor (Enter) or, at a line start, the nearest non-blank line above.
  let text = here.text.slice(0, pos - here.from);
  let number = here.number - 1;
  while (!text.trim() && number >= 1) text = doc.line(number--).text;
  if (!text.trim()) return 0;
  const base = /^\s*/.exec(text)?.[0].length ?? 0;
  return /\(\s*$/.test(text) ? base + context.unit : base;
});

/** Tab steps over a closing bracket or quote that is right after the cursor, like the old editor did. */
const stepOverCloser = (view: EditorView) => {
  const { state } = view;
  const range = state.selection.main;
  if (!range.empty) return false;
  const next = state.doc.sliceString(range.head, range.head + 1);
  if (!")]}\"'`".includes(next) || next === "") return false;
  view.dispatch({ selection: EditorSelection.cursor(range.head + 1), scrollIntoView: true, userEvent: "select" });
  return true;
};

function languageExtension(language: CodeLanguage): Extension {
  const support: LanguageSupport | null =
    language === "python"
      ? python()
      : language === "javascript"
        ? javascript()
        : language === "java"
          ? java()
          : language === "cpp"
            ? cpp()
            : language === "sql"
              ? sql()
              : language === "html"
                ? html()
                : language === "css"
                  ? css()
                  : null;
  const extra =
    language === "python"
      ? completions.python.map((source) => pythonLanguage.data.of({ autocomplete: source }))
      : language === "javascript"
        ? completions.javascript.map((source) => javascriptLanguage.data.of({ autocomplete: source }))
        : language === "java"
          ? completions.java.map((source) => javaLanguage.data.of({ autocomplete: source }))
          : language === "cpp"
            ? completions.cpp.map((source) => cppLanguage.data.of({ autocomplete: source }))
            : [];
  return [language === "sql" ? sqlIndent : [], support ?? [], extra, indentUnit.of(INDENT[language]), EditorState.tabSize.of(4)];
}

// ---------- look: the night editor in both site themes ----------
const night = EditorView.theme(
  {
    "&": { color: "var(--editor-ink)", backgroundColor: "transparent", fontSize: "13.5px", height: "100%" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.75", overflow: "auto" },
    ".cm-content": { padding: "14px 0", caretColor: "#ff6b2c" },
    ".cm-line": { padding: "0 16px 0 6px" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#ff6b2c", borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      { backgroundColor: "#3ec5ff38" },
    ".cm-activeLine": { backgroundColor: "#ffffff07" },
    ".cm-gutters": { backgroundColor: "transparent", color: "#4b5679", border: "none", paddingLeft: "6px" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#c5cce6" },
    ".cm-lineNumbers .cm-gutterElement": { minWidth: "28px", padding: "0 6px 0 4px" },
    ".cm-foldGutter .cm-gutterElement": { color: "#4b5679", cursor: "pointer" },
    ".cm-foldPlaceholder": { backgroundColor: "#1e2a48", border: "none", color: "#c5cce6", padding: "0 6px" },
    "&.cm-focused .cm-matchingBracket": { backgroundColor: "#ffc94a24", outline: "1px solid #ffc94a88", borderRadius: "2px" },
    "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "#ff3d5e33" },
    ".cm-selectionMatch": { backgroundColor: "#ffffff12" },
    ".cm-searchMatch": { backgroundColor: "#ffc94a33", outline: "1px solid #ffc94a66" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#ff6b2c55" },
    ".cm-placeholder": { color: "#5d6890", fontStyle: "italic" },
    ".cm-tooltip": { border: "1px solid #2e3e66", backgroundColor: "#0e172b", borderRadius: "10px", overflow: "hidden", boxShadow: "0 16px 40px #02050d99" },
    ".cm-tooltip-autocomplete > ul": { fontFamily: "var(--mono)", fontSize: "12.5px", maxHeight: "16em" },
    ".cm-tooltip-autocomplete > ul > li": { padding: "4px 10px !important", color: "#c5cce6" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "#ff6b2c33", color: "#ffffff" },
    ".cm-completionDetail": { color: "#6a7499", fontStyle: "normal", marginLeft: "10px" },
    ".cm-completionMatchedText": { textDecoration: "none", color: "#ffb08a", fontWeight: "700" },
    ".cm-completionIcon": { opacity: "0.7" },
    ".cm-panels": { backgroundColor: "#0c1428", color: "#c5cce6", borderTop: "1px solid #223050" },
    ".cm-panels-bottom": { borderTop: "1px solid #223050" },
    ".cm-search": { fontFamily: "var(--body)", fontSize: "12.5px", padding: "8px 10px" },
    ".cm-search input, .cm-search button, .cm-search label": { fontSize: "12.5px" },
    ".cm-textfield": { backgroundColor: "#070c18", border: "1px solid #2e3e66", borderRadius: "6px", color: "#e7ecff", padding: "3px 6px" },
    ".cm-button": { backgroundImage: "none", backgroundColor: "#17213a", border: "1px solid #2e3e66", borderRadius: "6px", color: "#e7ecff" },
    ".cm-panel button[name=close]": { color: "#8e99bf" },
  },
  { dark: true },
);

const palette = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.modifier, tags.self], color: "#ff9a6b" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character], color: "#7ff0c4" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "#ffd97f" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "#6a7499", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.definition(tags.variableName)), tags.function(tags.propertyName)], color: "#7fd8ff" },
  { tag: [tags.definition(tags.variableName), tags.definition(tags.propertyName)], color: "#ffffff" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.standard(tags.typeName)], color: "#b9a7ff" },
  { tag: [tags.propertyName, tags.attributeName], color: "#cfd8f6" },
  { tag: [tags.variableName], color: "#e7ecff" },
  { tag: [tags.operator, tags.punctuation, tags.separator, tags.bracket, tags.derefOperator], color: "#9aa6cc" },
  { tag: [tags.processingInstruction, tags.meta, tags.macroName], color: "#ff9caf" },
  { tag: [tags.tagName], color: "#ff9a6b" },
  { tag: [tags.attributeValue], color: "#7ff0c4" },
  { tag: [tags.heading], color: "#ffffff", fontWeight: "700" },
  { tag: [tags.invalid], color: "#ff3d5e" },
]);

/**
 * The site's code editor (CodeMirror 6): syntax colours, line numbers, smart
 * indentation (Enter after `:` or `{` indents, closing brackets dedent),
 * auto-closed brackets and quotes, bracket matching, completion with
 * snippets, multiple cursors, search, comment toggling, line moves and folding.
 * Loaded on demand from components/UI.tsx.
 */
export default function CodeEditor({
  value,
  onChange,
  language,
  placeholder,
  label,
  describedBy,
  onSubmit,
  onCursor,
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  language: CodeLanguage;
  placeholder?: string;
  label: string;
  describedBy?: string;
  onSubmit?: () => void;
  onCursor?: (cursor: CursorInfo) => void;
  autoFocus?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const languageSlot = useRef(new Compartment());
  const labelSlot = useRef(new Compartment());
  const placeholderSlot = useRef(new Compartment());
  const latest = useRef({ onChange, onSubmit, onCursor });
  latest.current = { onChange, onSubmit, onCursor };

  useEffect(() => {
    if (!host.current) return;
    const reportCursor = (state: EditorState) => {
      const range = state.selection.main;
      const line = state.doc.lineAt(range.head);
      latest.current.onCursor?.({ line: line.number, column: range.head - line.from + 1, selected: Math.abs(range.to - range.from) });
    };
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        foldGutter({ openText: "▾", closedText: "▸" }),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        syntaxHighlighting(palette),
        bracketMatching(),
        closeBrackets(),
        autocompletion({ icons: true, activateOnTypingDelay: 60 }),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        keymap.of([
          { key: "Mod-Enter", run: () => (latest.current.onSubmit ? (latest.current.onSubmit(), true) : false) },
          { key: "Shift-Enter", run: insertNewlineAndIndent },
          // Escape, then Tab, moves focus out of the editor (keyboard users are never trapped).
          { key: "Escape", run: (view) => (view.setTabFocusMode(2500), false) },
          { key: "Tab", run: stepOverCloser },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        night,
        languageSlot.current.of(languageExtension(language)),
        labelSlot.current.of(EditorView.contentAttributes.of({ "aria-label": label, ...(describedBy ? { "aria-describedby": describedBy } : {}) })),
        placeholderSlot.current.of(placeholder ? placeholderText(placeholder) : []),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) latest.current.onChange(update.state.doc.toString());
          if (update.docChanged || update.selectionSet) reportCursor(update.state);
        }),
      ],
    });
    const editor = new EditorView({ state, parent: host.current });
    view.current = editor;
    reportCursor(state);
    if (autoFocus) editor.focus();
    return () => {
      editor.destroy();
      view.current = null;
    };
    // The editor is created once; later prop changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Outside changes (reset to starter code, a draft restored from storage).
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const current = editor.state.doc.toString();
    if (current !== value) editor.dispatch({ changes: { from: 0, to: current.length, insert: value } });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: languageSlot.current.reconfigure(languageExtension(language)) });
  }, [language]);

  useEffect(() => {
    view.current?.dispatch({
      effects: [
        labelSlot.current.reconfigure(EditorView.contentAttributes.of({ "aria-label": label, ...(describedBy ? { "aria-describedby": describedBy } : {}) })),
        placeholderSlot.current.reconfigure(placeholder ? placeholderText(placeholder) : []),
      ],
    });
  }, [label, describedBy, placeholder]);

  return <div ref={host} className="code-editor" />;
}
