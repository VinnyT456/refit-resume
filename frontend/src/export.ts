import { invoke, isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";

/** Where an export went. `reveal` shows the file, when the desktop shell is there to do it. */
export type Saved = { where: string; reveal?: () => Promise<void> };
export const SHOW_FILE = /Mac/.test(globalThis.navigator?.userAgent ?? "") ? "Show in Finder" : "Show file";

/** Ask where to save, then write. Returns where it went, or null if the person cancels. */
export async function saveFile(name: string, ext: "pdf" | "tex" | "zip", bytes: Uint8Array): Promise<Saved | null> {
  const fileName = `${name.replace(/[/\\:*?"<>|]+/g, "-").trim() || "resume"}.${ext}`;
  if (!isTauri()) {
    // Browser fallback, used only when developing without the desktop shell.
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes as BlobPart]));
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return { where: `${fileName} to your downloads folder` };
  }
  const path = await save({ defaultPath: fileName, filters: [{ name: { pdf: "PDF", tex: "LaTeX source", zip: "Refit backup" }[ext], extensions: [ext] }] });
  if (!path) return null;
  await writeFile(path, bytes);
  return { where: `to ${path}`, reveal: () => invoke<void>("reveal", { path }) };
}
