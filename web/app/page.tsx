import Workspace from "./workspace";
export default function Page() {
  return (
    <>
      <link rel="preload" href="/wasm/spaceeyes_core_bg.wasm" as="fetch" type="application/wasm" crossOrigin="anonymous" fetchPriority="high" />
      <link rel="modulepreload" href="/wasm/spaceeyes_core.js" />
      {["trajectory", "starfield", "solar-surface", "solar-material", "solar-lighting", "galaxy-theme"].map(name => (
        <link key={name} rel="preload" href={`/assets/shaders/${name}.wgsl`} as="fetch" crossOrigin="anonymous" fetchPriority="low" />
      ))}
      <Workspace />
    </>
  );
}
