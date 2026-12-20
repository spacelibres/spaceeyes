// Curated summaries, independent of ephemeris coverage and the optional AI service.
export const sites: Record<string, [string, string]> = {
  mercury: [
    "水星几乎没有大气，白昼的天空依旧漆黑。",
    "Mercury has a tenuous exosphere. Its daytime sky stays dark.",
  ],
  venus: [
    "金星厚重的二氧化碳大气和硫酸云遮住了星空。",
    "Dense carbon dioxide and sulfuric acid clouds hide the stars on Venus.",
  ],
  earth: [
    "地球的自转带动星空在当地地平线上升起、落下。",
    "Earth’s rotation makes stars appear to rise and set.",
  ],
  moon: [
    "月球始终以近似同一面对着地球。从月球正面看，地球在天空中移动很少。",
    "The Moon keeps nearly the same face toward Earth, so Earth barely moves in the near-side sky.",
  ],
  mars: [
    "火星的稀薄大气以二氧化碳为主，尘埃会改变天空的颜色。",
    "Dust colors the sky in Mars’ thin carbon dioxide atmosphere.",
  ],
  jupiter: [
    "木星的明暗云带以不同速度运动，大红斑是长期存在的风暴。",
    "Jupiter’s bands move at different speeds. The Great Red Spot is a long-lived storm.",
  ],
  saturn: [
    "土星环主要由冰粒构成，越靠近赤道，环面看起来越薄。",
    "Saturn’s rings are mainly ice. They look thinner as you approach the equatorial plane.",
  ],
  uranus: [
    "天王星的自转轴近乎横躺在轨道面上，两极会经历漫长的白昼与黑夜。",
    "Uranus spins nearly on its side. Its poles experience very long days and nights.",
  ],
  neptune: [
    "海王星是距离太阳最远的行星，强风推动高空云层。",
    "Neptune is the outermost planet. Powerful winds drive its clouds.",
  ],
  sc_iss: [
    "国际空间站在近地轨道上约每 90 分钟绕地球一周。",
    "The International Space Station orbits Earth about once every 90 minutes.",
  ],
};
export function source(id: string) {
  if (id === "sc_iss")
    return "https://www.nasa.gov/international-space-station/space-station-facts-and-figures/";
  return "https://science.nasa.gov/" + id + "/facts/";
}
