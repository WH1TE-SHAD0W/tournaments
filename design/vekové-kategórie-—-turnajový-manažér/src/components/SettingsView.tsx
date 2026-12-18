/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Calendar, Check, HelpCircle, Play, Plus, Trash2 } from 'lucide-react';
import { Lang } from '../types/tournament';

export interface TournamentMeta {
  name: string;
  location: string;
  date: string; // YYYY-MM-DD
  status: 'draft' | 'live' | 'done';
  tables: Array<{ id: string; name: string }>;
}

interface SettingsViewProps {
  meta: TournamentMeta;
  lang: Lang;
  onSaveMeta: (next: Pick<TournamentMeta, 'name' | 'location' | 'date'>) => void;
  onToggleTournamentStatus: () => void;
  onRenameTable: (id: string, name: string) => void;
  onAddTable: () => void;
  onDeleteTable: (id: string) => void;
}

function formatReadableDate(iso: string, lang: Lang): string {
  if (!iso) return '—';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const dateObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(dateObj.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(lang === 'sk' ? 'sk-SK' : 'en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dateObj);
  } catch {
    return iso;
  }
}

export function SettingsView({
  meta,
  lang,
  onSaveMeta,
  onToggleTournamentStatus,
  onRenameTable,
  onAddTable,
  onDeleteTable,
}: SettingsViewProps) {
  const isSk = lang === 'sk';
  const [name, setName] = useState(meta.name);
  const [location, setLocation] = useState(meta.location);
  const [date, setDate] = useState(meta.date);
  const [tableDrafts, setTableDrafts] = useState<Record<string, string>>({});

  const statusLabel =
    meta.status === 'live'
      ? isSk
        ? 'Prebieha'
        : 'Live'
      : meta.status === 'done'
        ? isSk
          ? 'Dokončený'
          : 'Completed'
        : isSk
          ? 'Koncept'
          : 'Draft';

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveMeta({
      name: name.trim() || meta.name,
      location: location.trim() || meta.location,
      date: date || meta.date,
    });
  };

  return (
    <div className="mx-auto max-w-[960px] space-y-6">
      {/* Page Title Band */}
      <div className="space-y-1">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c8194]">
          {isSk ? 'OVLÁDANIE PODUJATIA' : 'EVENT CONTROL'}
        </div>
        <div className="flex items-center gap-2.5">
          <h1 className="font-['Archivo'] text-2xl font-extrabold tracking-[-0.02em] text-white sm:text-[32px]">
            {isSk ? 'Nastavenie turnaja' : 'Tournament Settings'}
          </h1>
          <span
            title={
              isSk
                ? 'Údaje sa ukladajú lokálne a okamžite aktualizujú ľavý panel.'
                : 'Changes are saved locally and update the left panel immediately.'
            }
            className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#2a2e3e] text-[#7c8194]"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </span>
        </div>
        <p className="text-sm text-[#8b90a3]">
          {isSk
            ? 'Uprav údaje turnaja a priprav podujatie pred prvým zápasom.'
            : 'Update event details and prepare the tournament before the first match.'}
        </p>
      </div>

      {/* Hero Status Banner (matching warm diagonal glow screenshot) */}
      <section className="rounded-xl border border-[#232634] bg-[#0f1117] p-5 sm:p-6">
        <div className="rally-hero-card rounded-lg border px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9a9fb2]">
                {isSk ? 'TURNAJ' : 'TOURNAMENT'}
              </div>
              <h2 className="mt-1 font-['Archivo'] text-xl font-bold tracking-[-0.01em] text-white sm:text-[22px]">
                {isSk ? 'Stav turnaja' : 'Tournament Status'}
              </h2>
              <p className="mt-1 text-xs text-[#a3a7b8]">
                {formatReadableDate(meta.date, lang)} · {meta.location}
              </p>
            </div>
            <div className="inline-flex items-center gap-2 self-start font-mono text-xs font-medium text-[#b8bccb] sm:self-center">
              <span
                className={`h-2 w-2 rounded-full ${
                  meta.status === 'live'
                    ? 'bg-emerald-400'
                    : meta.status === 'done'
                      ? 'bg-[#ff6b1a]'
                      : 'bg-[#7c8194]'
                }`}
              />
              <span>
                {isSk ? 'Stav' : 'Status'}: {statusLabel}
              </span>
            </div>
          </div>
        </div>

        <p className="mt-4 text-xs text-[#8b90a3]">
          {meta.status === 'live'
            ? isSk
              ? 'Turnaj aktuálne prebieha. Môžete ho kedykoľvek prepnúť späť do konceptu.'
              : 'The tournament is currently live. You can revert it to draft mode at any time.'
            : isSk
              ? 'Turnaj je v koncepte. Spustenie zapíše stav „Prebieha“; nič iné sa tým nemení.'
              : 'Tournament is in draft mode. Starting sets status to "Live" without modifying categories or groups.'}
        </p>

        <button
          type="button"
          onClick={onToggleTournamentStatus}
          className={`mt-4 inline-flex h-10 items-center gap-2 rounded-md px-4 text-sm font-semibold transition-colors ${
            meta.status === 'live'
              ? 'border border-[#2d3244] bg-[#151822] text-white hover:border-[#ff6b1a]/60'
              : 'bg-[#ff6b1a] text-[#09090b] hover:bg-[#ea580c]'
          }`}
        >
          <Play className="h-3.5 w-3.5" />
          <span>
            {meta.status === 'live'
              ? isSk
                ? 'Vrátiť do konceptu'
                : 'Return to draft'
              : isSk
                ? 'Spustiť turnaj'
                : 'Start tournament'}
          </span>
        </button>
      </section>

      {/* Event Details Form */}
      <section className="rounded-xl border border-[#232634] bg-[#0f1117] p-5 sm:p-6">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#ff6b1a]">
          {isSk ? 'ÚDAJE O PODUJATÍ' : 'EVENT DETAILS'}
        </div>
        <h2 className="mt-1 font-['Archivo'] text-lg font-bold text-white">
          {isSk ? 'Nastavenie turnaja' : 'Tournament Info'}
        </h2>

        <form onSubmit={handleSave} className="mt-4 space-y-4">
          <label className="block">
            <span className="mb-1.5 block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#8b90a3]">
              {isSk ? 'NÁZOV TURNAJA' : 'TOURNAMENT NAME'}
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-11 w-full rounded-md border border-[#262936] bg-[#090a0f] px-3.5 text-sm text-white outline-none transition-colors focus:border-[#ff6b1a]"
            />
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#8b90a3]">
                {isSk ? 'MIESTO KONANIA' : 'VENUE'}
              </span>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="h-11 w-full rounded-md border border-[#262936] bg-[#090a0f] px-3.5 text-sm text-white outline-none transition-colors focus:border-[#ff6b1a]"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#8b90a3]">
                {isSk ? 'DÁTUM ZAČIATKU' : 'START DATE'}
              </span>
              <div className="relative">
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="h-11 w-full rounded-md border border-[#262936] bg-[#090a0f] px-3.5 pr-10 text-sm text-white outline-none transition-colors focus:border-[#ff6b1a]"
                />
                <Calendar className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8194]" />
              </div>
              <span className="mt-1.5 block text-[11px] text-[#7c8194]">
                {isSk ? 'Zobrazí sa ako' : 'Displayed as'} {formatReadableDate(date, lang)}
              </span>
            </label>
          </div>

          <button
            type="submit"
            className="inline-flex h-10 items-center gap-2 rounded-md bg-[#ff6b1a] px-4 text-sm font-semibold text-[#09090b] transition-colors hover:bg-[#ea580c]"
          >
            <span>{isSk ? 'Uložiť nastavenie' : 'Save settings'}</span>
            <Check className="h-4 w-4 stroke-[2.5]" />
          </button>
        </form>
      </section>

      {/* Tables Card */}
      <section className="rounded-xl border border-[#232634] bg-[#0f1117] p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#ff6b1a]">
              {isSk ? 'POČET STOLOV' : 'TABLES'}
            </div>
            <h2 className="mt-1 font-['Archivo'] text-lg font-bold text-white">
              {isSk ? 'Stoly podujatia' : 'Event Tables'}
            </h2>
            <p className="mt-0.5 font-mono text-xs tabular-nums text-[#8b90a3]">
              {meta.tables.length} {isSk ? 'stoly' : 'tables'}
            </p>
          </div>

          <button
            type="button"
            onClick={onAddTable}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#262936] bg-[#141720] px-3 text-xs font-semibold text-white transition-colors hover:border-[#ff6b1a]/60"
          >
            <Plus className="h-3.5 w-3.5 text-[#ff6b1a]" />
            <span>{isSk ? 'Pridať stôl' : 'Add table'}</span>
          </button>
        </div>

        <div className="mt-4 space-y-2.5">
          {meta.tables.map((table) => {
            const draft = tableDrafts[table.id] ?? table.name;
            return (
              <div
                key={table.id}
                className="flex flex-wrap items-end gap-2.5 rounded-lg border border-[#1f222d] bg-[#0b0d13] p-3 sm:flex-nowrap"
              >
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7c8194]">
                    {isSk ? 'NÁZOV STOLA' : 'TABLE NAME'}
                  </span>
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) =>
                      setTableDrafts((prev) => ({ ...prev, [table.id]: e.target.value }))
                    }
                    className="h-9 w-full rounded-md border border-[#262936] bg-[#090a0f] px-3 text-sm text-white outline-none focus:border-[#ff6b1a]"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => onRenameTable(table.id, draft.trim() || table.name)}
                  className="h-9 shrink-0 rounded-md border border-[#262936] bg-[#141720] px-3.5 text-xs font-semibold text-white transition-colors hover:border-[#3c4257] hover:bg-[#1a1e2a]"
                >
                  {isSk ? 'Premenovať' : 'Rename'}
                </button>

                <button
                  type="button"
                  disabled={meta.tables.length <= 1}
                  onClick={() => onDeleteTable(table.id)}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-[#262936] bg-[#141720] px-3 text-xs font-semibold text-[#a3a7b8] transition-colors hover:border-rose-500/45 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-35"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{isSk ? 'Odstrániť' : 'Remove'}</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
