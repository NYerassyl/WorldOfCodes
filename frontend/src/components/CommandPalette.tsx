import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { t } from "../lib/i18n";
import { Icon } from "./UI";

export type PaletteItem = {
  id: string;
  label: string;
  hint: string;
  /** Where the item goes, or… */
  href?: string;
  /** …what it does in place (for example, switching the theme). */
  run?: () => void;
  icon: string;
  /** Extra search words, such as the English name in a translated interface. */
  keywords?: string;
};

const normalise = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ").trim();

function rank(items: PaletteItem[], query: string) {
  const terms = normalise(query).split(" ").filter(Boolean);
  if (!terms.length) return items;
  return items
    .map((item) => {
      const label = normalise(item.label);
      const haystack = `${label} ${normalise(item.hint)} ${normalise(item.keywords ?? "")}`;
      if (!terms.every((term) => haystack.includes(term))) return null;
      const score = label.startsWith(terms[0]) ? 0 : label.includes(terms[0]) ? 1 : 2;
      return { item, score };
    })
    .filter((entry): entry is { item: PaletteItem; score: number } => entry !== null)
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.item);
}

/** Jump anywhere: Ctrl/⌘ + K opens it, arrows move, Enter opens, Esc closes. */
export function CommandPalette({ open, items, onClose }: { open: boolean; items: PaletteItem[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = useMemo(() => rank(items, query), [items, query]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setQuery("");
      setActive(0);
      element.showModal();
      requestAnimationFrame(() => input.current?.focus());
    }
    if (!open && element.open) element.close();
  }, [open]);

  useEffect(() => setActive(0), [query]);

  const go = (item?: PaletteItem) => {
    if (!item) return;
    onClose();
    if (item.run) item.run();
    else if (item.href) location.hash = item.href;
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(results.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(results[active]);
    }
  };
  useEffect(() => {
    document.getElementById(`palette-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-label={t("Search WorldOfCodes")}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="palette-box">
        <div className="palette-search">
          <Icon name="search" />
          <input
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKey}
            placeholder={t("Search lessons, pages and actions")}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results.length ? `palette-option-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        {results.length ? (
          <ul id="palette-list" className="palette-list" role="listbox" aria-label={t("Results")}>
            {results.map((item, index) => (
              <li
                key={item.id}
                id={`palette-option-${index}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? "is-active" : ""}
                onMouseMove={() => setActive(index)}
                onClick={() => go(item)}
              >
                <span className="palette-icon">
                  <Icon name={item.icon} />
                </span>
                <span className="palette-label">{item.label}</span>
                <small>{item.hint}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="palette-empty">{t("Nothing matches “{0}”. Try a course, a page or an action.", query)}</p>
        )}
        <div className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {t("to move")}
          </span>
          <span>
            <kbd>↵</kbd> {t("to open")}
          </span>
          <span>
            <kbd>Esc</kbd> {t("to close")}
          </span>
        </div>
      </div>
    </dialog>
  );
}
