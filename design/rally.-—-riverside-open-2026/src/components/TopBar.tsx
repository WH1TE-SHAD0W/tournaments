export function TopBar() {
  return (
    <header className="w-full border-b border-[#1B1F28] bg-[#0B0C0E]/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 sm:h-[68px] w-full max-w-[1200px] items-center justify-between sm:grid sm:grid-cols-[1fr_auto_1fr] gap-4 px-5 sm:px-8 lg:px-10">
        {/* Left: Slanted orange bars + RALLY. wordmark */}
        <a
          href="#"
          className="inline-flex items-center gap-2.5 justify-self-start whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FF5A00] rounded"
          aria-label="RALLY. — Riverside Open 2026"
        >
          <svg
            viewBox="0 0 26 18"
            width="24"
            height="17"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
            className="shrink-0"
          >
            <polygon points="0,18 3.6,5.5 7.2,5.5 3.6,18" fill="#FF5A00" opacity="0.45" />
            <polygon points="6.2,18 11,0 15.1,0 10.3,18" fill="#FF5A00" />
            <polygon points="13.4,18 18.2,0 22.3,0 17.5,18" fill="#FF5A00" opacity="0.78" />
          </svg>
          <span className="font-[family-name:var(--font-display)] text-[1.125rem] font-extrabold tracking-[-0.03em] text-[#F8FAFC] leading-none">
            RALLY<span className="text-[#FF5A00]">.</span>
          </span>
        </a>

        {/* Center: Orange dot + REGISTRÁCIA HRÁČA */}
        <div
          className="inline-flex items-center gap-2 sm:justify-self-center whitespace-nowrap shrink-0 font-[family-name:var(--font-mono)] text-[0.6875rem] sm:text-[0.72rem] font-semibold tracking-[0.14em] text-[#94A3B8]"
          aria-label="Sekcia registrácie hráča"
        >
          <span className="h-[7px] w-[7px] rounded-full bg-[#FF5A00] shrink-0" aria-hidden="true" />
          <span>REGISTRÁCIA HRÁČA</span>
        </div>

        {/* Right spacer to keep center label optically centered on sm+ */}
        <div className="hidden sm:block" aria-hidden="true" />
      </div>
    </header>
  );
}
