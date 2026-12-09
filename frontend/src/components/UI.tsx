import { t } from "../lib/i18n";
import { Suspense, lazy, useEffect, useRef, useId, useState, type ReactNode } from "react";
import { INDENT, type CodeLanguage, type CursorInfo } from "./editor/code-language";
import { handleEditorKeyDown, languageForFile } from "../lib/editor-keys";
import {
  House,
  BookOpen,
  Code,
  Sword,
  Users,
  Keyboard,
  UserCircle,
  Trophy,
  Lightning,
  Check,
  CheckCircle,
  ArrowRight,
  ArrowUpRight,
  Sparkle,
  Coins,
  Planet,
  CaretDown,
  GearSix,
  List,
  X,
  TerminalWindow,
  GitBranch,
  Fire,
  Hexagon,
  MagnifyingGlass,
  ChatCircleDots,
  Eye,
  Path,
  Ranking,
  GlobeHemisphereEast,
  SidebarSimple,
  Flag,
  Command,
  Sun,
  Moon,
  Monitor,
  ArrowLeft,
  CaretRight,
  Circle,
  Clock,
  Funnel,
  LockSimple,
  Play,
  CopySimple,
  ArrowLineDown,
} from "@phosphor-icons/react";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function Icon({ name }: { name: string }) {
  const icons: Record<string, typeof House> = {
    home: House,
    learn: BookOpen,
    code: Code,
    duel: Sword,
    friends: Users,
    copy: Keyboard,
    profile: UserCircle,
    trophy: Trophy,
    bolt: Lightning,
    check: Check,
    "check-circle": CheckCircle,
    arrow: ArrowRight,
    "arrow-up": ArrowUpRight,
    sparkle: Sparkle,
    coin: Coins,
    planet: Planet,
    caret: CaretDown,
    settings: GearSix,
    menu: List,
    close: X,
    terminal: TerminalWindow,
    branch: GitBranch,
    flame: Fire,
    logo: Hexagon,
    search: MagnifyingGlass,
    chat: ChatCircleDots,
    eye: Eye,
    trace: Path,
    ranking: Ranking,
    globe: GlobeHemisphereEast,
    collapse: SidebarSimple,
    flag: Flag,
    command: Command,
    sun: Sun,
    moon: Moon,
    monitor: Monitor,
    back: ArrowLeft,
    chevron: CaretRight,
    circle: Circle,
    clock: Clock,
    filter: Funnel,
    lock: LockSimple,
    play: Play,
    clipboard: CopySimple,
    "use-input": ArrowLineDown,
  };
  const Glyph = icons[name] || Code;
  return <Glyph size={20} weight="regular" aria-hidden="true" />;
}
export function Heading({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children}
    </div>
  );
}
export function ButtonLink({
  to,
  children,
  secondary = false,
}: {
  to: string;
  children: ReactNode;
  secondary?: boolean;
}) {
  return (
    <a className={`btn${secondary ? " secondary" : ""}`} href={`#${to}`}>
      {children}
    </a>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return <div className="notice">{children}</div>;
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <h2>{title}</h2>
      {children}
      <button className="btn secondary" onClick={onClose}>{t("Close")}</button>
    </dialog>
  );
}
const CodeEditor = lazy(() => import("./editor/CodeEditor"));
const CODE_LANGUAGES = ["python", "javascript", "java", "cpp", "sql", "html", "css"];
const LANGUAGE_LABEL: Record<string, string> = { python: "Python", javascript: "JavaScript", java: "Java", cpp: "C++", sql: "SQL", html: "HTML", css: "CSS", text: "Text" };

export function Editor({
  value,
  onChange,
  title = "solution.js",
  placeholder,
  smartEditing = false,
  language,
  indent,
  autoIndent = true,
  onSubmit,
  toolbar,
}: {
  value: string;
  onChange: (value: string) => void;
  title?: string;
  placeholder?: string;
  smartEditing?: boolean;
  language?: string;
  indent?: string;
  autoIndent?: boolean;
  /** Ctrl/⌘ + Enter inside the editor. */
  onSubmit?: () => void;
  /** Extra controls in the editor header, such as a language picker. */
  toolbar?: ReactNode;
}) {
  const helpId = useId();
  const [cursor, setCursor] = useState<CursorInfo>({ line: 1, column: 1, selected: 0 });
  const resolved = language ?? languageForFile(title);
  const codeLanguage = (CODE_LANGUAGES.includes(resolved) ? resolved : "text") as CodeLanguage;
  // Until the editor chunk arrives (and when smart editing is off, as in exact
  // copying), a plain textarea with the small key helper does the job.
  const fallback = (
    <textarea
      aria-label={t("Code editor")}
      aria-describedby={smartEditing ? helpId : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(event) => smartEditing && handleEditorKeyDown(event, value, onChange, {language: language ?? languageForFile(title), indent, autoIndent})}
      placeholder={placeholder}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
    />
  );
  return (
    <div className={`editor${smartEditing ? " is-smart" : ""}`}>
      <div className="editor-head">
        <span className="editor-file">
          <span className="editor-dot" /> {title}
        </span>
        {toolbar ?? <span>{t("UTF-8")}</span>}
      </div>
      {smartEditing ? (
        <Suspense fallback={fallback}>
          <CodeEditor
            value={value}
            onChange={onChange}
            language={codeLanguage}
            placeholder={placeholder}
            label={t("Code editor")}
            describedBy={helpId}
            onSubmit={onSubmit}
            onCursor={setCursor}
          />
        </Suspense>
      ) : (
        fallback
      )}
      {smartEditing && (
        <small id={helpId} className="editor-key-help">
          <span>{t("Ln {0}, Col {1}", cursor.line, cursor.column)}{cursor.selected ? ` · ${t("{0} selected", cursor.selected)}` : ""}</span>
          <span>{LANGUAGE_LABEL[codeLanguage]} · {t("{0} spaces", (indent ?? INDENT[codeLanguage]).length)}</span>
          <span className="editor-keys-hint">
            {onSubmit ? <><kbd>{isMac ? "⌘" : "Ctrl"}</kbd>+<kbd>↵</kbd> {t("submit")} · </> : null}
            <kbd>{isMac ? "⌘" : "Ctrl"}</kbd>+<kbd>/</kbd> {t("comment")} · <kbd>Esc</kbd> <kbd>Tab</kbd> {t("leave the editor")}
          </span>
        </small>
      )}
    </div>
  );
}
