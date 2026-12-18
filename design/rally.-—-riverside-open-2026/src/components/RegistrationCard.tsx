'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, HelpCircle, Lock, ShieldCheck } from 'lucide-react';

export function RegistrationCard() {
  const [nudged, setNudged] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);

  useEffect(() => {
    if (!nudged) return;
    const timer = window.setTimeout(() => setNudged(false), 300);
    return () => window.clearTimeout(timer);
  }, [nudged]);

  const handleLockedClick = () => {
    setNudged(true);
    setHintVisible(true);
  };

  return (
    <section
      aria-labelledby="reg-status-heading"
      className="w-full rounded-2xl border border-[#222630] bg-[#13151B] p-6 sm:p-8 lg:p-9 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
    >
      {/* Top Kicker */}
      <p className="inline-flex flex-wrap items-center gap-2 font-[family-name:var(--font-mono)] text-[0.72rem] font-semibold tracking-[0.13em] text-[#94A3B8]">
        <span>PRE NEREGISTROVANÝCH HRÁČOV</span>
        <span className="text-[#FF5A00]" aria-hidden="true">
          &bull;
        </span>
        <span>PRIHLÁŠKA HRÁČA</span>
      </p>

      {/* Main Status Heading */}
      <h2
        id="reg-status-heading"
        className="mt-3 font-[family-name:var(--font-display)] text-[1.625rem] sm:text-[1.875rem] font-extrabold leading-[1.15] tracking-[-0.025em] text-[#F8FAFC] text-balance"
      >
        Registrácia ešte nie je spustená.
      </h2>

      {/* Supporting Text with Poster Times */}
      <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-[#94A3B8]">
        Online prihlasovanie zatiaľ nebolo otvorené. Registrácia na mieste prebieha o{' '}
        <span className="font-semibold text-[#E2E8F0] tabular-nums">9:00</span> (Mládež) a o{' '}
        <span className="font-semibold text-[#E2E8F0] tabular-nums">12:00</span> (Dospelí).
      </p>

      {/* Locked 3-Field Preview: ONLY Name, Age, Sex */}
      <div
        className="mt-7 space-y-5"
        aria-label="Náhľad troch údajov prihlášky (zatiaľ uzamknuté)"
      >
        {/* Field 1: Meno a priezvisko */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <label
              htmlFor="preview-name"
              className="text-[0.875rem] font-semibold text-[#CBD5E1]"
            >
              Meno a priezvisko
            </label>
            <span className="font-[family-name:var(--font-mono)] text-[0.6875rem] font-medium tracking-[0.08em] text-[#64748B]">
              POVINNÉ
            </span>
          </div>
          <div className="relative">
            <input
              id="preview-name"
              type="text"
              disabled
              readOnly
              tabIndex={-1}
              placeholder="napr. Jakub Kováč"
              className="h-12 w-full rounded-[10px] border border-[#222630] bg-[#0D0F14] px-4 pr-10 text-[0.9375rem] text-[#64748B] placeholder:text-[#556070] opacity-75 cursor-not-allowed select-none"
            />
            <Lock
              className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#475569]"
              aria-hidden="true"
            />
          </div>
          <p className="mt-1.5 text-[0.75rem] text-[#64748B]">Meno a priezvisko</p>
        </div>

        {/* Field 2 & 3: Vek + Pohlavie */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Vek */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label
                htmlFor="preview-age"
                className="text-[0.875rem] font-semibold text-[#CBD5E1]"
              >
                Vek
              </label>
              <span className="font-[family-name:var(--font-mono)] text-[0.6875rem] font-medium tracking-[0.08em] text-[#64748B]">
                POVINNÉ
              </span>
            </div>
            <div className="relative">
              <input
                id="preview-age"
                type="text"
                inputMode="numeric"
                disabled
                readOnly
                tabIndex={-1}
                placeholder="18"
                className="h-12 w-full rounded-[10px] border border-[#222630] bg-[#0D0F14] px-4 pr-10 text-[0.9375rem] tabular-nums text-[#64748B] placeholder:text-[#556070] opacity-75 cursor-not-allowed select-none"
              />
              <Lock
                className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#475569]"
                aria-hidden="true"
              />
            </div>
            <p className="mt-1.5 text-[0.75rem] text-[#64748B]">
              Rokov · určí kategóriu (Mládež / Dospelí)
            </p>
          </div>

          {/* Pohlavie */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label
                htmlFor="preview-sex"
                className="text-[0.875rem] font-semibold text-[#CBD5E1]"
              >
                Pohlavie
              </label>
              <span className="font-[family-name:var(--font-mono)] text-[0.6875rem] font-medium tracking-[0.08em] text-[#64748B]">
                POVINNÉ
              </span>
            </div>
            <div className="relative">
              <select
                id="preview-sex"
                disabled
                tabIndex={-1}
                defaultValue=""
                aria-label="Pohlavie (zatiaľ uzamknuté)"
                className="h-12 w-full appearance-none rounded-[10px] border border-[#222630] bg-[#0D0F14] px-4 pr-10 text-[0.9375rem] text-[#64748B] opacity-75 cursor-not-allowed select-none"
              >
                <option value="">Vyber</option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#556070]"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Disabled Registration Action Button */}
      <div className="mt-6">
        <button
          type="button"
          onClick={handleLockedClick}
          aria-disabled="true"
          className={`flex min-h-[50px] w-full items-center justify-center gap-2.5 rounded-[10px] border border-[#2A2F3D] bg-[#191D26] px-5 py-3 font-[family-name:var(--font-display)] text-[0.9375rem] font-bold text-[#94A3B8] cursor-not-allowed transition-colors hover:border-[#363C4D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5A00] whitespace-nowrap ${
            nudged ? 'animate-subtle-nudge' : ''
          }`}
        >
          <Lock className="h-4 w-4 shrink-0 text-[#FF5A00]" aria-hidden="true" />
          <span>Registrácia zatiaľ nedostupná</span>
        </button>

        {hintVisible && (
          <p
            role="status"
            aria-live="polite"
            className="mt-2.5 text-[0.8125rem] text-[#FF7A33]"
          >
            Online prihlasovanie sa otvorí čoskoro — dovtedy sleduj informácie od ŠKST Výčapy-Opatovce.
          </p>
        )}
      </div>

      {/* Green Shield Note with Poster Hospitality Message */}
      <div className="mt-4 flex items-start gap-2.5 text-[0.8125rem] leading-snug text-[#94A3B8]">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-[#22C55E]"
          aria-hidden="true"
        />
        <span>Občerstvenie pre každého účastníka zabezpečené.</span>
      </div>

      {/* Bottom Card Footer */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#222630] pt-5 text-[0.8125rem] text-[#94A3B8]">
        <span className="inline-flex items-center gap-2">
          <HelpCircle className="h-4 w-4 shrink-0 text-[#64748B]" aria-hidden="true" />
          <span>Potrebuješ pomoc? Spýtaj sa pri registrácii.</span>
        </span>
        <span className="font-[family-name:var(--font-mono)] text-[0.72rem] font-semibold tracking-[0.1em] text-[#64748B] whitespace-nowrap">
          ŠKST VÝČAPY-OPATOVCE
        </span>
      </div>
    </section>
  );
}
