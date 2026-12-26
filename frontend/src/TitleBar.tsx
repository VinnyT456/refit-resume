import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon, Modal, type IconName } from "./ui";

type Theme = "system" | "light" | "dark";
const THEMES: [Theme, IconName, string][] = [["system", "monitor", "Match system"], ["light", "sun", "Light"], ["dark", "moon", "Dark"]];
const dark = matchMedia("(prefers-color-scheme: dark)");
const saved = (): Theme => (localStorage.getItem("theme") as Theme | null) ?? "system";

/** Called before first render so the window never flashes the wrong colors. */
export function applyTheme(theme: Theme = saved()) {
  document.documentElement.dataset.theme = theme === "system" ? (dark.matches ? "dark" : "light") : theme;
  if (isTauri()) getCurrentWindow().setTheme(theme === "system" ? null : theme).catch(console.error);
}

// On macOS the native title is hidden (tauri.macos.conf.json) and drawn here, truly centered.
// Windows and Linux keep their own title bar, so the name isn't repeated there.
const showName = !isTauri() || /Mac/.test(navigator.userAgent);

export function TitleBar() {
  const [theme, setTheme] = useState<Theme>(saved);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const follow = () => applyTheme();
    dark.addEventListener("change", follow);
    return () => dark.removeEventListener("change", follow);
  }, []);
  return (
    <div className="titlebar" data-tauri-drag-region>
      {showName && <span className="title" data-tauri-drag-region translate="no"><img src="logo.svg" alt="" data-tauri-drag-region />Refit</span>}
      <button type="button" className="chrome-btn" aria-label="Help" title="Help" onClick={() => setHelp(true)}><Icon name="help" /></button>
      {help && (
        <Modal title="Help" onClose={() => setHelp(false)}>
          <div className="modal-body help-body" tabIndex={0} role="region" aria-label="Help topics">
            <h3>What imports well</h3>
            <p>A PDF with selectable text, in English, one column. Scans and photos can't be read. Check the result against your file before saving it.</p>
            <h3>Versions and snapshots</h3>
            <p>A version is one resume for one purpose. A snapshot is a point inside a version that you can view and restore from History.</p>
            <h3>Tailoring for a job</h3>
            <p>Use Tailor a copy, then tick “Hide in this version” under any bullet you want to leave out. The text stays there for later.</p>
            <h3>Fixing a bullet everywhere</h3>
            <p>Edit it, then choose “Update in other versions” under it to send the new text to your tailored copies.</p>
            <h3>Bold and italic</h3>
            <p>In bullets and paragraphs, select words, then click B or I under the field, or use ⌘B or ⌘I. They show in the field as **bold** and *italic*.</p>
            <h3>Sending it</h3>
            <p>Check and export lists missing details and the page count, saves the PDF, and can copy the text for application forms.</p>
            <h3>Deleted something?</h3>
            <p>Deleted versions stay in Recently deleted, at the bottom of the home screen, for 30 days.</p>
            <h3>Finding a line</h3>
            <p>Click any text on the live preview to jump to its field, or to its line if you're editing the LaTeX.</p>
            <h3>Your own sections</h3>
            <p>“Design your own” at the bottom of the forms. Choose what each entry has and where it prints.</p>
            <h3>Editing the LaTeX</h3>
            <p>“Advanced: edit LaTeX” switches a version to code. “Back to forms” switches back and keeps your edits where the forms can hold them. Type a backslash and a letter or two for suggestions; Tab or Enter takes one. Otherwise Tab indents or jumps to the next field; press Esc, then Tab, to leave the editor.</p>
            <h3>ATS scan (applicant tracking system)</h3>
            <p>Paste a job post to see which of its skills and tools your page shows and where, and which are missing. “I have this” adds one to your skills. It also reports text in your PDF that an application system couldn't read. It also ranks your versions by how many of the post's skills each shows. The post is remembered for each version, but isn't part of backups.</p>
            <h3>Using your other versions</h3>
            <p>“From another version…” next to an Add button copies in an entry or bullet you wrote elsewhere. Compare, under Check and export, shows how two versions differ.</p>
            <h3>Backing up</h3>
            <p>Your work lives only on this computer. “Back up…” at the bottom of the home screen saves every version into one file; “Restore a backup…” adds back whatever is missing.</p>
            <h3>Shortcuts</h3>
            <dl>
              {[["⌘O", "Import a PDF (home)"], ["⌘N", "New blank version (home)"], ["⌘S", "Save now"], ["⌘E", "Export PDF"], ["⌘+ ⌘− ⌘0", "Larger, smaller or normal size"],
                ["⌘⇧H", "Open or close History"], ["⌘\\", "Switch preview and original"], ["⌘Z", "Undo adding, moving or removing (outside a text field)"]].map(([key, what]) => (
                <div key={key}><dt><kbd>{showName ? key : key.replace(/⌘/g, "Ctrl+")}</kbd></dt><dd>{what}</dd></div>
              ))}
            </dl>
          </div>
          <div className="modal-actions"><button className="btn primary" autoFocus onClick={() => setHelp(false)}>Close</button></div>
        </Modal>
      )}
      <div className="theme-switch" role="group" aria-label="Color theme">
        {THEMES.map(([value, icon, label]) => (
          <button key={value} type="button" className="chrome-btn" aria-label={label} title={`Theme: ${label.toLowerCase()}`} aria-pressed={theme === value}
            onClick={() => {
              setTheme(value);
              localStorage.setItem("theme", value);
              applyTheme(value);
            }}>
            <Icon name={icon} />
          </button>
        ))}
      </div>
    </div>
  );
}
