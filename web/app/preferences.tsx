"use client";
import SurfaceOptions,{LayerCredit} from "./surface-options";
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
  music: true, effects: true,
  changeSound: (_key:"music"|"effects", _enabled:boolean) => {},
  constellations:true,
  changeConstellations: (_value:boolean)=>{},
  cinematic: true,
  changeCinema: (_value:boolean) => {},
  classic: false,
  changeLogo: (_classic:boolean) => {},
  changeLanguage: (_value: Language) => {},
  changeTheme: (_value: number) => {},
});
export function useCopy() {
  const { language, index, classic, cinematic, constellations, music, effects } = useContext(Preferences);
  const icon = classic ? "/icon.svg" : `/assets/icon-${index}.svg`;
  return { language, index, classic, cinematic, constellations, music, effects, icon, t: messages[language] };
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
  const [sound, setSound] = useState({ music:true, effects:true });
  const [constellations,setConstellations]=useState(true);
  const [cinematic, setCinematic] = useState(true);
  const [classic, setClassic] = useState(false);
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
    setConstellations(read("spaceeyes.constellations")!=="off");
    setSound({ music:read("spaceeyes.music") !== "off", effects:read("spaceeyes.effects") !== "off" });
    setCinematic((read("spaceeyes.camera") ?? (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "standard" : "cinema")) === "cinema");
    setClassic(read("spaceeyes.logo") === "classic");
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
        classic,
        cinematic,
        constellations,
        changeConstellations(value){
          setConstellations(value);
          save("spaceeyes.constellations", value?"on":"off");
        },
        ...sound,
        changeSound(key,enabled) {
          setSound(previous => ({...previous,[key]:enabled}));
          save("spaceeyes."+key,enabled?"on":"off");
        },
        changeCinema(value) {
          setCinematic(value);
          save("spaceeyes.camera", value ? "cinema" : "standard");
        },
        changeLogo(value) {
          setClassic(value);
          save("spaceeyes.logo", value ? "classic" : "orbit");
        },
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
      <link rel="icon" href={classic ? "/icon.svg" : `/assets/icon-${index}.svg`} />
      <title>{"SpaceEyes · " + messages[language].system}</title>
      {children}
    </Preferences.Provider>
  );
}

export function PreferencesMenu() {
  const { language, index, changeLanguage, changeTheme, classic, changeLogo, cinematic, changeCinema, constellations, changeConstellations, music, effects, changeSound } =
    useContext(Preferences);
  const t = messages[language];
  const title = t.language + " · " + t.theme;
  return (
    <div className="appearance">
      <LayerCredit />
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
        <SurfaceOptions language={language}/>
        <label className="sky-guide-option">
          {t.constellations}
          <input type="checkbox" checked={constellations}
            onChange={event=>changeConstellations(event.target.checked)} />
        </label>
        <fieldset className="logo-choice">
          <legend>{t.audio[0]}</legend>
          {(["music","effects"] as const).map((key,i) => (
            <label key={key}>
              <input type="checkbox" name={key} checked={key === "music" ? music : effects}
                onChange={event => changeSound(key,event.target.checked)} />
              {t.audio[i+1]}
            </label>
          ))}
        </fieldset>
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
        <fieldset className="logo-choice">
          <legend>{t.cameraStyles[0]}</legend>
          {[true, false].map((value,i) => (
            <label key={i}>
              <input type="radio" name="cameraStyle" checked={cinematic === value} onChange={() => changeCinema(value)} />
              {t.cameraStyles[i+1]}
            </label>
          ))}
        </fieldset>
        <fieldset className="logo-choice">
          <legend>{t.logoStyles[0]}</legend>
          {[false,true].map((value,i) => (
            <label key={i}>
              <input type="radio" name="logo" checked={classic === value} onChange={() => changeLogo(value)} />
              {t.logoStyles[i+1]}
            </label>
          ))}
        </fieldset>
      </div>
    </div>
  );
}
