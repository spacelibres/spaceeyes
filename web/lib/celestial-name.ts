import names from "./celestial-names.json" with { type: "json" };
import type { Language } from "./preferences.ts";
import { eyesCoverageLabel } from "../../platform/eyes-coverage.ts";
import { getEyesDefinition } from "../../platform/eyes-catalog.ts";

// Offline Wikidata labels (CC0), matched to Eyes entity IDs with curated overrides.
// Designations and phase-dependent mission names remain authoritative fallbacks.
const dictionary: Record<string, Partial<Record<Language, string>>> = names;
export function celestialName(
  id: string,
  epoch: number,
  language: Language,
  catalogName?: string,
) {
  const source: string = getEyesDefinition(id)?.label ?? id;
  if (id === "sc_lunir") return "LunIR";
  const base = catalogName && id.startsWith("sc_") ? catalogName : source;
  const name = eyesCoverageLabel(id, epoch, base);
  const localized = Object.hasOwn(dictionary, id)
    ? dictionary[id][language]
    : undefined;
  if (localized) return localized;
  return catalogName ? name : name.toUpperCase();
}
