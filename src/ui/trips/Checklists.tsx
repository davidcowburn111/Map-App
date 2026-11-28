import { useState } from 'preact/hooks';
import type { Checklist } from '../../db/types';
import { checklistFromTemplate, deleteChecklist, newItem, saveChecklist } from '../../db/repo';
import { checklists } from '../../state/store';
import { Icon } from '../components/Icon';
import { Empty } from '../components/common';

export function ChecklistView({ list, allowTemplateSave }: { list: Checklist; allowTemplateSave?: boolean }) {
  const [text, setText] = useState('');
  const done = list.items.filter((i) => i.checked).length;
  const update = (items: Checklist['items']) => saveChecklist({ ...list, items });
  return (
    <section class="card checklist" data-testid="checklist">
      <div class="row-between">
        <input class="list-name" value={list.name} onChange={(e) => saveChecklist({ ...list, name: (e.currentTarget as HTMLInputElement).value || list.name })} aria-label="List name" />
        <span class="muted small">
          {done}/{list.items.length}
        </span>
      </div>
      <ul class="check-items">
        {list.items.map((it) => (
          <li class={it.checked ? 'done' : ''}>
            <label>
              <input type="checkbox" checked={it.checked} onChange={() => update(list.items.map((x) => (x.id === it.id ? { ...x, checked: !x.checked } : x)))} />
              <span>{it.text}</span>
            </label>
            <button class="icon-btn small" aria-label="Remove item" onClick={() => update(list.items.filter((x) => x.id !== it.id))}>
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <form
        class="row gap"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          void update([...list.items, newItem(text.trim())]);
          setText('');
        }}
      >
        <input placeholder="Add item" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
        <button class="btn small" type="submit">
          Add
        </button>
      </form>
      <div class="row gap wrap">
        {list.tripId && done > 0 && (
          <button class="btn small ghost" onClick={() => update(list.items.map((x) => ({ ...x, checked: false })))}>
            Uncheck all
          </button>
        )}
        {allowTemplateSave && (
          <button class="btn small ghost" onClick={() => saveChecklist({ name: list.name, tripId: null, items: list.items.map((i) => newItem(i.text)) })}>
            Save as template
          </button>
        )}
        <button class="btn small ghost danger" onClick={() => confirm(`Delete "${list.name}"?`) && deleteChecklist(list.id)}>
          <Icon name="trash" size={14} /> Delete list
        </button>
      </div>
    </section>
  );
}

export function TripChecklists({ tripId }: { tripId: string }) {
  const lists = checklists.value.filter((c) => c.tripId === tripId);
  const templates = checklists.value.filter((c) => !c.tripId);
  const [tpl, setTpl] = useState('');
  return (
    <div data-testid="trip-checklists">
      {lists.length === 0 && <Empty>Packing lists for this trip. Start from a template or make a new list.</Empty>}
      {lists.map((l) => (
        <ChecklistView list={l} allowTemplateSave />
      ))}
      <div class="row gap wrap">
        <select value={tpl} onChange={(e) => setTpl((e.currentTarget as HTMLSelectElement).value)} aria-label="Template">
          <option value="">Choose a template…</option>
          {templates.map((t) => (
            <option value={t.id}>{t.name}</option>
          ))}
        </select>
        <button class="btn small" disabled={!tpl} onClick={() => tpl && checklistFromTemplate(tpl, tripId)} data-testid="use-template">
          Use template
        </button>
        <button class="btn small ghost" onClick={() => saveChecklist({ name: 'New list', tripId, items: [] })}>
          <Icon name="plus" size={14} /> Empty list
        </button>
      </div>
    </div>
  );
}

export function TemplatesCard() {
  const templates = checklists.value.filter((c) => !c.tripId);
  const [open, setOpen] = useState(false);
  return (
    <section class="card">
      <div class="row-between">
        <h3>Checklist templates</h3>
        <button class="btn small" onClick={() => setOpen(!open)}>
          {open ? 'Done' : 'Edit'}
        </button>
      </div>
      <p class="small muted">
        {templates.length} template{templates.length === 1 ? '' : 's'} · reuse them for each trip's packing list.
      </p>
      {open && (
        <>
          {templates.map((t) => (
            <ChecklistView list={t} />
          ))}
          <button class="btn small" onClick={() => saveChecklist({ name: 'New template', tripId: null, items: [] })}>
            <Icon name="plus" size={14} /> New template
          </button>
        </>
      )}
    </section>
  );
}
