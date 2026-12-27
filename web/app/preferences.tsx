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

const plasmaNames:Record<Language,string>={
  "zh-CN":"地球磁层顶 · 来流示踪","zh-TW":"地球磁層頂 · 來流示蹤",en:"Earth magnetopause · flow tracers",
  ja:"地球磁気圏界面と流れ",ko:"지구 자기권계면과 흐름",es:"Magnetopausa terrestre y flujo",
  pt:"Magnetopausa terrestre e fluxo",fr:"Magnétopause terrestre et flux",de:"Erdmagnetopause und Strömung",
  it:"Magnetopausa terrestre e flusso",ru:"Магнитопауза Земли и поток",ar:"حد الغلاف المغناطيسي للأرض والتدفق",
  hi:"पृथ्वी की चुंबकीय सीमा और प्रवाह",id:"Magnetopause Bumi dan aliran",vi:"Ranh giới từ quyển Trái Đất và dòng chảy",
  th:"ขอบสนามแม่เหล็กโลกและกระแส",tr:"Dünya manyetopozu ve akış",nl:"Magnetopauze van de aarde en stroming",
  pl:"Magnetopauza Ziemi i przepływ",fa:"مرز مغناطیسی زمین و جریان",uk:"Магнітопауза Землі та потік",he:"גבול המגנטוספירה של כדור הארץ וזרימה"
};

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
  const [plasma,setPlasma]=useState(false);
  const [reading,setReading]=useState("—");
  useLayoutEffect(()=>{
    try{setPlasma(localStorage.getItem("spaceeyes.magnetosphere")==="on");}catch{}
    const update=(event:Event)=>setReading((event as CustomEvent<string>).detail);
    window.addEventListener("spaceeyes:boundary",update);
    return ()=>window.removeEventListener("spaceeyes:boundary",update);
  },[]);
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
        <EnlilOptions language={language}/>
        <MhdOptions language={language}/>
        <GeomagneticOptions language={language}/>
        <label className="sky-guide-option">
          {plasmaNames[language]}
          <input type="checkbox" checked={plasma} onChange={event=>{
            const enabled=event.target.checked;
            setPlasma(enabled);setReading("—");
            try{localStorage.setItem("spaceeyes.magnetosphere",enabled?"on":"off");}catch{}
            window.dispatchEvent(new CustomEvent("spaceeyes:plasma",{detail:enabled}));
          }}/>
        </label>
        {plasma && <small dir="ltr" style={{display:"block",overflowWrap:"anywhere"}}>
          NOAA L1 · SpaceEnv / Shue 1998 · OMNI Mₘₛ<br/>{language.startsWith("zh")?"青色磁层顶 · 金色弓激波 · 绿色磁鞘绕流（模型）":"Cyan magnetopause · gold bow shock · green sheath flow (models)"}<br/>{reading}
        </small>}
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

function GeomagneticOptions({language}:{language:Language}){
  const [options,setOptions]=useState({lines:false,proton:false,energy:100,pitch:60});
  const [status,setStatus]=useState("");
  useLayoutEffect(()=>{
    const send=()=>window.dispatchEvent(new CustomEvent("spaceeyes:igrf",{detail:options}));
    const receive=(e:Event)=>setStatus((e as CustomEvent<string>).detail);
    window.addEventListener("spaceeyes:igrf-ready",send);
    window.addEventListener("spaceeyes:igrf-status",receive);
    send();
    return ()=>{
      window.removeEventListener("spaceeyes:igrf-ready",send);
      window.removeEventListener("spaceeyes:igrf-status",receive);
    };
  },[options]);
  const zh=language.startsWith("zh");
  return <>
    <label className="sky-guide-option">{zh?"地球内源磁力线":"Earth field lines"} · IGRF-14
      <input type="checkbox" checked={options.lines} onChange={e=>setOptions({...options,lines:e.target.checked})}/>
    </label>
    <label className="sky-guide-option">{zh?"试验质子 · 非实测":"Test proton · simulated"}
      <input type="checkbox" checked={options.proton} onChange={e=>setOptions({...options,proton:e.target.checked})}/>
    </label>
    {options.proton && <fieldset className="logo-choice">
      <legend>{zh?"静磁场轨迹":"Frozen field"} · ECEF (+2 Rₑ, 0, 0) · 0.25 s</legend>
      <label>{zh?"能量":"Energy"} {options.energy} keV
        <input type="range" min={10} max={1000} step={10} value={options.energy}
          onChange={e=>setOptions({...options,energy:e.target.valueAsNumber})}/>
      </label>
      <label>{zh?"俯仰角":"Pitch angle"} {options.pitch}°
        <input type="range" min={0} max={180} value={options.pitch}
          onChange={e=>setOptions({...options,pitch:e.target.valueAsNumber})}/>
      </label>
    </fieldset>}
    {(options.lines||options.proton)&&<small role="status">
      {zh?"地球 · 按月取值，仅限 1900–2029 年":"Earth · monthly, 1900–2029 only"} · IGRF-14 {status}
    </small>}
  </>;
}

