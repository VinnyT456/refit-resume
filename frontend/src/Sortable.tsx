import { useId, useState, type DragEvent, type ReactNode } from "react";
import { move, reorder } from "./model";
import { announce, Icon, IconButton, remember, toast } from "./ui";

type Updater<T> = (fn: (list: T[]) => T[]) => void;
export type RowParts = { handle: ReactNode; controls: ReactNode };

/** A list that can be reordered by dragging the handle or with the move up/down buttons. */
export function SortableList<T extends { id: string }>({ items, onChange, noun, name, className, children }: {
  items: T[];
  onChange: Updater<T>;
  noun: string;
  name: (item: T) => string;
  className?: string;
  children: (item: T, parts: RowParts, set: (next: T) => void) => ReactNode;
}) {
  // Each list has its own drag type, so a row can only be dropped back into the list it came from.
  const type = `application/x-row-${useId().replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);

  const position = (e: DragEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientY > box.top + box.height / 2;
  };
  const end = () => { setDrag(null); setOver(null); };

  return (
    <ul className={`sortable ${className ?? ""}`}>
      {items.map((item, i) => {
        const label = name(item).trim().slice(0, 40) || `${noun} ${i + 1}`;
        const back = (list: T[]) => move(list, list.findIndex((x) => x.id === item.id), i);
        const step = (to: number, button: HTMLButtonElement) => {
          onChange((list) => move(list, i, to));
          remember(() => onChange(back));
          announce(`${label} moved to position ${to + 1} of ${items.length}.`);
          requestAnimationFrame(() => { button.focus(); button.scrollIntoView({ block: "nearest" }); });
        };
        const handle = (
          <span className="handle" draggable title={`Drag to move this ${noun}`} aria-hidden="true"
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData(type, item.id);
              e.dataTransfer.setDragImage(e.currentTarget.closest("li")!, 12, 12);
              setDrag(item.id);
            }}
            onDragEnd={end}>
            <Icon name="grip" />
          </span>
        );
        const only = items.length === 1;
        const controls = (
          // One tab stop per row, on a button that works; arrow keys reach the other two.
          <span className="row-controls" role="toolbar" aria-label={`Move or remove ${label}. Use the arrow keys.`}
            onKeyDown={(e) => {
              const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!by) return;
              e.preventDefault();
              const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled, [aria-disabled])")];
              buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + by + buttons.length) % buttons.length].focus();
            }}>
            <IconButton tabIndex={i === 0 ? -1 : 0} icon="up" label={`Move ${label} up`} disabled={i === 0} onClick={(b) => step(i - 1, b)} />
            <IconButton tabIndex={i === 0 && !only ? 0 : -1} icon="down" label={`Move ${label} down`} disabled={i === items.length - 1} onClick={(b) => step(i + 1, b)} />
            <IconButton tabIndex={only ? 0 : -1} icon="trash" label={`Remove ${label}`} onClick={(button) => {
              // Keep keyboard focus in the list: the row that takes this one's place, or what follows the list.
              const list = button.closest("ul")!;
              const after = list.parentElement!;
              requestAnimationFrame(() => {
                const rows = [...list.children];
                const next = rows[Math.min(i, rows.length - 1)]?.querySelector<HTMLElement>('[aria-label^="Remove "]');
                (next ?? after.querySelector<HTMLElement>("button"))?.focus();
              });
              announce(`Removed ${label}.`);
              onChange((list) => list.filter((x) => x.id !== item.id));
              toast(`Removed ${label}.`, {
                undo: () => onChange((list) => (list.some((x) => x.id === item.id) ? list : [...list.slice(0, i), item, ...list.slice(i)])),
              });
            }} />
          </span>
        );
        const mark = over?.id === item.id && drag !== item.id ? (over.after ? "drop-after" : "drop-before") : "";
        return (
          <li key={item.id} className={`${mark} ${drag === item.id ? "dragging" : ""}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(type)) return;
              e.preventDefault();
              e.stopPropagation();
              const after = position(e);
              if (over?.id !== item.id || over.after !== after) setOver({ id: item.id, after });
            }}
            onDragLeave={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
            onDrop={(e) => {
              if (!e.dataTransfer.types.includes(type)) return;
              e.preventDefault();
              e.stopPropagation();
              const id = e.dataTransfer.getData(type);
              const after = position(e);
              const from = items.findIndex((x) => x.id === id);
              onChange((list) => reorder(list, id, item.id, after));
              remember(() => onChange((list) => move(list, list.findIndex((x) => x.id === id), from)));
              end();
            }}>
            {children(item, { handle, controls }, (next) => onChange((list) => list.map((x) => (x.id === next.id ? next : x))))}
          </li>
        );
      })}
    </ul>
  );
}
