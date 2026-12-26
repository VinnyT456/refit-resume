// A section the user lays out: which fields an entry has, and where on its heading each one prints.
import { layoutFields, LAYOUT_NAMES, SLOTS, uid, type CustomField, type CustomSection, type Slot } from "./model";
import { Icon, IconButton, toast } from "./ui";

export function Design({ section, update }: { section: CustomSection; update: (fn: (s: CustomSection) => CustomSection) => void }) {
  // Always applied to the section as it is now, so an undo can't bring back older entries.
  const fields = (next: CustomField[]) => update((s) => ({ ...s, fields: next }));
  const change = (id: string, patch: Partial<CustomField>) => fields(section.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  return (
    <details className="design">
      <summary>Design this section</summary>
      <div className="starts" role="group" aria-label="Start from a layout">
        <span className="muted">Start from</span>
        {LAYOUT_NAMES.map((name) => (
          <button key={name} type="button" className="btn" onClick={() => {
            const before = section.fields;
            // What was typed stays with the field in the same place.
            fields(layoutFields(name).map((f) => ({ ...f, id: before.find((b) => b.slot === f.slot)?.id ?? f.id })));
            toast(`Layout changed to “${name}”.`, { undo: () => fields(before) });
          }}>{name}</button>
        ))}
      </div>
      {section.fields.map((f, i) => (
        <div className="design-row" key={f.id}>
          <input aria-label={`Name of field ${i + 1}`} value={f.label} placeholder="Field name" onChange={(e) => change(f.id, { label: e.target.value })} />
          <select aria-label={`Where ${f.label || `field ${i + 1}`} prints`} value={f.slot} onChange={(e) => change(f.id, { slot: e.target.value as Slot })}>
            {(Object.keys(SLOTS) as Slot[]).map((slot) => <option key={slot} value={slot}>{SLOTS[slot]}</option>)}
          </select>
          <IconButton icon="close" label={`Remove the ${f.label || "unnamed"} field`} onClick={() => {
            const before = section.fields;
            fields(before.filter((x) => x.id !== f.id));
            toast(`Removed “${f.label || "field"}”.`, { undo: () => fields(before) });
          }} />
        </div>
      ))}
      <button type="button" className="btn add" onClick={() => fields([...section.fields, { id: uid(), label: "New field", slot: "right" }])}>
        <Icon name="plus" /> Add field
      </button>
      <label className="hide-bullet">
        <input type="checkbox" checked={section.bullets !== false} onChange={(e) => { const bullets = e.target.checked; update((s) => ({ ...s, bullets })); }} />
        Entries have bullet points
      </label>
    </details>
  );
}
