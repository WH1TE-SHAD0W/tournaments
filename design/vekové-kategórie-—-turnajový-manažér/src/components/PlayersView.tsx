/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  HelpCircle,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import {
  Category,
  Gender,
  Lang,
  Player,
  PlayerSource,
  PlayerStatus,
  clamp,
} from '../types/tournament';

interface PlayersViewProps {
  players: Player[];
  categories: Category[];
  assignmentsMap: Map<number, Category[]>;
  lang: Lang;
  onAddPlayer: (player: Omit<Player, 'id'>) => void;
  onImportPlayers: (players: Array<Omit<Player, 'id'>>) => void;
  onUpdatePlayer: (player: Player) => void;
  onDeletePlayer: (playerId: number) => void;
  onBulkUpdateStatus: (playerIds: number[], status: PlayerStatus) => void;
  onBulkDelete: (playerIds: number[]) => void;
  onJumpToCategory: (categoryId: string) => void;
  onNotify: (title: string, tone?: 'orange' | 'emerald' | 'amber' | 'rose') => void;
}

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 255;
  const g = parseInt(clean.slice(2, 4), 16) || 107;
  const b = parseInt(clean.slice(4, 6), 16) || 26;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function parseImportText(raw: string): Array<Omit<Player, 'id'>> {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed: Array<Omit<Player, 'id'>> = [];
  for (const line of lines) {
    // Skip obvious CSV headers
    if (/^(meno|name)\b/i.test(line) && /(vek|age|pohlavie|gender)/i.test(line)) {
      continue;
    }
    const parts = line
      .split(/[,;|\t]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) continue;
    const name = parts[0];
    if (!name || name.length < 2) continue;

    let age = 30;
    let gender: Gender = 'M';

    for (let i = 1; i < parts.length; i++) {
      const token = parts[i];
      if (/^\d{1,3}$/.test(token)) {
        age = clamp(parseInt(token, 10), 0, 120);
      } else if (/^(f|w|z|ž|zena|žena|female|ženy|zeny)$/i.test(token)) {
        gender = 'F';
      } else if (/^(m|muz|muž|male|muzi|muži)$/i.test(token)) {
        gender = 'M';
      }
    }

    parsed.push({
      name,
      age,
      gender,
      status: 'active',
      source: 'import',
      manualCategoryId: null,
    });
  }
  return parsed;
}

