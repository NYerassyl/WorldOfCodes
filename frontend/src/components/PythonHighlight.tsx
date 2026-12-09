import { pythonLanguage } from "@codemirror/lang-python";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import type { ReactNode } from "react";

/** Lazily loaded Python highlighter: Lezer parses, the classes are styled with theme tokens. */
export default function PythonHighlight({ code }: { code: string }) {
  const nodes: ReactNode[] = [];
  let at = 0;
  let key = 0;
  highlightTree(pythonLanguage.parser.parse(code), classHighlighter, (from, to, classes) => {
    if (from > at) nodes.push(code.slice(at, from));
    nodes.push(
      <span className={classes} key={key++}>
        {code.slice(from, to)}
      </span>,
    );
    at = to;
  });
  if (at < code.length) nodes.push(code.slice(at));
  return <>{nodes}</>;
}
