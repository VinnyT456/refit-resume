// Autosave queue: debounced, one request in flight, newest edit wins, failed edits are kept and retried.
export type SaveState = "saved" | "pending" | "saving" | "error";

export class Saver<P extends object> {
  private pending: P | null = null;
  private inflight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private send: (patch: P) => Promise<unknown>;
  private delay: number;
  private retry: number;
  state: SaveState = "saved";
  error = "";
  onChange: () => void = () => {};

  constructor(send: (patch: P) => Promise<unknown>, delay = 600, retry = 4000) {
    this.send = send;
    this.delay = delay;
    this.retry = retry;
  }

  get dirty() {
    return this.pending !== null || this.inflight !== null;
  }

  schedule(patch: P) {
    this.pending = { ...this.pending, ...patch };
    if (!this.inflight) this.set("pending");
    this.arm(this.delay);
  }

  /** Resolves once everything is on the backend; rejects if a save fails. */
  async flush(): Promise<void> {
    while (this.dirty) await (this.inflight ?? this.start());
  }

  dispose() {
    clearTimeout(this.timer);
  }

  private arm(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.inflight && this.pending) this.start().catch(() => {});
    }, ms);
  }

  private start(): Promise<void> {
    clearTimeout(this.timer);
    const patch = this.pending!;
    this.pending = null;
    this.set("saving");
    const run = this.send(patch).then(
      () => {
        this.inflight = null;
        this.error = "";
        this.set(this.pending ? "pending" : "saved");
        if (this.pending) this.arm(this.delay);
      },
      (e: unknown) => {
        this.inflight = null;
        this.pending = { ...patch, ...this.pending };
        this.error = e instanceof Error ? e.message : String(e);
        this.set("error");
        this.arm(this.retry);
        throw e;
      },
    );
    this.inflight = run;
    return run;
  }

  private set(state: SaveState) {
    this.state = state;
    this.onChange();
  }
}
