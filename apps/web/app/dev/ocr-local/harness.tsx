"use client";

import { unsupportedReason, type PageResult, type Unsupported } from "@receipt-ocr/ocr-local";
import { Button } from "@receipt-ocr/ui/components/button";
import { useEffect, useRef, useState } from "react";
import type { LocalOcr } from "@/lib/ocr-local/client";

type Run = {
  file: string;
  source: File;
  width: number;
  height: number;
  /** One entry per repeat; the first read of a fresh worker includes its cold start. */
  totals: number[];
  last: PageResult;
  decodeMs: number;
};

type State =
  | { phase: "checking" }
  | { phase: "unsupported"; reason: Unsupported }
  | { phase: "idle" | "loading" | "reading" }
  | { phase: "error"; message: string };

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
};
const ms = (v: number) => `${Math.round(v)} ms`;

type Reader = Pick<LocalOcr, "read" | "dispose">;

/**
 * The same pipeline on the page's main thread. DevTools CPU throttling slows only the page, not
 * dedicated workers, so this mode is what a throttled (low-end phone proxy) measurement needs.
 */
async function mainThreadReader(): Promise<{ client: Reader; initMs: number }> {
  const t0 = performance.now();
  const { SUMOOCR_TINY, readPage } = await import("@receipt-ocr/ocr-local");
  const { loadModel } = await import("@receipt-ocr/ocr-local/runtime");
  const { pixels } = await import("@/lib/ocr-local/pixels");
  const loaded = await loadModel(SUMOOCR_TINY);
  const initMs = performance.now() - t0;
  const client: Reader = {
    async read(bitmap) {
      try {
        const start = performance.now();
        const page = pixels(bitmap);
        const decodeMs = performance.now() - start;
        const result = await readPage(page, SUMOOCR_TINY, loaded.decoder, loaded.engine);
        return { result, decodeMs };
      } finally {
        bitmap.close();
      }
    },
    dispose() {},
  };
  return { client, initMs };
}

declare global {
  interface Window {
    /** Results for scripted measurement runs (DevTools). */
    __ocrHarness?: { coldMs?: number; initMs?: number; runs: Run[] };
  }
}

export function OcrHarness() {
  const [state, setState] = useState<State>({ phase: "checking" });
  const [cold, setCold] = useState<{ coldMs: number; initMs: number } | null>(null);
  const [download, setDownload] = useState<number | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [repeats, setRepeats] = useState(3);
  const [mainThread, setMainThread] = useState(false);
  const ocr = useRef<Reader | null>(null);
  const files = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const reason = unsupportedReason();
    setState(reason ? { phase: "unsupported", reason } : { phase: "idle" });
    window.__ocrHarness = { runs: [] };
    return () => ocr.current?.dispose();
  }, []);

  async function ensureLoaded() {
    if (ocr.current) return;
    setState({ phase: "loading" });
    const t0 = performance.now();
    let client: Reader;
    let initMs: number;
    if (mainThread) {
      ({ client, initMs } = await mainThreadReader());
    } else {
      const { createLocalOcr } = await import("@/lib/ocr-local/client");
      client = createLocalOcr({
        onProgress: (loaded, total) => setDownload(Math.floor((100 * loaded) / total)),
      });
      initMs = await (client as LocalOcr).init();
    }
    ocr.current = client;
    const timing = { coldMs: performance.now() - t0, initMs };
    setCold(timing);
    Object.assign(window.__ocrHarness!, timing);
  }

  async function readAll() {
    const picked = [...(files.current?.files ?? [])];
    if (!picked.length) return;
    try {
      await ensureLoaded();
      setState({ phase: "reading" });
      const done: Run[] = [];
      for (const file of picked) {
        const totals: number[] = [];
        let last: { result: PageResult; decodeMs: number } | null = null;
        let size = { width: 0, height: 0 };
        for (let i = 0; i < repeats; i++) {
          const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
          size = { width: bitmap.width, height: bitmap.height };
          last = await ocr.current!.read(bitmap);
          totals.push(last.result.timings.totalMs);
        }
        done.push({
          file: file.name,
          source: file,
          ...size,
          totals,
          last: last!.result,
          decodeMs: last!.decodeMs,
        });
        setRuns([...done]);
      }
      window.__ocrHarness!.runs = done;
      setState({ phase: "idle" });
    } catch (error) {
      setState({ phase: "error", message: error instanceof Error ? error.message : "failed" });
    }
  }

  if (state.phase === "unsupported") {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <h1 className="text-lg font-semibold">On-device OCR harness</h1>
        <p className="mt-2 text-sm" role="status">
          On-device reading isn&apos;t supported in this browser ({state.reason}).
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-lg font-semibold">On-device OCR harness</h1>
        <p className="text-sm text-muted-foreground">
          SumoOCR tiny in a module worker, ONNX Runtime Web on one WASM thread. Development and
          flagged preview builds only.
        </p>
      </header>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Images
          <input ref={files} type="file" accept="image/*" multiple className="text-sm" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Reads per image
          <input
            type="number"
            min={1}
            max={20}
            value={repeats}
            onChange={(e) => setRepeats(Math.max(1, Number(e.target.value) || 1))}
            className="w-20 rounded-md border bg-background px-2 py-1"
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={mainThread}
            disabled={cold !== null}
            onChange={(e) => setMainThread(e.target.checked)}
          />
          Main thread (for CPU throttling)
        </label>
        <Button onClick={readAll} disabled={state.phase === "loading" || state.phase === "reading"}>
          {state.phase === "loading" && download !== null
            ? `Loading model ${download}%`
            : state.phase === "loading"
              ? "Loading model"
              : state.phase === "reading"
                ? "Reading"
                : "Read"}
        </Button>
      </div>
      <p className="font-mono text-sm" role="status" aria-live="polite">
        {state.phase === "error" && `Error: ${state.message}`}
        {cold && `cold start ${ms(cold.coldMs)} (worker init ${ms(cold.initMs)})`}
      </p>
      {runs.map((run) => (
        <RunView key={run.file} run={run} />
      ))}
    </main>
  );
}

