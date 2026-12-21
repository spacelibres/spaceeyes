import { solarCatalog } from "../platform/solar-system.ts";
if (solarCatalog.some(({ id }) => !/^[a-zA-Z0-9_-]+$/.test(id))) {
  throw Error("Review scene URL encoding before exporting new ID formats");
}
process.stdout.write(
  JSON.stringify(
    solarCatalog.map(({ id, name, kind, unsupported }) => ({
      id,
      name,
      kind,
      supported: !unsupported,
    })),
  ),
);
