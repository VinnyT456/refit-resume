// pdf.js "legacy" build: the app runs in the system webview, which lags behind the newest browser features.
import { getDocument, GlobalWorkerOptions, PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState } from "react";
import type { PrintedLine } from "./analyze";
import { pick, type Hit, type Run } from "./locate";

GlobalWorkerOptions.workerSrc = workerUrl;
// One worker for every document: the preview redraws as you type, and starting one costs 1.3 MB of script.
let worker: PDFWorker | undefined;
const asset = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;

const open = (bytes: Uint8Array) => {
  if (!worker || worker.destroyed) worker = new PDFWorker();
  return getDocument({
    worker,
    data: bytes.slice(), // pdf.js takes ownership of the buffer it is given
    standardFontDataUrl: asset("standard_fonts"),
    cMapUrl: asset("cmaps"),
    cMapPacked: true,
    wasmUrl: asset("wasm"),
  });
};
const pageText = (items: ({ str: string; hasEOL: boolean } | object)[]) => items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join("");

/** The text inside a PDF, as the preview reads it for the ATS scan. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const task = open(bytes);
  try {
    const doc = await task.promise;
    let raw = "";
    for (let n = 1; n <= doc.numPages; n++) raw += `${pageText((await (await doc.getPage(n)).getTextContent()).items)}\n`;
    return raw;
  } finally {
    task.destroy();
  }
}

/** What to point out on the page. A new `id` is a new place to look. */
export type Mark = { id: string; find: (runs: Run[]) => number[] };
type Page = { canvas: HTMLCanvasElement; view: { width: number; height: number; convertToViewportPoint: (x: number, y: number) => number[] }; runs: Run[] };

