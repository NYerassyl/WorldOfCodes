import { lazy, Suspense, useState, type ReactNode } from "react";
import { t } from "../lib/i18n";
import { parseInline, parseMarkdown } from "../lib/python-markdown.mjs";

const PythonHighlight = lazy(() => import("./PythonHighlight"));

type InlineToken = { type: "text" | "code" | "strong" | "em"; text: string };

function Inline({ text }: { text: string }) {
  const tokens = parseInline(text) as InlineToken[];
  return (
    <>
      {tokens.map((token, index) => {
        if (token.type === "code") return <code key={index}>{token.text}</code>;
        if (token.type === "strong") return <strong key={index}>{token.text}</strong>;
        if (token.type === "em") return <em key={index}>{token.text}</em>;
        return <span key={index}>{token.text}</span>;
      })}
    </>
  );
}

export function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const python = lang === "python";
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  }
  return (
    <figure className="python-code" data-lang={python ? "python" : "text"}>
      <figcaption className="python-code-head">
        <span>{python ? "Python" : t("Output")}</span>
        {python && (
          <button
            type="button"
            className="python-code-copy"
            onClick={() => void copy()}
            aria-label={copied ? t("Copied") : t("Copy")}
          >
            {copied ? t("Copied") : t("Copy")}
          </button>
        )}
      </figcaption>
      <pre>
        <code>
          {python ? (
            <Suspense fallback={code}>
              <PythonHighlight code={code} />
            </Suspense>
          ) : (
            code
          )}
        </code>
      </pre>
    </figure>
  );
}

/** Renders the documented markdown subset; raw HTML is never interpreted. */
export default function Markdown({ text, compact = false }: { text: string; compact?: boolean }) {
  const blocks = parseMarkdown(text) as (
    | { type: "heading"; level: number; text: string }
    | { type: "paragraph"; text: string }
    | { type: "list"; ordered: boolean; items: string[] }
    | { type: "code"; lang: string; code: string }
  )[];
  const content: ReactNode[] = blocks.map((block, index) => {
    if (block.type === "heading") {
      return block.level === 1 ? (
        <h2 key={index}>{block.text}</h2>
      ) : (
        <h3 key={index}>{block.text}</h3>
      );
    }
    if (block.type === "paragraph") {
      return (
        <p key={index}>
          <Inline text={block.text} />
        </p>
      );
    }
    if (block.type === "list") {
      const items = block.items.map((item, itemIndex) => (
        <li key={itemIndex}>
          <Inline text={item} />
        </li>
      ));
      return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
    }
    return <CodeBlock key={index} lang={block.lang} code={block.code} />;
  });
  return <div className={`python-prose${compact ? " is-compact" : ""}`}>{content}</div>;
}
