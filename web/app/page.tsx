import Workspace from "./workspace";
export default function Page() {
  return (
    <>
      <link rel="preload" href="/wasm/spaceeyes_core_bg.wasm" as="fetch" type="application/wasm" crossOrigin="anonymous" fetchPriority="high" />
      <link rel="modulepreload" href="/wasm/spaceeyes_core.js" />
      <Workspace />
    </>
  );
}