/** Renders every page fitted to the width. The previous pages stay up until the new ones are ready. */
export function PdfView({ bytes, label, onPages, onPick, readable, firstOnly, mark }: {
  bytes: Uint8Array; label: string; /** Called once the pages are drawn, with the first line of page two if `readable`. */
  onPages?: (count: number, page2: string, lines: PrintedLine[], raw: string, of: Uint8Array) => void;
  /** Told which text was clicked. Needs `readable`. */
  onPick?: (hit: Hit) => void;
  /** Also put each page's text in the document, for screen readers. */
  readable?: boolean;
  firstOnly?: boolean;
  /** Needs `readable`. */
  mark?: Mark;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const picked = useRef(onPick);
  picked.current = onPick;
  const pagesRead = useRef<Page[]>([]);
  const [read, setRead] = useState(0); // bumps when the text of new pages is in
  const marked = useRef(""); // the last place pointed out
  const following = useRef(false); // false once the reader scrolls for themselves

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const watch = new ResizeObserver(([entry]) => {
      clearTimeout(timer);
      const next = Math.floor(entry.contentRect.width);
      timer = setTimeout(() => next && setWidth(next), 80);
    });
    watch.observe(host.current!);
    return () => { clearTimeout(timer); watch.disconnect(); };
  }, []);

  useEffect(() => {
    const pane = host.current!.closest(".pane.viewer");
    const stop = () => (following.current = false);
    const events = ["wheel", "pointerdown", "keydown"];
    events.forEach((e) => pane?.addEventListener(e, stop, { passive: true }));
    return () => events.forEach((e) => pane?.removeEventListener(e, stop));
  }, []);

  // Keep what is being edited in sight: tint it when the cursor moves there, scroll only if it is off screen.
  useEffect(() => {
    if (!mark) { marked.current = ""; return; }
    const moved = marked.current !== mark.id;
    if (moved) following.current = true;
    const pages = pagesRead.current;
    const pane = host.current!.closest<HTMLElement>(".pane.viewer");
    if (!following.current || !pages.length || !pane || !host.current!.offsetParent) return;
    const runs = pages.flatMap((p) => p.runs);
    const found = mark.find(runs).map((i) => runs[i]);
    const page = pages.find((p) => p.runs.includes(found[0]));
    if (!page) return;
    marked.current = mark.id;
    const boxes = found.filter((r) => page.runs.includes(r)).map((r) => {
      const [, , , d, x, y] = r.transform, h = r.height || Math.abs(d);
      return [page.view.convertToViewportPoint(x, y + h), page.view.convertToViewportPoint(x + r.width, y - h * 0.3)];
    });
    const left = Math.min(...boxes.map((b) => b[0][0])), top = Math.min(...boxes.map((b) => b[0][1]));
    const right = Math.max(...boxes.map((b) => b[1][0])), bottom = Math.max(...boxes.map((b) => b[1][1]));
    const scale = page.canvas.clientWidth / page.view.width;
    const tint = document.createElement("div");
    tint.className = moved ? "page-mark" : "page-mark unseen";
    Object.assign(tint.style, {
      left: `${page.canvas.offsetLeft + left * scale - 3}px`, top: `${page.canvas.offsetTop + top * scale - 1}px`,
      width: `${(right - left) * scale + 6}px`, height: `${(bottom - top) * scale + 2}px`,
    });
    host.current!.append(tint);
    const at = tint.getBoundingClientRect(), box = pane.getBoundingClientRect();
    if (at.top < box.top + 8 || at.bottom > box.bottom - 8)
      pane.scrollTo({ top: pane.scrollTop + at.top - box.top - box.height * 0.35, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const gone = setTimeout(() => tint.remove(), 1600);
    return () => { clearTimeout(gone); tint.remove(); };
  }, [mark?.id, read]);

  useEffect(() => {
    if (!width) return;
    let stale = false;
    const task = open(bytes);
    (async () => {
      const doc = await task.promise;
      const pages: HTMLElement[] = [];
      const drawnPages = [];
      for (let n = 1; n <= (firstOnly ? 1 : doc.numPages) && !stale; n++) {
        const page = await doc.getPage(n);
        const scale = width / page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale: scale * Math.min(window.devicePixelRatio || 1, 3) });
        if (n > 1) {
          const gap = document.createElement("p");
          gap.className = "page-break";
          gap.textContent = `Page ${n}`;
          pages.push(gap);
        }
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${label}, page ${n} of ${doc.numPages}`);
        await page.render({ canvas, viewport }).promise;
        pages.push(canvas);
        drawnPages.push({ page, canvas });
      }
      if (stale) return;
      pagesRead.current = []; // the old canvases are about to go
      host.current?.replaceChildren(...pages); // show the pages first; reading their text can follow
      setError(false);
      setDrawn(true);
      let page2 = "";
      const lines: PrintedLine[] = [];
      let raw = ""; // as stored, which the grouped lines are not
      const seen: Page[] = []; // handed over whole: half a document would point at the wrong place
      if (readable) {
        for (const [i, { page, canvas }] of drawnPages.entries()) {
          const { items } = await page.getTextContent();
          if (stale) return;
          const text = document.createElement("div");
          text.className = "sr-only page-text";
          text.textContent = pageText(items);
          canvas.after(text);
          const view = page.getViewport({ scale: 1 }), earlier = raw, runs = items.filter((it) => "str" in it) as Run[];
          seen.push({ canvas, view, runs });
          const under = (e: MouseEvent) => {
            if (!picked.current) return null;
            const box = canvas.getBoundingClientRect();
            const [x, y] = view.convertToPdfPoint(((e.clientX - box.left) / box.width) * view.width, ((e.clientY - box.top) / box.height) * view.height);
            return pick(runs, x, y, earlier);
          };
          canvas.onmousemove = (e) => (canvas.style.cursor = under(e) ? "pointer" : "");
          canvas.onclick = (e) => { const hit = under(e); if (hit) picked.current!(hit); };
          raw += `${text.textContent}\n`;
          let y = NaN;
          for (const it of items) {
            if (!("str" in it) || !it.str.trim()) continue;
            if (Math.abs(it.transform[5] - y) < 2) lines[lines.length - 1].text += ` ${it.str}`;
            else lines.push({ page: i + 1, text: it.str });
            y = it.transform[5];
          }
          if (i === 1) page2 = (text.textContent.split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 60);
        }
      }
      pagesRead.current = seen;
      setRead((n) => n + 1);
      onPages?.(doc.numPages, page2, lines, raw, bytes);
    })().catch((e) => {
      if (!stale) { console.error(e); setError(true); }
    });
    return () => { stale = true; task.destroy(); };
  }, [bytes, width, label, readable, firstOnly]);

  return (
    <>
      {error && <p className="notice error">This PDF couldn't be displayed.</p>}
      {!drawn && !error && <div className="paper-placeholder"><p>Drawing the page…</p></div>}
      <div className="pages" ref={host} />
    </>
  );
}

export async function pageCount(bytes: Uint8Array): Promise<number> {
  if (!worker || worker.destroyed) worker = new PDFWorker();
  const task = getDocument({ worker, data: bytes.slice() });
  try {
    return (await task.promise).numPages;
  } finally {
    task.destroy();
  }
}
