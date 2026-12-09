import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Icon } from "./UI";

export type SelectOption = {
  value: string;
  label: string;
  /** Small text on the right of the option, such as a count. */
  hint?: string;
  /** Colour dot before the label (language identity colours). */
  color?: string;
};

/**
 * The site's dropdown: a select-only combobox (WAI-ARIA APG pattern) drawn in
 * the theme instead of the browser's native popup. Keyboard: Enter, Space or
 * the arrows open it; arrows, Home and End move; Enter or Space picks; Esc
 * closes; typing a letter jumps to the next matching option.
 */
export function Select({
  value,
  options,
  onChange,
  label,
  id,
  className = "",
  wide = false,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** Accessible name when no visible <label htmlFor={id}> exists. */
  label?: string;
  id?: string;
  className?: string;
  /** Let the menu grow wider than the trigger. */
  wide?: boolean;
}) {
  const auto = useId();
  const triggerId = id ?? `select-${auto}`;
  const listId = `${triggerId}-list`;
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [upward, setUpward] = useState(false);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selected = options[selectedIndex];

  const show = (index = selectedIndex) => {
    setActive(index);
    setOpen(true);
  };
  const pick = (index: number) => {
    const option = options[index];
    setOpen(false);
    if (option && option.value !== value) onChange(option.value);
  };

  // Close on any pointer press outside.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // Open upwards when there is no room below the trigger.
  useLayoutEffect(() => {
    if (!open || !root.current) return;
    const box = root.current.getBoundingClientRect();
    const needed = Math.min(320, options.length * 40 + 16);
    setUpward(window.innerHeight - box.bottom < needed && box.top > window.innerHeight - box.bottom);
  }, [open, options.length]);

  useEffect(() => {
    if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  const jump = (key: string) => {
    const now = Date.now();
    typed.current.text = now - typed.current.at > 700 ? key : typed.current.text + key;
    typed.current.at = now;
    const query = typed.current.text.toLocaleLowerCase();
    const start = open ? active : selectedIndex;
    const order = [...options.keys()].map((offset) => (start + 1 + offset) % options.length);
    const found = order.find((index) => options[index].label.toLocaleLowerCase().startsWith(query));
    if (found === undefined) return;
    if (open) setActive(found);
    else onChange(options[found].value);
  };

  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        show(event.key === "ArrowUp" ? Math.max(0, selectedIndex - 1) : selectedIndex);
      } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) jump(event.key);
      return;
    }
    if (event.key === "ArrowDown") setActive((index) => Math.min(last, index + 1));
    else if (event.key === "ArrowUp") setActive((index) => Math.max(0, index - 1));
    else if (event.key === "Home") setActive(0);
    else if (event.key === "End") setActive(last);
    else if (event.key === "PageDown") setActive((index) => Math.min(last, index + 8));
    else if (event.key === "PageUp") setActive((index) => Math.max(0, index - 8));
    else if (event.key === "Enter" || event.key === " ") pick(active);
    else if (event.key === "Escape") setOpen(false);
    else if (event.key === "Tab") {
      setOpen(false);
      return;
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      jump(event.key);
    } else return;
    event.preventDefault();
  };

  return (
    <div ref={root} className={`select${open ? " is-open" : ""}${upward ? " is-upward" : ""}${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`}>
      <button
        id={triggerId}
        type="button"
        className="select-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={label}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        {selected?.color && <i className="select-dot" style={{ "--dot": selected.color } as CSSProperties} aria-hidden="true" />}
        <span className="select-value">{selected?.label ?? ""}</span>
        <span className="select-caret" aria-hidden="true">
          <Icon name="caret" />
        </span>
      </button>
      <ul ref={list} id={listId} className="select-menu" role="listbox" aria-labelledby={label ? undefined : triggerId} aria-label={label} hidden={!open}>
        {options.map((option, index) => (
          <li
            key={option.value}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={option.value === value}
            className={`${index === active ? "is-active" : ""}${option.value === value ? " is-selected" : ""}`}
            onPointerMove={() => setActive(index)}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => pick(index)}
          >
            {option.color && <i className="select-dot" style={{ "--dot": option.color } as CSSProperties} aria-hidden="true" />}
            <span className="select-option-label">{option.label}</span>
            {option.hint && <small>{option.hint}</small>}
            <span className="select-check" aria-hidden="true">
              {option.value === value && <Icon name="check" />}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