function MhdOptions({language}:{language:Language}){
  const [mode,setMode]=useState("");
  const [status,setStatus]=useState("");
  const zh=language.startsWith("zh");
  useLayoutEffect(()=>{
    const send=()=>window.dispatchEvent(new CustomEvent("spaceeyes:mhd",{detail:mode}));
    const read=(e:Event)=>setStatus((e as CustomEvent<string>).detail);
    window.addEventListener("spaceeyes:mhd-ready",send);
    window.addEventListener("spaceeyes:mhd-status",read);
    send();
    return ()=>{
      window.removeEventListener("spaceeyes:mhd-ready",send);
      window.removeEventListener("spaceeyes:mhd-status",read);
    };
  },[mode]);
  return <>
    <label className="sky-guide-option">MHD · {zh?"实验回放":"Experimental replay"}
      <select aria-label="MHD" value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="">{zh?"关闭":"Off"}</option>
        <option value="earth">{zh?"地球":"Earth"} · GSE</option>
        <option value="mars">{zh?"火星":"Mars"} · MSO</option>
      </select>
    </label>
    {mode&&<small role="status" style={{display:"block"}}>
      {status==="⚠"?(zh?"数据不可用":"Data unavailable"):status} {zh?"聚焦对应行星后拉远。青色为流速矢量，随时间轴循环，非实时观测。":"Focus planet and zoom out. Cyan velocity vectors loop with clock. Not live."}<br/>
      {mode==="earth"?(zh?"NOAA SOLAR1 2026-12-21 07:27–08:27 UTC · 未作传播校正。磁尾 ΔBz 相对首帧，金正紫负。仅定性参考。":"NOAA SOLAR1 2026-12-21 07:27–08:27 UTC · unshifted. Tail ΔBz vs first frame, gold + / violet −. Qualitative only."):(zh?"MAVEN / Mars Express 论文 Run 1 固定来流 · 100–220 秒，反射球近似。":"MAVEN / Mars Express Run 1 fixed inflow · 100–220 s, reflecting sphere.")}
    </small>}
  </>;
}

function EnlilOptions({language}:{language:Language}){
  const [mode,setMode]=useState("archive");
  const [on,setOn]=useState(false);
  const [value,setValue]=useState("");
  const zh=language.startsWith("zh");
  useLayoutEffect(()=>{
    const send=()=>window.dispatchEvent(new CustomEvent("spaceeyes:enlil",{detail:on?mode:""}));
    const read=(e:Event)=>setValue((e as CustomEvent<string>).detail);
    window.addEventListener("spaceeyes:enlil-ready",send);
    window.addEventListener("spaceeyes:enlil-status",read);
    send();
    return ()=>{
      window.removeEventListener("spaceeyes:enlil-ready",send);
      window.removeEventListener("spaceeyes:enlil-status",read);
    };
  },[on,mode]);
  return <>
    <label className="sky-guide-option">{zh?"太阳风模型回放":"Solar wind replay"} · ENLIL
      <input type="checkbox" checked={on} onChange={e=>setOn(e.target.checked)}/>
    </label>
    {on&&<small dir="ltr" style={{display:"block",overflowWrap:"anywhere"}}>
      <select aria-label={zh?"太阳风批次":"Solar wind run"} value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="archive">NOAA #58674</option>
        <option value="latest">{zh?"最新可用批次 · 每小时检查":"Latest available · hourly check"}</option>
      </select><br/>
      {zh?"地球纬度切片 · 亮度表征归一化密度，暖色更快":"Earth-latitude slice · normalized density, warmer = faster"}<br/>
      {value.endsWith("· —")?value.slice(0,-1)+(zh?"仿真时间超出范围":"Outside model interval"):value}
    </small>}
  </>;
}
