"use client";
import { useEffect, useState } from "react";
import { key, type Config } from "../lib/surface-tiles.ts";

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
    const list = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(list)) return list;
  } catch {}
  return [];
}
function empty(body: string): Config {
  return { body, map: "", models: "", opacity: 1 };
}
export default function SurfaceOptions({ language }: { language: string }) {
  const zh = language.startsWith("zh");
  const [item, set] = useState(empty("earth"));

  const [note, notify] = useState("");
  function choose(body: string) {
    set(saved().find((x) => x.body === body) ?? empty(body));
    notify("");
  }
  useEffect(() => {
    choose("earth");
  }, []);
  function apply(c: Config) {
    try {
      const list = saved().filter((x) => x.body !== c.body);
      if (c.map || c.models) list.push(c);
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
      <label>
        MapLibre · XYZ / TileJSON
        <input
          value={item.map}
          placeholder="https://…/{z}/{x}/{y}.webp"
          onChange={(e) => set({ ...item, map: e.target.value.trim() })}
        />
      </label>
      <label>
        {zh ? "影像不透明度" : "Opacity"} · {Math.round(item.opacity * 100)}%
        <input
          type="range"
          min="0"
          max="1"
          step=".05"
          value={item.opacity}
          onChange={(e) => set({ ...item, opacity: Number(e.target.value) })}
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
