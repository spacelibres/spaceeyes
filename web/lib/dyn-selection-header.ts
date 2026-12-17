import type {DynSelection} from "./reviewed-dyn-window.ts";

export function dynSelectionHeader(selection: DynSelection): string {
  return JSON.stringify({records:selection.records,coverage:selection.coverage,
    ...(selection.omittedIdenticalRecords ? {omittedIdenticalRecords:selection.omittedIdenticalRecords} : {})});
}
