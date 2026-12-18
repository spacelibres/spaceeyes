import test from "node:test";
import assert from "node:assert/strict";
import { celestialName } from "./celestial-name.ts";
import { CatalogProjection } from "./catalog-projection.ts";
import { languages } from "./preferences.ts";
import { baseSolarIds } from "../../platform/solar-system.ts";
import names from "./celestial-names.json" with { type: "json" };

test("planets and representative moons and spacecraft have labels across VI locales", () => {
  for (const id of [...baseSolarIds, "dione", "titan", "io", "sc_iss"]) {
    for (const language of languages) {
      if (language !== "en")
        assert.ok(
          (names as Record<string, Record<string, string>>)[id][language],
          id + language,
        );
    }
  }
  assert.equal(celestialName("dione", 1, "zh-CN"), "土卫四");
  assert.equal(celestialName("sc_iss", 1, "zh-CN"), "国际空间站");
  assert.equal(celestialName("sc_themis_b", 264427264, "zh-CN"), "THEMIS B");
  assert.equal(celestialName("sc_themis_b", 264427266, "zh-CN"), "ARTEMIS P1");
  assert.equal(celestialName("s_2003_j_2", 1, "zh-CN"), "S/2003 J 2");
});
test("catalog changes language without losing designation, category or localized search", () => {
  const p = new CatalogProjection();
  const rows = [
    { id: "earth", name: "地球", kind: "planet" },
    { id: "sc_iss", name: "International Space Station", kind: "spacecraft" },
  ];
  assert.equal(
    p.project(rows, 1, "", "major", "", "fr").labels.get("earth"),
    "Terre",
  );
  assert.equal(
    p.project(rows, 1, "", "major", "", "ar").labels.get("earth"),
    "الأرض",
  );
  for (const query of ["iss", "空间站", "International Space"]) {
    const result = p.project(rows, 1, query, "spacecraft", "", "zh-CN");
    assert.deepEqual(result.matches, [rows[1]]);
    assert.equal(result.labels.get("sc_iss"), "国际空间站");
  }
});
