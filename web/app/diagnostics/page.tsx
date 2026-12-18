"use client";
import { PreferencesMenu, useCopy } from "../preferences";
import DynInspector from "../dyn-inspector";
export default function Diagnostics() {
  const { t } = useCopy();
  return (
    <main>
      <header>
        <a href="/">← {t.system}</a>
        <PreferencesMenu />
      </header>
      <h1>DYN · {t.check}</h1>
      <p>{t.warning}</p>
      <DynInspector />
    </main>
  );
}
