// NASA GIBS Web Mercator WMTS. MapLibre XYZ templates use row before column here.
// https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml
function earth(id: string, zh: string, en: string, level: number, date = "") {
  const path =
    "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/" +
    id +
    "/default/" +
    date;
  return {
    id: "gibs:" + id,
    zh,
    en,
    source: {
      type: "raster",
      scheme: "xyz",
      tileSize: 256,
      minzoom: 0,
      maxzoom: level,
      tiles: [
        path + "GoogleMapsCompatible_Level" + level + "/{z}/{y}/{x}.jpeg",
      ],
      attribution: "NASA EOSDIS GIBS · " + en,
    },
  };
}
export const earthSources = [
  earth("BlueMarble_NextGeneration", "蓝色弹珠 · 全球影像", "Blue Marble", 8),
  earth(
    "BlueMarble_ShadedRelief_Bathymetry",
    "地形与海底地貌",
    "Blue Marble · Relief & bathymetry",
    8,
  ),
  earth(
    "ASTER_GDEM_Color_Shaded_Relief",
    "ASTER · 彩色地形",
    "ASTER GDEM · Color relief",
    12,
  ),
  earth(
    "Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual",
    "Landsat · 2000 年真彩色",
    "Landsat WELD · True color 2000",
    12,
    "2000-12-01/",
  ),
];
export const maplibreDemo = {
  id: "maplibre:countries",
  zh: "MapLibre · 世界政区",
  en: "MapLibre · Countries",
  source: {
    type: "vector",
    scheme: "xyz",
    tileSize: 512,
    minzoom: 0,
    maxzoom: 6,
    tiles: ["https://demotiles.maplibre.org/tiles/{z}/{x}/{y}.pbf"],
    attribution: "MapLibre Demo Tiles · Countries",
  },
};
export function preset(body: string, id: string) {
  if (body === "earth" && id === maplibreDemo.id) return maplibreDemo;
  return body === "earth" ? earthSources.find((s) => s.id === id) : undefined;
}