function RunView({ run }: { run: Run }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const t = run.last.timings;

  useEffect(() => {
    const file = run.source;
    const el = canvas.current;
    if (!file || !el) return;
    let cancelled = false;
    void createImageBitmap(file, { imageOrientation: "from-image" }).then((bitmap) => {
      if (cancelled) return;
      el.width = Math.round(Math.min(bitmap.width, 480));
      el.height = Math.round((bitmap.height * el.width) / bitmap.width);
      // Boxes are in the pixels the pipeline read, which may be a downscaled copy.
      const scale = el.width / run.last.page.width;
      const ctx = el.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0, el.width, el.height);
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = 1.5;
      for (const line of run.last.lines) {
        ctx.beginPath();
        line.box.forEach((p, i) =>
          (i ? ctx.lineTo : ctx.moveTo).call(ctx, p.x * scale, p.y * scale),
        );
        ctx.closePath();
        ctx.stroke();
      }
      bitmap.close();
    });
    return () => {
      cancelled = true;
    };
  }, [run]);

  return (
    <section className="space-y-3 border-t pt-4">
      <h2 className="font-mono text-sm font-semibold">
        {run.file} ({run.width} x {run.height}, read at {run.last.page.width} x{" "}
        {run.last.page.height}, detector{" "}
        {run.last.detector.map((d) => `${d.width} x ${d.height}`).join(", ")})
      </h2>
      <p className="font-mono text-xs">
        reads {run.totals.map((v) => Math.round(v)).join(", ")} ms; median {ms(median(run.totals))}
        {" | "}last: decode {ms(run.decodeMs)}, prep {ms(t.prepMs)}, detect {ms(t.detectMs)}, boxes{" "}
        {ms(t.boxesMs)}, crop {ms(t.cropMs)}, recognise {ms(t.recogniseMs)}; {run.last.lines.length}{" "}
        lines of {run.last.boxes} boxes, {run.last.skipped} skipped
      </p>
      <div className="grid gap-4 md:grid-cols-[480px_1fr]">
        <canvas ref={canvas} className="max-w-full border" />
        <table className="w-full font-mono text-xs">
          <thead>
            <tr className="text-left">
              <th className="pr-2">text</th>
              <th className="pr-2">conf</th>
              <th>min</th>
            </tr>
          </thead>
          <tbody>
            {run.last.lines.map((line, i) => (
              <tr key={i}>
                <td className="pr-2">{line.text}</td>
                <td className="pr-2">{line.conf.toFixed(3)}</td>
                <td>{line.minConf.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
