import { ExampleFrame } from "./ExampleFrame";
import { useExampleStorage } from "./useExampleStorage";

const KEY = "example-storage-settings";
const MIN_SIZE = 12;
const MAX_SIZE = 28;

type Theme = "light" | "dark";
type Lang = "en" | "nl";
interface Settings {
  theme: Theme;
  lang: Lang;
  size: number;
}

const DEFAULTS: Settings = { theme: "light", lang: "en", size: 16 };
const GREETING: Record<Lang, string> = {
  en: "Good morning, Sam. Your order has shipped.",
  nl: "Goedemorgen, Sam. Je bestelling is verzonden.",
};
const COLORS: Record<Theme, { bg: string; fg: string }> = {
  light: { bg: "#ffffff", fg: "#1d232b" },
  dark: { bg: "#1b2028", fg: "#e8ecf1" },
};

function readSettings(raw: string): Settings | null {
  try {
    const d = JSON.parse(raw) as Record<string, unknown> | null;
    if (!d || typeof d !== "object") return null;
    const { theme, lang, size } = d;
    if (theme !== "light" && theme !== "dark") return null;
    if (lang !== "en" && lang !== "nl") return null;
    if (typeof size !== "number" || size < MIN_SIZE || size > MAX_SIZE)
      return null;
    return { theme, lang, size };
  } catch {
    return null;
  }
}

export default function StorageSettingsExample() {
  const { tabId, value, write, log } = useExampleStorage(
    KEY,
    JSON.stringify(DEFAULTS),
    (raw) => readSettings(raw) !== null,
  );
  const settings = readSettings(value) ?? DEFAULTS;
  const change = (patch: Partial<Settings>) =>
    write(JSON.stringify({ ...settings, ...patch }));
  const colors = COLORS[settings.theme];

  return (
    <ExampleFrame
      title="Keeping preferences in sync"
      intro="Open this example in two windows. Change a preference in one and watch the other."
      tabId={tabId}
      logTitle="What the windows saved and heard"
      log={log}
    >
      <div className="ex-card">
        <div className="ex-row">
          <label htmlFor="theme">Theme</label>
          <select
            id="theme"
            value={settings.theme}
            data-testid="theme-select"
            onChange={(e) => change({ theme: e.target.value as Theme })}
          >
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
        <div className="ex-row">
          <label htmlFor="lang">Language</label>
          <select
            id="lang"
            value={settings.lang}
            data-testid="lang-select"
            onChange={(e) => change({ lang: e.target.value as Lang })}
          >
            <option value="en">English</option>
            <option value="nl">Nederlands</option>
          </select>
        </div>
        <div className="ex-row">
          <span>
            Text size: <strong data-testid="size-value">{settings.size}</strong>{" "}
            px
          </span>
          <span>
            <button
              onClick={() => change({ size: settings.size - 2 })}
              disabled={settings.size <= MIN_SIZE}
              data-testid="size-down"
              aria-label="Smaller text"
            >
              A−
            </button>{" "}
            <button
              onClick={() => change({ size: settings.size + 2 })}
              disabled={settings.size >= MAX_SIZE}
              data-testid="size-up"
              aria-label="Larger text"
            >
              A+
            </button>
          </span>
        </div>
      </div>
      <div
        className="ex-card"
        data-testid="preview"
        data-theme={settings.theme}
        data-lang={settings.lang}
        style={{
          background: colors.bg,
          color: colors.fg,
          fontSize: settings.size,
        }}
      >
        {GREETING[settings.lang]}
      </div>
      <p className="ex-muted">
        All three preferences are one JSON text under the key <code>{KEY}</code>
        . Each window checks every change it hears about, and rejects text that
        is not valid settings, because any script of the website can write to
        storage. A window that opens later starts with the saved preferences.
      </p>
    </ExampleFrame>
  );
}
