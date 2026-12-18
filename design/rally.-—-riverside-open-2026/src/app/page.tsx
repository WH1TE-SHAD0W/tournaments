import { Coffee, Sparkles, Trophy, Users } from 'lucide-react';
import { TopBar } from '@/components/TopBar';
import { TableCourtGraphic } from '@/components/TableCourtGraphic';
import { RegistrationCard } from '@/components/RegistrationCard';
import { PosterPreview } from '@/components/PosterPreview';

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#0B0C0E] text-[#F8FAFC]">
      {/* Static Website Banner Header */}
      <TopBar />

      {/* Main Content */}
      <main className="flex flex-1 flex-col justify-center py-10 sm:py-14 lg:py-16">
        <div className="mx-auto w-full max-w-[1200px] px-5 sm:px-8 lg:px-10">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] lg:gap-14 xl:gap-20">
            {/* Left Column */}
            <section className="flex flex-col" aria-labelledby="hero-headline">
              {/* Eyebrow: Organizer + Three-Star Crest from Poster */}
              <div className="flex flex-wrap items-center gap-3 font-[family-name:var(--font-mono)] text-[0.75rem] font-semibold tracking-[0.14em] text-[#CBD5E1]">
                <span>ŠKST VÝČAPY-OPATOVCE</span>
                <span className="h-[1.5px] w-7 bg-[#FF5A00]" aria-hidden="true" />
                <span className="inline-flex items-center gap-1 text-[#FF5A00]" aria-hidden="true">
                  <svg viewBox="0 0 46 16" width="38" height="13" fill="currentColor">
                    <polygon points="6,3.5 7.4,6.4 10.6,6.8 8.2,9 8.8,12.2 6,10.6 3.2,12.2 3.8,9 1.4,6.8 4.6,6.4" opacity="0.72" />
                    <polygon points="23,0.5 25.1,4.8 29.8,5.4 26.3,8.7 27.2,13.4 23,11.1 18.8,13.4 19.7,8.7 16.2,5.4 20.9,4.8" />
                    <polygon points="40,3.5 41.4,6.4 44.6,6.8 42.2,9 42.8,12.2 40,10.6 37.2,12.2 37.8,9 35.4,6.8 38.6,6.4" opacity="0.72" />
                  </svg>
                </span>
              </div>

              {/* Orange Sub-eyebrow */}
              <p className="mt-6 font-[family-name:var(--font-mono)] text-[0.78rem] font-bold tracking-[0.14em] text-[#FF5A00]">
                VÁS POZÝVA NA TRADIČNÝ TURNAJ
              </p>

              {/* Display Headline */}
              <h1
                id="hero-headline"
                className="mt-3 font-[family-name:var(--font-display)] text-[clamp(2.75rem,5.2vw,4.35rem)] font-extrabold leading-[1.02] tracking-[-0.04em] text-[#F8FAFC] text-balance"
              >
                Vianočný
                <span className="block text-[#FF5A00]">turnaj.</span>
              </h1>

              {/* Description from Poster */}
              <p className="mt-5 max-w-[44ch] text-[1.03125rem] leading-[1.6] text-[#94A3B8]">
                Tradičný stolnotenisový turnaj{' '}
                <span className="text-[#F8FAFC] font-medium">pre neregistrovaných hráčov</span>.
                Prihlás sa do svojej kategórie, zisti svoju skupinu a uži si sviatočnú atmosféru pri
                stole.
              </p>

              {/* Category Times + Upgraded Tilted Court & Crossed Paddles Graphic */}
              <div className="mt-8 flex flex-col gap-8 sm:flex-row sm:items-center sm:justify-between lg:gap-6">
                <div className="flex flex-col gap-5 shrink-0">
                  {/* Category 1: Mládež */}
                  <div className="flex items-start gap-3.5">
                    <div
                      className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#222630] bg-[#13151B] text-[#FF5A00]"
                      aria-hidden="true"
                    >
                      <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.85} />
                    </div>
                    <div>
                      <h2 className="font-[family-name:var(--font-display)] text-[0.9375rem] font-bold leading-snug text-[#F8FAFC]">
                        Kategória Mládež
                      </h2>
                      <p className="mt-0.5 font-[family-name:var(--font-mono)] text-[0.8125rem] leading-snug text-[#94A3B8] tabular-nums">
                        Registrácia <span className="text-[#E2E8F0]">9:00</span> &middot; Štart{' '}
                        <span className="text-[#FF5A00] font-semibold">10:00</span>
                      </p>
                    </div>
                  </div>

                  {/* Category 2: Dospelí */}
                  <div className="flex items-start gap-3.5">
                    <div
                      className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#222630] bg-[#13151B] text-[#FF5A00]"
                      aria-hidden="true"
                    >
                      <Trophy className="h-[18px] w-[18px]" strokeWidth={1.85} />
                    </div>
                    <div>
                      <h2 className="font-[family-name:var(--font-display)] text-[0.9375rem] font-bold leading-snug text-[#F8FAFC]">
                        Kategória Dospelí
                      </h2>
                      <p className="mt-0.5 font-[family-name:var(--font-mono)] text-[0.8125rem] leading-snug text-[#94A3B8] tabular-nums">
                        Registrácia <span className="text-[#E2E8F0]">12:00</span> &middot; Štart{' '}
                        <span className="text-[#FF5A00] font-semibold">13:00</span>
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex justify-start sm:justify-end flex-1">
                  <TableCourtGraphic />
                </div>
              </div>
            </section>

            {/* Right Column: Locked Registration Card */}
            <RegistrationCard />
          </div>

          {/* Tournament Highlights & Official Poster Strip */}
          <section
            aria-label="Informácie o turnaji a pozvánka"
            className="mt-12 lg:mt-16 border-t border-[#1B1F28] pt-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-8"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 sm:gap-8 flex-1">
              <div className="flex items-start gap-3">
                <Users
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#FF5A00]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-[family-name:var(--font-mono)] text-[0.6875rem] font-semibold tracking-[0.12em] text-[#64748B]">
                    ÚČASŤ
                  </p>
                  <p className="mt-1 text-[0.875rem] font-semibold text-[#F8FAFC]">
                    Pre neregistrovaných hráčov
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] text-[#94A3B8]">
                    Mládež aj dospelí v samostatných kategóriách.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Coffee
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#FF5A00]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-[family-name:var(--font-mono)] text-[0.6875rem] font-semibold tracking-[0.12em] text-[#64748B]">
                    ZÁZEMIE
                  </p>
                  <p className="mt-1 text-[0.875rem] font-semibold text-[#F8FAFC]">
                    Občerstvenie zabezpečené
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] text-[#94A3B8]">
                    Pripravené pre každého účastníka turnaja.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Sparkles
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#FF5A00]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-[family-name:var(--font-mono)] text-[0.6875rem] font-semibold tracking-[0.12em] text-[#64748B]">
                    POZVÁNKA
                  </p>
                  <p className="mt-1 text-[0.875rem] font-semibold text-[#F8FAFC]">
                    Všetci ste srdečne vítaní!
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] text-[#94A3B8]">
                    Organizuje ŠKST Výčapy-Opatovce.
                  </p>
                </div>
              </div>
            </div>

            <div className="shrink-0">
              <PosterPreview />
            </div>
          </section>
        </div>
      </main>

      {/* Bottom Footer Bar */}
      <footer className="mt-auto w-full border-t border-[#1B1F28]">
        <div className="mx-auto flex min-h-[58px] w-full max-w-[1200px] flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8 lg:px-10 font-[family-name:var(--font-mono)] text-[0.72rem] font-semibold tracking-[0.14em] text-[#64748B]">
          <span className="text-[#CBD5E1]">
            RALLY<span className="text-[#FF5A00]">.</span> &middot; ŠKST VÝČAPY-OPATOVCE
          </span>
          <span>VŠETCI STE SRDEČNE VÍTANÍ!</span>
        </div>
      </footer>
    </div>
  );
}
