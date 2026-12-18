"use client";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import {
  messages,
  palettes,
  resolveLanguage,
  direction,
  languages,
  paletteIndex,
  type Language,
} from "../lib/preferences";

const Preferences = createContext({
  language: "zh-CN" as Language,
  index: 0,
  changeLanguage: (_value: Language) => {},
  changeTheme: (_value: number) => {},
});
export function useCopy() {
  const { language } = useContext(Preferences);
  return { language, t: messages[language] };
}
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Private sessions can still switch in memory. */
  }
}
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>("zh-CN");
  const [index, setIndex] = useState(0);
  useLayoutEffect(() => {
    setLanguage(
      resolveLanguage([
        new URLSearchParams(location.search).get("lang") || "",
        read("spacelibre.lang") || "",
        ...(navigator.languages.length
          ? navigator.languages
          : [navigator.language]),
      ]),
    );
    setIndex(paletteIndex(read("spaceeyes.palette")));
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.lang = language;
    root.dir = direction(language);
  }, [language]);
  useLayoutEffect(() => {
    for (const [role, value] of Object.entries(palettes[index]))
      document.documentElement.style.setProperty("--" + role, value);
  }, [index]);
  return (
    <Preferences.Provider
      value={{
        language,
        index,
        changeLanguage(value) {
          setLanguage(value);
          save("spacelibre.lang", value);
          const url = new URL(location.href);
          if (url.searchParams.has("lang")) {
            url.searchParams.set("lang", value);
            history.replaceState(history.state, "", url);
          }
        },
        changeTheme(value) {
          setIndex(value);
          save("spaceeyes.palette", String(value));
        },
      }}
    >
      <title>{"SpaceEyes · " + messages[language].system}</title>
      {children}
    </Preferences.Provider>
  );
}

export function PreferencesMenu() {
  const { language, index, changeLanguage, changeTheme } =
    useContext(Preferences);
  const t = messages[language];
  const title = t.language + " · " + t.theme;
  return (
    <div className="appearance">
      <button
        className="appearance-toggle"
        popoverTarget="appearance-panel"
        title={title}
        aria-label={title}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <ellipse cx="12" cy="12" rx="4.5" ry="10" />
          <path d="M2 12h20" />
        </svg>
        <span>
          {language === "zh-CN"
            ? "简"
            : language === "zh-TW"
              ? "繁"
              : language.toUpperCase()}
        </span>
      </button>
      <div
        id="appearance-panel"
        dir={direction(language)}
        popover="auto"
        role="dialog"
        aria-label={title}
      >
        <button
          className="appearance-close"
          aria-label={t.close}
          popoverTarget="appearance-panel"
          popoverTargetAction="hide"
        >
          ×
        </button>
        <label>
          {t.language}
          <select
            value={language}
            onChange={(event) => changeLanguage(event.target.value as Language)}
          >
            {languages.map((code) => (
              <option key={code} lang={code} dir={direction(code)} value={code}>
                {messages[code].name}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>{t.theme}</legend>
          {palettes.map((p, i) => (
            <label key={i}>
              <input
                type="radio"
                name="palette"
                checked={index === i}
                onChange={() => changeTheme(i)}
              />
              <span
                aria-hidden="true"
                style={{
                  background:
                    "linear-gradient(115deg," +
                    p.primaryOnDark +
                    " 45%," +
                    p.planetOnDark +
                    " 45% 75%," +
                    p.accent +
                    " 75%)",
                }}
              />
              {t.palettes[i]}
            </label>
          ))}
        </fieldset>
      </div>
    </div>
  );
}