export function PlayersView({
  players,
  categories,
  assignmentsMap,
  lang,
  onAddPlayer,
  onImportPlayers,
  onUpdatePlayer,
  onDeletePlayer,
  onBulkUpdateStatus,
  onBulkDelete,
  onJumpToCategory,
  onNotify,
}: PlayersViewProps) {
  const isSk = lang === 'sk';

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [genderFilter, setGenderFilter] = useState<'all' | Gender>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PlayerStatus | 'duplicates'>('all');
  const [sortBy, setSortBy] = useState<'nameAsc' | 'nameDesc' | 'ageAsc' | 'ageDesc'>('nameAsc');

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  // Add / Edit modal
  const [modalMode, setModalMode] = useState<'add' | 'edit' | null>(null);
  const [editingPlayerId, setEditingPlayerId] = useState<number | null>(null);
  const [formName, setFormName] = useState('');
  const [formAge, setFormAge] = useState(28);
  const [formGender, setFormGender] = useState<Gender>('M');
  const [formStatus, setFormStatus] = useState<PlayerStatus>('active');
  const [formSource, setFormSource] = useState<PlayerSource>('admin');
  const [formManualCatId, setFormManualCatId] = useState<string>('');

  // Import modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [importText, setImportText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const importPreview = useMemo(() => parseImportText(importText), [importText]);

  // Diagnostics: pending approvals + duplicate names
  const pendingPlayers = useMemo(
    () => players.filter((p) => (p.status ?? 'active') === 'pending'),
    [players]
  );

  const duplicateNameSet = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of players) {
      const key = normalizeName(p.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [k, c] of counts.entries()) {
      if (c > 1) dups.add(k);
    }
    return dups;
  }, [players]);

  const duplicateCount = useMemo(
    () => players.filter((p) => duplicateNameSet.has(normalizeName(p.name))).length,
    [players, duplicateNameSet]
  );

  const filteredPlayers = useMemo(() => {
    const q = normalizeName(search);
    const list = players.filter((p) => {
      const status = p.status ?? 'active';
      if (q && !normalizeName(p.name).includes(q)) return false;
      if (genderFilter !== 'all' && p.gender !== genderFilter) return false;

      if (statusFilter === 'duplicates') {
        if (!duplicateNameSet.has(normalizeName(p.name))) return false;
      } else if (statusFilter !== 'all' && status !== statusFilter) {
        return false;
      }

      const matched = assignmentsMap.get(p.id) ?? [];
      if (categoryFilter === 'unassigned') {
        if (status === 'withdrawn' || matched.length !== 0) return false;
      } else if (categoryFilter === 'overlap') {
        if (matched.length < 2) return false;
      } else if (categoryFilter !== 'all') {
        if (!matched.some((c) => c.id === categoryFilter)) return false;
      }

      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'nameAsc') return a.name.localeCompare(b.name, isSk ? 'sk' : 'en');
      if (sortBy === 'nameDesc') return b.name.localeCompare(a.name, isSk ? 'sk' : 'en');
      if (sortBy === 'ageAsc') return a.age - b.age || a.name.localeCompare(b.name, isSk ? 'sk' : 'en');
      return b.age - a.age || a.name.localeCompare(b.name, isSk ? 'sk' : 'en');
    });

    return list;
  }, [players, search, genderFilter, statusFilter, categoryFilter, sortBy, assignmentsMap, duplicateNameSet, isSk]);

  const allVisibleSelected =
    filteredPlayers.length > 0 && filteredPlayers.every((p) => selectedIds.has(p.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredPlayers.map((p) => p.id)));
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openAddModal = () => {
    setModalMode('add');
    setEditingPlayerId(null);
    setFormName('');
    setFormAge(28);
    setFormGender('M');
    setFormStatus('active');
    setFormSource('admin');
    setFormManualCatId('');
  };

  const openEditModal = (p: Player) => {
    setModalMode('edit');
    setEditingPlayerId(p.id);
    setFormName(p.name);
    setFormAge(p.age);
    setFormGender(p.gender);
    setFormStatus(p.status ?? 'active');
    setFormSource(p.source ?? 'admin');
    setFormManualCatId(p.manualCategoryId ?? '');
  };

  const handleSubmitModal = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = formName.trim();
    if (!trimmed) {
      onNotify(isSk ? 'Zadajte meno hráča.' : 'Enter a player name.', 'amber');
      return;
    }
    const cleanAge = clamp(Math.round(formAge), 0, 120);
    const manualCategoryId = formManualCatId || null;

    if (modalMode === 'add') {
      onAddPlayer({
        name: trimmed,
        age: cleanAge,
        gender: formGender,
        status: formStatus,
        source: formSource,
        manualCategoryId,
      });
    } else if (modalMode === 'edit' && editingPlayerId !== null) {
      onUpdatePlayer({
        id: editingPlayerId,
        name: trimmed,
        age: cleanAge,
        gender: formGender,
        status: formStatus,
        source: formSource,
        manualCategoryId,
      });
    }
    setModalMode(null);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportText(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmImport = () => {
    if (importPreview.length === 0) return;
    onImportPlayers(importPreview);
    setImportText('');
    setShowImportModal(false);
  };

  const sourceLabel = (src?: PlayerSource) => {
    if (src === 'online') return isSk ? 'Online prihláška' : 'Online signup';
    if (src === 'import') return isSk ? 'Import' : 'Import';
    return isSk ? 'Pridal admin' : 'Added by admin';
  };

  const statusBadge = (status: PlayerStatus) => {
    if (status === 'pending') {
      return (
        <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
          {isSk ? 'Čaká' : 'Pending'}
        </span>
      );
    }
    if (status === 'withdrawn') {
      return (
        <span className="inline-flex items-center rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300">
          {isSk ? 'Odhlásený' : 'Withdrawn'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded-md border border-[#2c3142] bg-[#161923] px-2.5 py-0.5 text-[11px] font-semibold text-[#d4d7e3]">
        {isSk ? 'Aktívny' : 'Active'}
      </span>
    );
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    categoryFilter !== 'all' ||
    genderFilter !== 'all' ||
    statusFilter !== 'all';

  return (
    <div className="mx-auto max-w-[1180px] space-y-5">
      {/* Rally Heading Band */}
      <section className="space-y-1">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c8194]">
          {isSk ? 'ZOZNAM HRÁČOV' : 'PLAYER ROSTER'}
        </div>
        <div className="flex items-center gap-2.5">
          <h1 className="font-['Archivo'] text-2xl font-extrabold tracking-[-0.02em] text-white sm:text-[30px]">
            {isSk ? 'Hráči' : 'Players'}
          </h1>
          <button
            type="button"
            onClick={() =>
              onNotify(
                isSk
                  ? 'Pridávajte, importujte alebo upravujte hráčov a priraďujte ich do kategórií.'
                  : 'Add, import, or edit players and adjust their categories.',
                'orange'
              )
            }
            aria-label="Help"
            className="text-[#7c8194] transition-colors hover:text-white"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
        <p className="text-[13px] text-[#8b90a3]">
          {isSk
            ? 'Vyhľadaj prihlášky a uprav kategóriu hráča.'
            : 'Search registrations and adjust a player’s category.'}
        </p>
      </section>

      {/* Main Rally Table Card */}
      <section className="overflow-hidden rounded-xl border border-[#232634] bg-[#0f1117]">
        {/* Toolbar */}
        <div className="space-y-3 border-b border-[#1c202c] px-4 pb-4 pt-5 sm:px-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              <div className="relative min-w-[210px] flex-1 lg:max-w-[280px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6c7286]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isSk ? 'Hľadať meno hráča...' : 'Search player name...'}
                  className="h-[40px] w-full rounded-lg border border-[#232634] bg-[#090a0f] pl-9 pr-3 text-sm text-white placeholder-[#6c7286] outline-none transition-colors focus:border-[#ff6b1a]"
                />
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-[40px] min-w-[180px] rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-sm text-white outline-none transition-colors focus:border-[#ff6b1a]"
              >
                <option value="all">
                  {isSk ? 'Všetky kategórie' : 'All categories'}
                </option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
                <option value="unassigned">
                  {isSk ? 'Neznáma kategória' : 'Unassigned'}
                </option>
                <option value="overlap">
                  {isSk ? 'V prekrytí' : 'Overlapping'}
                </option>
              </select>

              <select
                value={genderFilter}
                onChange={(e) => setGenderFilter(e.target.value as 'all' | Gender)}
                className="h-[40px] rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-xs font-medium text-[#d4d7e3] outline-none transition-colors focus:border-[#ff6b1a]"
              >
                <option value="all">{isSk ? 'Všetci' : 'All'}</option>
                <option value="M">{isSk ? 'Muži' : 'Men'}</option>
                <option value="F">{isSk ? 'Ženy' : 'Women'}</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setCategoryFilter('all');
                    setGenderFilter('all');
                    setStatusFilter('all');
                  }}
                  className="h-[40px] rounded-lg border border-[#232634] bg-[#0c0e14] px-3 text-xs font-medium text-[#8b90a3] transition-colors hover:border-[#353a4f] hover:text-white"
                >
                  {isSk ? 'Zrušiť filtre' : 'Clear filters'}
                </button>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#232634] bg-[#090a0f] px-4 text-[13px] font-semibold text-white transition-colors hover:border-[#353a4f] hover:bg-[#141720]"
              >
                <Upload className="h-3.5 w-3.5 text-[#8b90a3]" />
                <span>{isSk ? 'Importovať hráčov' : 'Import players'}</span>
              </button>

              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#ff6b1a] px-4 text-[13px] font-bold text-[#08090d] transition-colors hover:bg-[#ff7f38]"
              >
                <Plus className="h-4 w-4 stroke-[2.5]" />
                <span>{isSk ? 'Pridať hráča' : 'Add player'}</span>
              </button>
            </div>
          </div>

          {/* Live Diagnostics Lines (matching screenshot) */}
          <div className="space-y-1.5 pt-1 text-[12px]">
            {pendingPlayers.length === 0 ? (
              <p className="text-[#8b90a3]">
                {isSk ? 'Nikto nečaká na prijatie.' : 'Nobody is waiting for approval.'}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5 text-amber-300">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {isSk
                    ? `${pendingPlayers.length} ${pendingPlayers.length === 1 ? 'hráč čaká' : 'hráčov čaká'} na prijatie.`
                    : `${pendingPlayers.length} pending approval.`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))
                  }
                  className="underline decoration-amber-400/50 underline-offset-2 hover:text-amber-200"
                >
                  {statusFilter === 'pending'
                    ? isSk ? 'Zobraziť všetkých' : 'Show all'
                    : isSk ? 'Zobraziť čakajúcich' : 'Filter pending'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onBulkUpdateStatus(
                      pendingPlayers.map((p) => p.id),
                      'active'
                    )
                  }
                  className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/20"
                >
                  {isSk ? 'Prijať všetkých' : 'Approve all'}
                </button>
              </div>
            )}

            {duplicateCount === 0 ? (
              <p className="text-[#7c8194]">
                {isSk ? 'Žiadne možné duplicity.' : 'No possible duplicates.'}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5 text-amber-300">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {isSk
                    ? `${duplicateCount} záznamov s možnou duplicitou mena.`
                    : `${duplicateCount} entries with duplicate names.`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setStatusFilter((prev) => (prev === 'duplicates' ? 'all' : 'duplicates'))
                  }
                  className="underline decoration-amber-400/50 underline-offset-2 hover:text-amber-200"
                >
                  {statusFilter === 'duplicates'
                    ? isSk ? 'Zobraziť všetkých' : 'Show all'
                    : isSk ? 'Zobraziť duplicity' : 'Filter duplicates'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bulk Actions Bar */}
        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ff6b1a]/35 bg-[#ff6b1a]/10 px-4 py-2.5 sm:px-6">
            <div className="text-xs font-semibold text-[#ffb085]">
              {isSk ? `${selectedIds.size} vybraných` : `${selectedIds.size} selected`}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onBulkUpdateStatus(Array.from(selectedIds), 'active');
                  setSelectedIds(new Set());
                }}
                className="rounded-md border border-[#2c3142] bg-[#0f1117] px-2.5 py-1 text-xs font-medium text-emerald-300 transition-colors hover:border-emerald-500/45"
              >
                {isSk ? 'Aktivovať' : 'Activate'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onBulkUpdateStatus(Array.from(selectedIds), 'withdrawn');
                  setSelectedIds(new Set());
                }}
                className="rounded-md border border-[#2c3142] bg-[#0f1117] px-2.5 py-1 text-xs font-medium text-amber-300 transition-colors hover:border-amber-500/45"
              >
                {isSk ? 'Odhlásiť' : 'Withdraw'}
              </button>
              {confirmBulkDelete ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onBulkDelete(Array.from(selectedIds));
                      setSelectedIds(new Set());
                      setConfirmBulkDelete(false);
                    }}
                    className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    {isSk ? 'Potvrdiť vymazanie' : 'Confirm delete'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDelete(false)}
                    className="px-2 py-1 text-xs text-[#8b90a3] hover:text-white"
                  >
                    {isSk ? 'Zrušiť' : 'Cancel'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(true)}
                  className="rounded-md border border-rose-500/35 bg-[#0f1117] px-2.5 py-1 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/15"
                >
                  {isSk ? 'Vymazať' : 'Delete'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedIds(new Set());
                  setConfirmBulkDelete(false);
                }}
                className="px-2 py-1 text-xs text-[#8b90a3] hover:text-white"
              >
                {isSk ? 'Zrušiť výber' : 'Clear'}
              </button>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="overflow-x-auto">
          {filteredPlayers.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="text-sm text-[#8b90a3]">
                {isSk ? 'Žiadni hráči nezodpovedajú filtrom.' : 'No players match the current filters.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setCategoryFilter('all');
                    setGenderFilter('all');
                    setStatusFilter('all');
                  }}
                  className="mt-3 rounded-lg border border-[#232634] bg-[#141720] px-3.5 py-2 text-xs font-semibold text-white hover:border-[#353a4f]"
                >
                  {isSk ? 'Zrušiť filtre' : 'Clear filters'}
                </button>
              )}
            </div>
          ) : (
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead className="border-b border-[#1c202c] font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#7c8194]">
                <tr>
                  <th className="w-12 py-3 pl-5 pr-2">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAll}
                      aria-label="Select all"
                      className="h-4 w-4 cursor-pointer rounded border-[#353a4f] bg-[#090a0f] accent-[#ff6b1a]"
                    />
                  </th>
                  <th className="px-2 py-3">
                    <button
                      type="button"
                      onClick={() =>
                        setSortBy((s) => (s === 'nameAsc' ? 'nameDesc' : 'nameAsc'))
                      }
                      className="inline-flex items-center gap-1 uppercase hover:text-white"
                    >
                      <span>{isSk ? 'HRÁČ' : 'PLAYER'}</span>
                      {(sortBy === 'nameAsc' || sortBy === 'nameDesc') && (
                        <ArrowUpDown className="h-3 w-3 text-[#ff6b1a]" />
                      )}
                    </button>
                  </th>
                  <th className="w-20 px-2 py-3">
                    <button
                      type="button"
                      onClick={() =>
                        setSortBy((s) => (s === 'ageAsc' ? 'ageDesc' : 'ageAsc'))
                      }
                      className="inline-flex items-center gap-1 uppercase hover:text-white"
                    >
                      <span>{isSk ? 'VEK' : 'AGE'}</span>
                      {(sortBy === 'ageAsc' || sortBy === 'ageDesc') && (
                        <ArrowUpDown className="h-3 w-3 text-[#ff6b1a]" />
                      )}
                    </button>
                  </th>
                  <th className="w-24 px-2 py-3">{isSk ? 'POHLAVIE' : 'GENDER'}</th>
                  <th className="w-28 px-2 py-3">{isSk ? 'STAV' : 'STATUS'}</th>
                  <th className="w-36 px-2 py-3">{isSk ? 'ZDROJ' : 'SOURCE'}</th>
                  <th className="px-2 py-3">{isSk ? 'KATEGÓRIA' : 'CATEGORY'}</th>
                  <th className="w-[290px] py-3 pl-2 pr-5 text-right" />
                </tr>
              </thead>

              <tbody className="divide-y divide-[#1a1d28] text-[13px]">
                {filteredPlayers.map((p) => {
                  const status: PlayerStatus = p.status ?? 'active';
                  const matched = assignmentsMap.get(p.id) ?? [];
                  const isDup = duplicateNameSet.has(normalizeName(p.name));
                  const isSelected = selectedIds.has(p.id);
                  const isConfirmingDel = confirmDeleteId === p.id;

                  return (
                    <tr
                      key={p.id}
                      className={`h-[56px] transition-colors ${
                        isSelected ? 'bg-[#ff6b1a]/[0.05]' : 'hover:bg-[#131620]'
                      }`}
                    >
                      <td className="pl-5 pr-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectOne(p.id)}
                          aria-label={p.name}
                          className="h-4 w-4 cursor-pointer rounded border-[#353a4f] bg-[#090a0f] accent-[#ff6b1a]"
                        />
                      </td>

                      <td className="px-2">
                        <div className="flex items-center gap-3">
                          <span
                            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border font-mono text-[10.5px] font-bold ${
                              status === 'withdrawn'
                                ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                                : status === 'pending'
                                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                                  : 'border-[#262a3a] bg-[#161923] text-[#ff8a4c]'
                            }`}
                          >
                            {getInitials(p.name)}
                          </span>
                          <div className="min-w-0">
                            <span
                              className={`block truncate font-semibold ${
                                status === 'withdrawn'
                                  ? 'text-[#7c8194] line-through'
                                  : 'text-white'
                              }`}
                            >
                              {p.name}
                            </span>
                            {isDup && (
                              <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-400">
                                {isSk ? 'Možná duplicita' : 'Possible duplicate'}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-2 font-mono text-[13px] tabular-nums text-[#8b90a3]">
                        {p.age}
                      </td>

                      <td className="px-2 text-[#8b90a3]">
                        {p.gender === 'M'
                          ? isSk ? 'Muž' : 'Male'
                          : isSk ? 'Žena' : 'Female'}
                      </td>

                      <td className="px-2">{statusBadge(status)}</td>

                      <td className="px-2 text-[#8b90a3]">{sourceLabel(p.source)}</td>

                      <td className="px-2">
                        {status === 'withdrawn' ? (
                          <span className="text-[#5e6375]">—</span>
                        ) : matched.length === 0 ? (
                          <span className="text-[#7c8194]">
                            {isSk ? 'Neznáma kategória' : 'Unknown category'}
                          </span>
                        ) : matched.length === 1 ? (
                          <button
                            type="button"
                            onClick={() => onJumpToCategory(matched[0].id)}
                            className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-85"
                            style={{
                              borderColor: hexToRgba(matched[0].color, 0.35),
                              backgroundColor: hexToRgba(matched[0].color, 0.1),
                              color: matched[0].color,
                            }}
                          >
                            <span className="truncate">{matched[0].name}</span>
                            {p.manualCategoryId && (
                              <span className="font-mono text-[9px] uppercase opacity-75">
                                {isSk ? 'ručne' : 'manual'}
                              </span>
                            )}
                          </button>
                        ) : (
                          <span
                            className="inline-flex items-center rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-300"
                            title={matched.map((m) => m.name).join(', ')}
                          >
                            {matched.length}× {matched.map((m) => m.name).join(', ')}
                          </span>
                        )}
                      </td>

                      <td className="py-2 pl-2 pr-5">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#353a4f] hover:bg-[#141720]"
                          >
                            <Pencil className="h-3 w-3 text-[#8b90a3]" />
                            <span>{isSk ? 'Upraviť' : 'Edit'}</span>
                          </button>

                          {status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => onUpdatePlayer({ ...p, status: 'active' })}
                              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
                            >
                              <UserCheck className="h-3 w-3" />
                              <span>{isSk ? 'Prijať' : 'Approve'}</span>
                            </button>
                          ) : status === 'withdrawn' ? (
                            <button
                              type="button"
                              onClick={() => onUpdatePlayer({ ...p, status: 'active' })}
                              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2.5 text-xs font-semibold text-emerald-300 transition-colors hover:border-emerald-500/45 hover:bg-[#141720]"
                            >
                              <UserCheck className="h-3 w-3" />
                              <span>{isSk ? 'Obnoviť' : 'Restore'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onUpdatePlayer({ ...p, status: 'withdrawn' })}
                              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2.5 text-xs font-semibold text-white transition-colors hover:border-amber-500/45 hover:text-amber-200"
                            >
                              <UserMinus className="h-3 w-3 text-[#8b90a3]" />
                              <span>{isSk ? 'Odhlásiť' : 'Withdraw'}</span>
                            </button>
                          )}

                          {isConfirmingDel ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeletePlayer(p.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="inline-flex h-8 items-center rounded-lg bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-500"
                              >
                                {isSk ? 'Áno' : 'Yes'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="inline-flex h-8 items-center rounded-lg border border-[#232634] px-2 text-xs text-[#8b90a3] hover:text-white"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(p.id)}
                              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2.5 text-xs font-semibold text-white transition-colors hover:border-rose-500/45 hover:bg-rose-500/10 hover:text-rose-300"
                            >
                              <Trash2 className="h-3 w-3 text-[#8b90a3]" />
                              <span>{isSk ? 'Vymazať' : 'Delete'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer Count */}
        <div className="flex items-center justify-between border-t border-[#1c202c] px-5 py-3 text-xs text-[#7c8194]">
          <span className="font-mono tabular-nums">
            {filteredPlayers.length} / {players.length}{' '}
            {isSk ? 'hráčov zobrazených' : 'players shown'}
          </span>
          <span>
            {isSk ? 'Vek aj kategóriu môžete upraviť cez Upraviť.' : 'Edit age or category override via Edit.'}
          </span>
        </div>
      </section>

      {/* Add / Edit Player Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => setModalMode(null)}
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
          />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-[#232634] bg-[#0f1117] p-6 shadow-2xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#ff6b1a]">
                  {isSk ? 'HRÁČ' : 'PLAYER'}
                </div>
                <h2 className="mt-1 font-['Archivo'] text-xl font-bold text-white">
                  {modalMode === 'add'
                    ? isSk ? 'Pridať hráča' : 'Add player'
                    : isSk ? 'Upraviť hráča' : 'Edit player'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close"
                className="rounded-md p-1.5 text-[#8b90a3] hover:bg-[#1c202c] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitModal} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#8b90a3]">
                  {isSk ? 'Meno a priezvisko' : 'Full name'}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={isSk ? 'napr. Jozef Kováč' : 'e.g. John Smith'}
                  className="h-10 w-full rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-sm text-white placeholder-[#5e6375] outline-none focus:border-[#ff6b1a]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#8b90a3]">
                    {isSk ? 'Vek' : 'Age'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={formAge}
                    onChange={(e) => setFormAge(clamp(parseInt(e.target.value, 10) || 0, 0, 120))}
                    className="h-10 w-full rounded-lg border border-[#232634] bg-[#090a0f] px-3 font-mono text-sm tabular-nums text-white outline-none focus:border-[#ff6b1a]"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#8b90a3]">
                    {isSk ? 'Pohlavie' : 'Gender'}
                  </label>
                  <select
                    value={formGender}
                    onChange={(e) => setFormGender(e.target.value as Gender)}
                    className="h-10 w-full rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-sm text-white outline-none focus:border-[#ff6b1a]"
                  >
                    <option value="M">{isSk ? 'Muž' : 'Male'}</option>
                    <option value="F">{isSk ? 'Žena' : 'Female'}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#8b90a3]">
                    {isSk ? 'Stav' : 'Status'}
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as PlayerStatus)}
                    className="h-10 w-full rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-sm text-white outline-none focus:border-[#ff6b1a]"
                  >
                    <option value="active">{isSk ? 'Aktívny' : 'Active'}</option>
                    <option value="pending">{isSk ? 'Čaká na prijatie' : 'Pending'}</option>
                    <option value="withdrawn">{isSk ? 'Odhlásený' : 'Withdrawn'}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#8b90a3]">
                    {isSk ? 'Zdroj' : 'Source'}
                  </label>
                  <select
                    value={formSource}
                    onChange={(e) => setFormSource(e.target.value as PlayerSource)}
                    className="h-10 w-full rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-sm text-white outline-none focus:border-[#ff6b1a]"
                  >
                    <option value="admin">{isSk ? 'Pridal admin' : 'Added by admin'}</option>
                    <option value="online">{isSk ? 'Online prihláška' : 'Online signup'}</option>
                    <option value="import">{isSk ? 'Import' : 'Import'}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#8b90a3]">
                  {isSk ? 'Kategória' : 'Category'}
                </label>
                <select
                  value={formManualCatId}
                  onChange={(e) => setFormManualCatId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-sm text-white outline-none focus:border-[#ff6b1a]"
                >
                  <option value="">
                    {isSk ? 'Automaticky podľa veku a pohlavia' : 'Auto by age & gender'}
                  </option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name} ({cat.minAge}–{cat.maxAge})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#1c202c] pt-4">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="h-10 rounded-lg border border-[#232634] px-4 text-sm font-medium text-[#8b90a3] hover:text-white"
                >
                  {isSk ? 'Zrušiť' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#ff6b1a] px-4 text-sm font-bold text-[#08090d] transition-colors hover:bg-[#ff7f38]"
                >
                  <Check className="h-4 w-4 stroke-[2.5]" />
                  <span>
                    {modalMode === 'add'
                      ? isSk ? 'Pridať hráča' : 'Add player'
                      : isSk ? 'Uložiť zmeny' : 'Save changes'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Players Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => setShowImportModal(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
          />
          <div className="relative z-10 w-full max-w-lg rounded-xl border border-[#232634] bg-[#0f1117] p-6 shadow-2xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#ff6b1a]">
                  {isSk ? 'HROMADNÝ IMPORT' : 'BULK IMPORT'}
                </div>
                <h2 className="mt-1 font-['Archivo'] text-xl font-bold text-white">
                  {isSk ? 'Importovať hráčov' : 'Import players'}
                </h2>
                <p className="mt-1 text-xs text-[#8b90a3]">
                  {isSk
                    ? 'Vložte jeden riadok na hráča vo formáte: Meno Priezvisko, Vek, M/Ž'
                    : 'Paste one player per line: Full Name, Age, M/F'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                aria-label="Close"
                className="rounded-md p-1.5 text-[#8b90a3] hover:bg-[#1c202c] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleImportFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#232634] bg-[#090a0f] px-3 text-xs font-semibold text-white hover:border-[#353a4f]"
                >
                  <Upload className="h-3.5 w-3.5 text-[#ff6b1a]" />
                  <span>{isSk ? 'Nahrať CSV / TXT súbor' : 'Upload CSV / TXT file'}</span>
                </button>
              </div>

              <textarea
                rows={7}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={'Ján Novák, 32, M\nEva Kováčová, 24, Ž\nPeter Horváth, 15, M'}
                className="w-full rounded-lg border border-[#232634] bg-[#090a0f] p-3 font-mono text-xs text-white placeholder-[#5e6375] outline-none focus:border-[#ff6b1a]"
              />

              <div className="flex items-center justify-between text-xs text-[#8b90a3]">
                <span>
                  {isSk
                    ? `Pripravených na import: ${importPreview.length}`
                    : `Ready to import: ${importPreview.length}`}
                </span>
                {importPreview.length > 0 && (
                  <span className="truncate font-mono text-[11px] text-emerald-400">
                    {importPreview
                      .slice(0, 2)
                      .map((p) => `${p.name} (${p.age})`)
                      .join(', ')}
                    {importPreview.length > 2 ? ` +${importPreview.length - 2}` : ''}
                  </span>
                )}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#1c202c] pt-4">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="h-10 rounded-lg border border-[#232634] px-4 text-sm font-medium text-[#8b90a3] hover:text-white"
              >
                {isSk ? 'Zrušiť' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={importPreview.length === 0}
                onClick={handleConfirmImport}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#ff6b1a] px-4 text-sm font-bold text-[#08090d] transition-colors hover:bg-[#ff7f38] disabled:opacity-40"
              >
                <Check className="h-4 w-4 stroke-[2.5]" />
                <span>
                  {isSk
                    ? `Importovať (${importPreview.length})`
                    : `Import (${importPreview.length})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
