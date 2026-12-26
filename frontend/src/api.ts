import { loadJob, saveJob } from "./jobpost";
import type { ResumeData, SnapshotMeta, SnapshotState, Version, VersionMeta } from "./model";

const BASE: string = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8756";

export class OfflineError extends Error {
  constructor() {
    super("Refit's background service isn't responding. Try again in a moment.");
  }
}
export class ApiError extends Error {
  status: number;
  line: number | null;
  log: string;
  constructor(status: number, detail: string, line: number | null = null, log = "") {
    super(detail);
    this.status = status;
    this.line = line;
    this.log = log;
  }
}

// The typesetter's own wording means nothing to most people.
const PLAIN: [RegExp, string][] = [
  [/undefined control sequence/i, "LaTeX doesn't recognize a command. Check for a typo after a backslash (\\)."],
  [/runaway argument|file ended|missing [{}] inserted|extra \}|too many \}/i, "A { or } is missing or there's one too many."],
  [/environment .* undefined|\\begin\{.*\\end\{|extra \\end|no \\end/i, "A \\begin{…} and \\end{…} don't match up."],
  [/missing \$|misplaced alignment|you can't use/i, "A special character like &, _, # or $ needs a backslash in front of it."],
  [/no pages/i, "There's nothing to print yet. Add your name or some content."],
  [/timed out/i, "Building the preview took too long. Try again."],
];
export function explain(detail: string): string {
  return PLAIN.find(([pattern]) => pattern.test(detail))?.[1] ?? detail;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(BASE + path, init);
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new OfflineError();
  }
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  const detail = typeof body?.detail === "string" ? body.detail : `Something went wrong (error ${res.status}).`;
  const plain = explain(detail);
  const log = [plain === detail ? "" : detail, body?.log ?? ""].filter(Boolean).join("\n\n");
  throw new ApiError(res.status, plain, body?.line ?? null, log);
}

const json = <T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> =>
  request(path, {
    method,
    signal,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }).then((r) => (r.status === 204 ? (undefined as T) : (r.json() as Promise<T>)));

const bytes = (path: string) => request(path).then(async (r) => new Uint8Array(await r.arrayBuffer()));
const v = (id: string) => `/versions/${encodeURIComponent(id)}`;

export type Deleted = { id: string; name: string; deletedAt: string };
export type CompileInput = { data: ResumeData } | { source: string };
export type SharedCopy = { versionId: string; name: string; mode: "form" | "source"; text: string };
export type BulletChange = { versionId: string; was: string; text: string };
export type LibraryVersion = { id: string; name: string; mode: "form" | "source"; data: ResumeData };
export type Compiled = { pdf: Uint8Array; warnings: string[] };
export type Imported = { importId: string; data: ResumeData; unplaced: string[] };

export const api = {
  health: () => json<{ ok: boolean; tectonic: boolean }>("GET", "/health"),
  list: () => json<VersionMeta[]>("GET", "/versions"),
  create: (body: { name: string; data?: ResumeData; importId?: string }) => json<Version>("POST", "/versions", body),
  get: (id: string) => json<Version>("GET", v(id)),
  update: (id: string, patch: { name?: string; data?: ResumeData; source?: string }) => json<Version>("PUT", v(id), patch),
  shared: (id: string) => json<Record<string, SharedCopy[]>>("GET", `${v(id)}/shared`),
  updateShared: (id: string, bulletId: string, changes: BulletChange[]) =>
    json<{ updated: string[]; skipped: string[] }>("POST", `${v(id)}/shared/${encodeURIComponent(bulletId)}`, { changes }),
  duplicate: async (id: string, name: string) => {
    const copy = await json<Version>("POST", `${v(id)}/duplicate`, { name });
    saveJob(copy.id, loadJob(id)); // a copy is tailored for the same post
    return copy;
  },
  remove: (id: string) => json<void>("DELETE", v(id)),
  deleted: () => json<Deleted[]>("GET", "/deleted"),
  undelete: (id: string) => json<Version>("POST", `/deleted/${encodeURIComponent(id)}/restore`),
  erase: (id: string) => json<void>("DELETE", `/deleted/${encodeURIComponent(id)}`),
  detach: (id: string) => json<Version>("POST", `${v(id)}/detach`),
  /** Back to the forms. Refused (409) when the LaTeX says more than they can hold, unless forced. */
  attach: (id: string, force = false) => json<Version>("POST", `${v(id)}/attach${force ? "?force=true" : ""}`),
  snapshots: (id: string) => json<SnapshotState[]>("GET", `${v(id)}/snapshots`),
  snapshot: (id: string, label: string) => json<SnapshotMeta>("POST", `${v(id)}/snapshots`, { label }),
  readSnapshot: (id: string, sid: string) =>
    json<{ mode: "form" | "source"; source: string | null; data: ResumeData }>("GET", `${v(id)}/snapshots/${encodeURIComponent(sid)}`),
  restore: (id: string, sid: string) => json<Version>("POST", `${v(id)}/snapshots/${encodeURIComponent(sid)}/restore`),
  original: (id: string) => bytes(`${v(id)}/original`),
  backup: () => bytes("/backup"),
  restoreBackup(file: File) {
    const form = new FormData();
    form.append("file", file);
    return request("/restore", { method: "POST", body: form }).then((r) => r.json() as Promise<{ added: number; skipped: number }>);
  },
  library: () => json<LibraryVersion[]>("GET", "/library"),
  importPdf(file: File) {
    const form = new FormData();
    form.append("file", file);
    return request("/import", { method: "POST", body: form }).then((r) => r.json() as Promise<Imported>);
  },
  importedPdf: (importId: string) => bytes(`/import/${encodeURIComponent(importId)}/pdf`),
  async compile(input: CompileInput & { live?: boolean }, signal?: AbortSignal): Promise<Compiled> {
    const res = await json<{ pdf: string; warnings: string[] }>("POST", "/compile", input, signal);
    const bin = atob(res.pdf);
    return { pdf: Uint8Array.from(bin, (c) => c.charCodeAt(0)), warnings: res.warnings };
  },
  latex: (data: ResumeData) => json<{ source: string }>("POST", "/latex", { data }),
};
