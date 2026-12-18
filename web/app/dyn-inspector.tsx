"use client";
import { useCopy } from "./preferences";
import { useEffect, useRef, useState } from "react";
import { ResourceClient } from "../../platform/resource-client.ts";
import { decodeDyn } from "../../platform/dyn-decoder.ts";
import { dynCatalog, type DynId } from "../lib/dyn-catalog";
export default function DynInspector() {
  const session = useRef<{
    controller: AbortController;
    client: ResourceClient;
  } | null>(null);
  const { t } = useCopy();
  const [result, setResult] = useState({
      status: "check" as "check" | "loading" | "failed" | "cancelled" | "done",
      text: "",
    }),
    [busy, setBusy] = useState(false);
  function cancel() {
    session.current?.controller.abort();
    session.current?.client.clear();
    session.current = null;
  }
  useEffect(() => {
    const hide = () => cancel();
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      cancel();
    };
  }, []);
  async function inspect(id: DynId) {
    cancel();
    const current = {
      controller: new AbortController(),
      client: new ResourceClient(
        Object.entries(dynCatalog).map(([id, entry]) => ({
          id,
          path: `/api/dyn/${id}`,
          maxBytes: entry.bytes,
        })),
      ),
    };
    session.current = current;
    setBusy(true);
    setResult({ status: "loading", text: "NASA DYN · SHA-256…" });
    try {
      const bytes = await current.client.read(id, current.controller.signal);
      const decoded = decodeDyn(bytes);
      if (session.current !== current) return;
      setResult({
        status: "done",
        text: `DYN ${decoded.type} / ${decoded.kind} · v${decoded.version} · N = ${decoded.kind === "index" ? decoded.segments.length : decoded.records.length}\nET ${decoded.coverage.start} … ${decoded.coverage.end}\n${dynCatalog[id].source}`,
      });
    } catch (error) {
      if (session.current === current)
        setResult({ status: "failed", text: String(error) });
    } finally {
      if (session.current === current) setBusy(false);
    }
  }
  return (
    <section className="timeline">
      <h2>NASA DYN</h2>

      {Object.keys(dynCatalog).map((id) => (
        <button
          key={id}
          disabled={busy}
          onClick={() => void inspect(id as DynId)}
        >
          {t.check} DYN · {id}
        </button>
      ))}
      <button
        disabled={!busy}
        onClick={() => {
          cancel();
          setBusy(false);
          setResult({ status: "cancelled", text: "" });
        }}
      >
        {t.cancel}
      </button>
      <pre
        style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        role="status"
      >
        {result.status === "done"
          ? "✓"
          : result.status === "loading"
            ? t.progress
            : t[result.status]}{" "}
        <bdi dir="ltr">{result.text}</bdi>
      </pre>
    </section>
  );
}
