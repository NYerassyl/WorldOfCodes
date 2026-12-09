import { t } from "../lib/i18n";
import { setThemePreference, useTheme, type ThemePreference } from "../lib/theme";
import { Icon } from "./UI";

const OPTIONS: { id: ThemePreference; icon: string; label: string }[] = [
  { id: "dark", icon: "moon", label: t("Dark") },
  { id: "light", icon: "sun", label: t("Light") },
  { id: "system", icon: "monitor", label: t("Device") },
];

/**
 * Three-way switch: night, day, or follow the device setting. The compact form
 * (collapsed sidebar) is one button that steps through the three choices.
 */
export function ThemeSwitcher({ labels = false, compact = false, className = "" }: { labels?: boolean; compact?: boolean; className?: string }) {
  const { preference } = useTheme();
  if (compact) {
    const index = OPTIONS.findIndex((option) => option.id === preference);
    const current = OPTIONS[index];
    const next = OPTIONS[(index + 1) % OPTIONS.length];
    const label = t("Theme: {0}. Switch to {1}", current.label, next.label);
    return (
      <div className={`theme-switch is-compact${className ? ` ${className}` : ""}`}>
        <button type="button" className="is-on" title={label} aria-label={label} onClick={() => setThemePreference(next.id)}>
          <Icon name={current.icon} />
        </button>
      </div>
    );
  }
  return (
    <div className={`theme-switch${labels ? " has-labels" : ""}${className ? ` ${className}` : ""}`} role="group" aria-label={t("Theme")}>
      {OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={preference === option.id}
          className={preference === option.id ? "is-on" : ""}
          title={option.label}
          onClick={() => setThemePreference(option.id)}
        >
          <Icon name={option.icon} />
          <span className={labels ? "" : "sr-only"}>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
