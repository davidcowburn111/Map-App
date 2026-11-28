import { useState } from 'preact/hooks';
import type { Expense, ExpenseCategory, Trip } from '../../db/types';
import { deleteExpense, saveExpense } from '../../db/repo';
import { expenses, settings, stays } from '../../state/store';
import { diffDays, formatDate, todayISO } from '../../domain/dates';
import { nightCount } from '../../domain/stayRules';
import { Progress } from '../components/common';
import { Icon } from '../components/Icon';

export const CATEGORY: Record<ExpenseCategory, { label: string; emoji: string; color: string }> = {
  gas: { label: 'Gas', emoji: '⛽', color: '#c4512b' },
  food: { label: 'Food', emoji: '🍳', color: '#e7962a' },
  fees: { label: 'Fees & permits', emoji: '🎟️', color: '#3a6ea5' },
  lodging: { label: 'Lodging', emoji: '🛏️', color: '#7a3e8f' },
  gear: { label: 'Gear', emoji: '🎒', color: '#2f6f5e' },
  repairs: { label: 'Repairs', emoji: '🔧', color: '#6b6354' },
  other: { label: 'Other', emoji: '🧾', color: '#9a917f' },
};

export const money = (n: number, currency: string) => {
  try {
    return n.toLocaleString(undefined, { style: 'currency', currency, maximumFractionDigits: n % 1 ? 2 : 0 });
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
};

export function TripExpenses({ trip }: { trip: Trip }) {
  const currency = settings.value.currency;
  const list = expenses.value.filter((e) => e.tripId === trip.id).sort((a, b) => b.date.localeCompare(a.date));
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('gas');
  const [date, setDate] = useState(todayISO() < trip.start ? trip.start : trip.end && todayISO() > trip.end ? trip.end : todayISO());
  const [note, setNote] = useState('');

  const total = list.reduce((a, e) => a + e.amount, 0);
  const byCat = new Map<ExpenseCategory, number>();
  for (const e of list) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
  const nights = stays.value.filter((s) => s.tripId === trip.id).reduce((a, s) => a + nightCount(s, todayISO()), 0);
  const days = Math.max(1, diffDays(trip.start, trip.end ?? todayISO()) + 1);

  const add = async (e: Event) => {
    e.preventDefault();
    const n = Number(amount.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) return;
    await saveExpense({ tripId: trip.id, amount: Math.round(n * 100) / 100, category, date, note: note.trim(), currency });
    setAmount('');
    setNote('');
  };

  return (
    <div data-testid="trip-expenses">
      <form class="card expense-form" onSubmit={add}>
        <div class="grid2">
          <label class="field">
            <span class="field-label">Amount ({currency})</span>
            <input inputMode="decimal" placeholder="0.00" value={amount} onInput={(e) => setAmount((e.currentTarget as HTMLInputElement).value)} data-testid="expense-amount" />
          </label>
          <label class="field">
            <span class="field-label">Date</span>
            <input type="date" value={date} onInput={(e) => setDate((e.currentTarget as HTMLInputElement).value)} />
          </label>
        </div>
        <div class="chips">
          {(Object.keys(CATEGORY) as ExpenseCategory[]).map((c) => (
            <button type="button" class={`chip ${category === c ? 'on' : ''}`} onClick={() => setCategory(c)}>
              {CATEGORY[c].emoji} {CATEGORY[c].label}
            </button>
          ))}
        </div>
        <div class="row gap" style={{ marginTop: '8px' }}>
          <input placeholder="Note (optional)" value={note} onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)} />
          <button class="btn primary" type="submit" data-testid="add-expense">
            Add
          </button>
        </div>
      </form>

      {list.length > 0 && (
        <section class="card">
          <div class="row-between">
            <h3>Total</h3>
            <strong class="big-number">{money(total, currency)}</strong>
          </div>
          <p class="muted small">
            {money(total / days, currency)} per day{nights > 0 && ` · ${money(total / nights, currency)} per night camped`}
          </p>
          {[...byCat.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([c, v]) => (
              <div class="stat-row">
                <div class="row-between">
                  <span>
                    {CATEGORY[c].emoji} {CATEGORY[c].label}
                  </span>
                  <span>{money(v, currency)}</span>
                </div>
                <Progress value={v} total={total} color={CATEGORY[c].color} />
              </div>
            ))}
        </section>
      )}

      <ul class="list">
        {list.map((e: Expense) => (
          <li class="row-between">
            <span>
              {CATEGORY[e.category].emoji} <strong>{money(e.amount, e.currency)}</strong> <span class="muted small">· {formatDate(e.date, 'weekday')}</span>
              {e.note && <small class="block muted">{e.note}</small>}
            </span>
            <button class="icon-btn small" aria-label="Delete expense" onClick={() => deleteExpense(e.id)}>
              <Icon name="trash" size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
