import { ExternalLink } from 'lucide-react';

const OFFICIAL_POSTER_URL =
  'https://www.vycapy-opatovce.sk/akcia/vianocny-turnaj-pre-neregistrovanych-hracov.html';

export function PosterPreview() {
  return (
    <a
      href={OFFICIAL_POSTER_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex items-center gap-4 rounded-xl border border-[#222630] bg-[#13151B] p-3 pr-4 text-left transition-colors hover:border-[#343A4A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5A00] w-full sm:w-auto"
      aria-label="Oficiálny plagát Vianočného turnaja na webe obce Výčapy-Opatovce (otvorí sa v novom okne)"
    >
      <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-md border border-[#262B37] bg-[#0B0C0E]">
        <img
          src="/assets/aistudio/image_7111e496.png"
          alt="Oficiálny plagát — ŠKST Výčapy-Opatovce Vianočný turnaj"
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
        />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-[family-name:var(--font-mono)] text-[0.6875rem] font-semibold tracking-[0.12em] text-[#FF5A00]">
          OFICIÁLNY PLAGÁT
        </p>
        <p className="mt-0.5 text-[0.875rem] font-semibold text-[#F8FAFC] truncate">
          Vianočný turnaj · ŠKST
        </p>
        <p className="mt-0.5 inline-flex items-center gap-1.5 text-[0.75rem] text-[#94A3B8] group-hover:text-[#CBD5E1] transition-colors">
          <span>vycapy-opatovce.sk</span>
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
        </p>
      </div>
    </a>
  );
}
