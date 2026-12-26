import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, type Imported } from "./api";
import type { Version } from "./model";
import { Editor, type Guard, type Side } from "./screens/Editor";
import { Home } from "./screens/Home";
import { Review } from "./screens/Review";
import { TitleBar } from "./TitleBar";
import { Toaster, toast } from "./ui";

type Screen = { at: "home" } | { at: "review"; result: Imported; fileName: string; taken: string[] } | { at: "editor"; version: Version; start?: Side };

export default function App() {
  const [health, setHealth] = useState<{ tectonic: boolean } | null>(null);
  const [waiting, setWaiting] = useState(true); // still within the normal start-up time
  const [attempt, setAttempt] = useState(0);
  const [screen, setScreen] = useState<Screen>({ at: "home" });
  const guard = useRef<Guard | null>(null);
  const reviewing = useRef(false);
  reviewing.current = screen.at === "review";

  // The engine starts alongside the window, so keep polling until it answers.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    setWaiting(true);
    const check = () => api.health().then(
      (h) => !stop && setHealth(h),
      () => {
        if (stop) return;
        if (Date.now() - started > 10_000) setWaiting(false);
        timer = setTimeout(check, 1500);
      },
    );
    check();
    return () => { stop = true; clearTimeout(timer); };
  }, [attempt]);

  // Never lose the last keystrokes (or an unsaved import) when the window closes.
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => { if (guard.current?.dirty() || reviewing.current) e.preventDefault(); };
    const stray = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    addEventListener("dragover", stray);
    addEventListener("drop", stray); // otherwise a dropped file would replace the app
    if (!isTauri()) addEventListener("beforeunload", unload);
    let insist = false;
    const listening = isTauri()
      ? getCurrentWindow().onCloseRequested(async (e) => {
          if (insist) return;
          if (reviewing.current) {
            e.preventDefault();
            insist = true;
            toast("This import isn't saved yet. Close again to discard it.", { error: true });
          } else if (guard.current?.dirty()) {
            try {
              await guard.current.flush();
            } catch {
              e.preventDefault();
              insist = true;
              toast("Your latest changes aren't saved. Close again to quit anyway.", { error: true });
            }
          }
          setTimeout(() => (insist = false), 8000);
        })
      : null;
    return () => {
      removeEventListener("dragover", stray);
      removeEventListener("drop", stray);
      removeEventListener("beforeunload", unload);
      listening?.then((off) => off());
    };
  }, []);

  const home = () => setScreen({ at: "home" });
  const edit = (version: Version, start?: Side) => setScreen({ at: "editor", version, start });

  let body;
  if (!health)
    body = (
      <div className="gate" role="status">
        {waiting ? (
          <><span className="spinner" /><p>Starting…</p></>
        ) : (
          <>
            <h1>Refit couldn't finish starting</h1>
            <p>The background service that reads and typesets your versions isn't running. Your saved versions are safe. Quit and reopen the app, or try again.</p>
            <button className="btn primary" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
          </>
        )}
      </div>
    );
  else if (screen.at === "review")
    body = <Review result={screen.result} fileName={screen.fileName} taken={screen.taken} onCancel={home} onSaved={(version) => edit(version, "export")} />;
  else if (screen.at === "editor")
    body = <Editor key={screen.version.id} initial={screen.version} start={screen.start} guard={guard} onBack={home} onOpen={edit} />;
  else body = <Home onOpen={edit} onImported={(result, fileName, taken) => setScreen({ at: "review", result, fileName, taken })} />;

  return (
    <>
      <TitleBar />
      {health && !health.tectonic && (
        <div className="banner" role="alert">
          Previews and PDF export need Tectonic, a free typesetting program. In Terminal run <code>brew install tectonic</code>, then{" "}
          <button className="btn" onClick={() => api.health().then(setHealth, () => {})}>check again</button>
        </div>
      )}
      {body}
      <Toaster />
    </>
  );
}
