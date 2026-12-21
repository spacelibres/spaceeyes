"use client";
import { useEffect, useState } from "react";
import { earthSources, maplibreDemo, preset } from "../lib/planet-sources.ts";
import {
  autoEarth,
  configured,
  key,
  type Config,
} from "../lib/surface-tiles.ts";

const bodies = [
  "earth",
  "moon",
  "mars",
  "mercury",
  "venus",
  "jupiter",
  "saturn",
  "uranus",
  "neptune",
];
const names = [
  "地球",
  "月球",
  "火星",
  "水星",
  "金星",
  "木星",
  "土星",
  "天王星",
  "海王星",
];
function saved(): Config[] {
  try {
    return configured(localStorage.getItem(key));
  } catch {}
  return configured(null);
}
function empty(body: string): Config {
  return { body, map: "", models: "", opacity: 1 };
}
export default function SurfaceOptions({ language }: { language: string }) {
  const zh = language.startsWith("zh");
  const [item, set] = useState(empty("earth"));

  const [advanced, showAdvanced] = useState(false);
  const selected = preset(item.body, item.map);
  const [note, notify] = useState("");
  function choose(body: string) {
    set(saved().find((x) => x.body === body) ?? empty(body));
    showAdvanced(body !== "earth");
    notify("");
  }
  useEffect(() => {
    choose("earth");
  }, []);
  function apply(c: Config) {
    try {
      const list = saved().filter((x) => x.body !== c.body);
      if (c.body === "earth" || c.map || c.models) list.push(c);
      localStorage.setItem(key, JSON.stringify(list));
      set(c);
      window.dispatchEvent(new Event("surface-config"));
      notify(
        c.map || c.models
          ? zh
            ? "已保存，靠近所选天体加载"
            : "Saved · zoom to this body"
          : zh
            ? "已关闭"
            : "Off",
      );
    } catch {
      notify(zh ? "无法保存" : "Storage unavailable");
    }
  }
  return (
    <details className="surface-options">
      <summary>{zh ? "行星图层" : "Planet layers"}</summary>
      <select
        aria-label={zh ? "天体" : "Body"}
        value={item.body}
        onChange={(e) => choose(e.target.value)}
      >
        {bodies.map((b, i) => (
          <option key={b} value={b}>
            {zh ? names[i] : b.toUpperCase()}
          </option>
        ))}
      </select>
      {item.body === "earth" && (
        <label>
          {zh ? "地球影像" : "Earth imagery"}
          <select
            value={
              item.map === autoEarth
                ? autoEarth
                : (selected?.id ?? (item.map ? "custom" : ""))
            }
            onChange={(e) => {
              const map = e.target.value;
              if (map === "custom") {
                showAdvanced(true);
                return;
              }
              apply({ ...item, map, opacity: item.opacity || 1 });
            }}
          >
            <option value={maplibreDemo.id}>
              {zh ? maplibreDemo.zh : maplibreDemo.en}
            </option>
            <option value={autoEarth}>
              {zh ? "自动高清 · 随缩放加载" : "Auto HD · Zoom detail"}
            </option>
            <option value="">{zh ? "仅本地地表" : "Local surface only"}</option>
            {earthSources.map((s) => (
              <option key={s.id} value={s.id}>
                {zh ? s.zh : s.en}
              </option>
            ))}
            <option value="custom">{zh ? "自定义…" : "Custom…"}</option>
          </select>
        </label>
      )}
      {selected && (
        <small>
          {selected === maplibreDemo ? "MapLibre" : "NASA GIBS"} · Z0–
          {selected.source.maxzoom}
        </small>
      )}
      <label>
        {zh ? "影像不透明度" : "Opacity"} · {Math.round(item.opacity * 100)}%
        <input
          type="range"
          min="0"
          max="1"
          step=".05"
          value={item.opacity}
          onChange={(e) => set({ ...item, opacity: Number(e.target.value) })}
          onPointerUp={(e) =>
            apply({ ...item, opacity: Number(e.currentTarget.value) })
          }
          onKeyUp={(e) =>
            apply({ ...item, opacity: Number(e.currentTarget.value) })
          }
        />
      </label>
      <details
        open={advanced}
        onToggle={(e) => showAdvanced(e.currentTarget.open)}
      >
        <summary>
          {zh
            ? "高级 · 自定义图源与 3D Tiles"
            : "Advanced · Custom sources & 3D Tiles"}
        </summary>
        <label>
          MapLibre · XYZ / TileJSON
          <input
            value={selected || item.map === autoEarth ? "" : item.map}
            placeholder="https://…/{z}/{x}/{y}.webp"
            onChange={(e) => set({ ...item, map: e.target.value.trim() })}
          />
        </label>
        <label>
          3D Tiles 1.1 · GLB
          <input
            value={item.models}
            placeholder="https://…/tileset.json"
            onChange={(e) => set({ ...item, models: e.target.value.trim() })}
          />
        </label>
        <small>
          {zh
            ? "仅使用可信公开地址，保存在本机。"
            : "Trusted public URLs only · saved locally"}
        </small>
        <div>
          <button type="button" onClick={() => apply(item)}>
            {zh ? "应用" : "Apply"}
          </button>
          <button type="button" onClick={() => apply(empty(item.body))}>
            {zh ? "清除" : "Clear"}
          </button>
        </div>
      </details>
      <output>{note}</output>
    </details>
  );
}
export function LayerCredit() {
  const [text, set] = useState("");
  useEffect(() => {
    const update = (e: Event) => set((e as CustomEvent<string>).detail);
    window.addEventListener("surface-status", update);
    return () => window.removeEventListener("surface-status", update);
  }, []);
  return text ? <small className="surface-credit">{text}</small> : null;
}
