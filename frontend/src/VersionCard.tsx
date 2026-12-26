import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { bulletCounts, isBlank, type ResumeData, type VersionMeta } from "./model";
import { pageCount, PdfView } from "./pdf";
import { when } from "./ui";

type Card = { pdf?: Uint8Array; pages?: number; summary: string; facts: [label: string, value: number][] };

// shortcut: typesets each version once per launch and keeps it in memory; cache on disk if startup feels slow.
const cache = new Map<string, Promise<Card>>();
let queue: Promise<unknown> = Promise.resolve(); // one compile at a time

const EMPTY = "Nothing filled in yet";
// An entry added but not typed in yet is not a job or a school.
const written = (value: unknown): boolean => typeof value === "string" ? !!value.trim()
  : !!value && typeof value === "object" && Object.entries(value).some(([key, v]) => key !== "id" && written(v));
export function facts(data: ResumeData): Card["facts"] {
  const counts: Card["facts"] = [["education", "School"], ["experience", "Job"], ["projects", "Project"]].map(([type, one]) => {
    const n = data.sections.reduce((sum, s) => sum + (s.type === type ? s.items.filter(written).length : 0), 0);
    return [n === 1 ? one : `${one}s`, n];
  });
  const bullets = bulletCounts(data);
  return [...counts, [bullets.shown === 1 ? "Bullet" : "Bullets", bullets.shown] as Card["facts"][number],
    ["Hidden", bullets.hidden] as Card["facts"][number]].filter(([, n]) => n > 0);
}

function load(v: VersionMeta): Promise<Card> {
  const key = `${v.id} ${v.updatedAt}`;
  let card = cache.get(key);
  if (!card) {
    card = queue.then(async () => {
      const full = await api.get(v.id);
      const source = full.mode === "source";
      const summary = source ? "Laid out with your own LaTeX" : !isBlank(full.data) ? full.data.header.name.trim() || "No name yet" : EMPTY;
      const pdf = summary === EMPTY ? undefined : await api.compile(source ? { source: full.source ?? "" } : { data: full.data }).then((o) => o.pdf, () => undefined);
      return { pdf, pages: pdf && (await pageCount(pdf)), summary, facts: source || summary === EMPTY ? [] : facts(full.data) };
    });
    // A failed typeset is not kept, so the next visit tries again.
    queue = card.then((c) => c.summary !== EMPTY && !c.pdf && cache.delete(key), () => cache.delete(key));
    cache.set(key, card);
  }
  return card;
}

export function useCard(v: VersionMeta, wanted = true): Card | undefined {
  const [card, setCard] = useState<Card>();
  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    load(v).then((c) => !stale && setCard(c), () => {});
    return () => { stale = true; };
  }, [v.id, v.updatedAt, wanted]);
  return card;
}

/** First page of a version, cropped by its container. */
export function Thumb({ card }: { card?: Card }) {
  return (
    <span className="thumb">
      {card?.pdf ? <PdfView bytes={card.pdf} label="" firstOnly /> : <span className="thumb-wait">{!card ? "" : card.summary === EMPTY ? EMPTY : "No preview"}</span>}
    </span>
  );
}

/** One version in the strip: click to look at it, again to open it. */
export function VersionCard({ v, selected, busy, onClick }: { v: VersionMeta; selected: boolean; busy: boolean; onClick: () => void }) {
  const item = useRef<HTMLLIElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => entry.isIntersecting && setSeen(true));
    watch.observe(item.current!);
    return () => watch.disconnect();
  }, []);
  const card = useCard(v, seen);
  return (
    <li className="card-version" ref={item}>
      <button className="version-open" aria-current={selected || undefined} aria-disabled={busy || undefined} onClick={onClick}>
        <span aria-hidden="true" className="card-page"><Thumb card={card} /></span>
        <span className="card-text">
          <strong title={v.name}>{v.name}</strong>
          {/* A past year needs the room the time would take. */}
          <span className="muted">{when(v.updatedAt).replace(/(\d{4}) at .*/, "$1")}</span>
          {v.mode === "source" && <span className="tag">LaTeX</span>}
        </span>
      </button>
    </li>
  );
}
