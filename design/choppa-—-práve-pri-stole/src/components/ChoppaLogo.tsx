import React from 'react';

interface ChoppaLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export const ChoppaLogo: React.FC<ChoppaLogoProps> = ({ size = 'md' }) => {
  const iconSize = size === 'sm' ? 20 : size === 'lg' ? 36 : 30;
  const textClass =
    size === 'sm'
      ? 'text-base tracking-tight'
      : size === 'lg'
        ? 'text-3xl tracking-tight'
        : 'text-2xl tracking-tight';

  return (
    <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Motion lines echoing original CHOPPA racket mark */}
        <path
          d="M4 25L9 29"
          stroke="#22C55E"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M6 20L11 24"
          stroke="#22C55E"
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity="0.85"
        />
        {/* Handle */}
        <path
          d="M15.5 21.5L9.5 28.5"
          stroke="#F59E0B"
          strokeWidth="4.2"
          strokeLinecap="round"
        />
        {/* Blade */}
        <circle
          cx="22"
          cy="14"
          r="9.5"
          fill="#FF6B00"
        />
        {/* Highlight edge */}
        <path
          d="M15.5 18.5C17.8 20.8 21.5 22 25 20.8"
          stroke="#0A0C10"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
      <span
        className={`font-extrabold uppercase leading-none text-slate-950 dark:text-white ${textClass}`}
      >
        CHOPPA
        <span className="text-[#FF6B00]">.</span>
      </span>
    </div>
  );
};
