export function TableCourtGraphic() {
  return (
    <div
      className="w-full max-w-[280px] sm:max-w-[305px] select-none pointer-events-none"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 300 176"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-auto overflow-visible"
      >
        <defs>
          <radialGradient id="winterBallGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FF5A00" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#FF5A00" stopOpacity="0" />
          </radialGradient>

          <linearGradient id="orangeRubber" x1="-18" y1="-26" x2="18" y2="14" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF6B1A" />
            <stop offset="100%" stopColor="#C93D00" />
          </linearGradient>

          <linearGradient id="darkRubber" x1="-18" y1="-26" x2="18" y2="14" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2A3140" />
            <stop offset="100%" stopColor="#141821" />
          </linearGradient>

          <linearGradient id="woodHandle" x1="-6" y1="12" x2="6" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#C89B73" />
            <stop offset="55%" stopColor="#9C6F49" />
            <stop offset="100%" stopColor="#754F32" />
          </linearGradient>
        </defs>

        {/* Subtle geometric winter stars / snowflakes echoing the poster */}
        <g stroke="#FF5A00" strokeOpacity="0.35" strokeWidth="1" strokeLinecap="round">
          <g transform="translate(274 20)">
            <line x1="0" y1="-5.5" x2="0" y2="5.5" />
            <line x1="-4.8" y1="-2.75" x2="4.8" y2="2.75" />
            <line x1="-4.8" y1="2.75" x2="4.8" y2="-2.75" />
          </g>
          <g transform="translate(16 156)" stroke="#94A3B8" strokeOpacity="0.32">
            <line x1="0" y1="-4" x2="0" y2="4" />
            <line x1="-4" y1="0" x2="4" y2="0" />
          </g>
          <g transform="translate(36 18)" stroke="#94A3B8" strokeOpacity="0.28">
            <line x1="0" y1="-3.5" x2="0" y2="3.5" />
            <line x1="-3.5" y1="0" x2="3.5" y2="0" />
          </g>
        </g>

        {/* Perspective tilted table-tennis court */}
        <g>
          {/* Outer court border */}
          <polygon
            points="18,44 264,24 264,138 18,158"
            fill="#0F1116"
            fillOpacity="0.78"
            stroke="#242834"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />

          {/* Inner orange court frame */}
          <polygon
            points="32,53 250,35 250,127 32,145"
            stroke="#FF5A00"
            strokeOpacity="0.3"
            strokeWidth="1"
            strokeLinejoin="round"
          />

          {/* Longitudinal center line */}
          <line
            x1="32"
            y1="99"
            x2="250"
            y2="81"
            stroke="#202530"
            strokeWidth="1"
          />

          {/* Center net divider line with net posts */}
          <line
            x1="141"
            y1="28"
            x2="141"
            y2="154"
            stroke="#3D4455"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
          <line
            x1="141"
            y1="28"
            x2="141"
            y2="154"
            stroke="#64748B"
            strokeOpacity="0.45"
            strokeWidth="0.75"
          />
          <rect x="138.5" y="25.5" width="5" height="5" rx="1.2" fill="#2A303E" stroke="#4D576B" strokeWidth="1" />
          <rect x="138.5" y="151.5" width="5" height="5" rx="1.2" fill="#2A303E" stroke="#4D576B" strokeWidth="1" />

          {/* Left Table-Tennis Racket (Orange rubber, flared wooden handle, facing play) */}
          <g transform="translate(83 99) rotate(36) scale(0.92)">
            {/* Soft contact shadow on table */}
            <ellipse cx="2" cy="4" rx="19" ry="24" fill="#000000" fillOpacity="0.42" />
            {/* Blade wooden rim thickness */}
            <path
              d="M -7.5,14.5 C -17.5,11.5 -21.5,1 -20.5,-10 C -19.5,-22 -10.5,-28 0.5,-28 C 11,-28 20,-22 21,-10 C 22,1 18,11.5 8,14.5 Z"
              fill="#B98A63"
              fillOpacity="0.85"
              transform="translate(1.4 1.6)"
            />
            {/* Flared wooden handle */}
            <path
              d="M -4.4,12.5 L 4.4,12.5 L 6.8,33.2 C 7,34.8 5.7,36 4,36 L -4,36 C -5.7,36 -7,34.8 -6.8,33.2 Z"
              fill="url(#woodHandle)"
              stroke="#5A3B23"
              strokeWidth="0.9"
            />
            {/* Subtle grip center inlay */}
            <path
              d="M -1.1,15.5 L -1.6,34.2 L 1.6,34.2 L 1.1,15.5 Z"
              fill="#3F2818"
              fillOpacity="0.55"
            />
            {/* Main rubber blade */}
            <path
              d="M -7.2,14 C -17.2,11 -21.2,0.5 -20.2,-10.5 C -19.2,-22.2 -10.2,-28 0,-28 C 10.2,-28 19.2,-22.2 20.2,-10.5 C 21.2,0.5 17.2,11 7.2,14 Z"
              fill="url(#orangeRubber)"
              stroke="#FF8547"
              strokeOpacity="0.65"
              strokeWidth="1"
            />
            {/* Uncovered wooden throat collar */}
            <path
              d="M -10.4,10.5 L 10.4,10.5 C 9.4,12.3 8.3,13.5 7.2,14 L -7.2,14 C -8.3,13.5 -9.4,12.3 -10.4,10.5 Z"
              fill="#C79970"
            />
            {/* Rubber seam highlight */}
            <line x1="-10.6" y1="10.4" x2="10.6" y2="10.4" stroke="#4D1904" strokeOpacity="0.55" strokeWidth="0.9" />
            {/* Subtle rubber sheen */}
            <path
              d="M -12,-14 C -8,-21 2,-23 8,-19"
              stroke="#FFD0B5"
              strokeOpacity="0.32"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>

          {/* Right Table-Tennis Racket (Charcoal-black rubber, flared wooden handle, facing play) */}
          <g transform="translate(199 88) rotate(-36) scale(0.92)">
            {/* Soft contact shadow on table */}
            <ellipse cx="-2" cy="4" rx="19" ry="24" fill="#000000" fillOpacity="0.45" />
            {/* Blade wooden rim thickness */}
            <path
              d="M -7.5,14.5 C -17.5,11.5 -21.5,1 -20.5,-10 C -19.5,-22 -10.5,-28 0.5,-28 C 11,-28 20,-22 21,-10 C 22,1 18,11.5 8,14.5 Z"
              fill="#B98A63"
              fillOpacity="0.72"
              transform="translate(-1.4 1.6)"
            />
            {/* Flared wooden handle */}
            <path
              d="M -4.4,12.5 L 4.4,12.5 L 6.8,33.2 C 7,34.8 5.7,36 4,36 L -4,36 C -5.7,36 -7,34.8 -6.8,33.2 Z"
              fill="url(#woodHandle)"
              stroke="#5A3B23"
              strokeWidth="0.9"
            />
            {/* Subtle grip center inlay */}
            <path
              d="M -1.1,15.5 L -1.6,34.2 L 1.6,34.2 L 1.1,15.5 Z"
              fill="#3F2818"
              fillOpacity="0.55"
            />
            {/* Main rubber blade */}
            <path
              d="M -7.2,14 C -17.2,11 -21.2,0.5 -20.2,-10.5 C -19.2,-22.2 -10.2,-28 0,-28 C 10.2,-28 19.2,-22.2 20.2,-10.5 C 21.2,0.5 17.2,11 7.2,14 Z"
              fill="url(#darkRubber)"
              stroke="#475569"
              strokeOpacity="0.8"
              strokeWidth="1"
            />
            {/* Uncovered wooden throat collar */}
            <path
              d="M -10.4,10.5 L 10.4,10.5 C 9.4,12.3 8.3,13.5 7.2,14 L -7.2,14 C -8.3,13.5 -9.4,12.3 -10.4,10.5 Z"
              fill="#B88B64"
            />
            {/* Rubber seam highlight */}
            <line x1="-10.6" y1="10.4" x2="10.6" y2="10.4" stroke="#0B0D12" strokeOpacity="0.7" strokeWidth="0.9" />
            {/* Subtle rubber sheen */}
            <path
              d="M -9,-19 C -2,-23 8,-21 12,-14"
              stroke="#94A3B8"
              strokeOpacity="0.28"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>

          {/* Subtle rally trajectory arc */}
          <path
            d="M 103 82 Q 141 61 177 74"
            stroke="#FF5A00"
            strokeOpacity="0.34"
            strokeWidth="1.15"
            strokeDasharray="3 4"
            strokeLinecap="round"
          />

          {/* Solid orange table-tennis ball with glow & shadow */}
          <ellipse cx="141" cy="83" rx="6.5" ry="2.6" fill="#000000" fillOpacity="0.45" />
          <circle cx="141" cy="70" r="19" fill="url(#winterBallGlow)" />
          <circle cx="141" cy="70" r="6.8" fill="#FF5A00" />
          <circle cx="138.8" cy="67.8" r="1.7" fill="#FFD3BA" fillOpacity="0.7" />
        </g>
      </svg>
    </div>
  );
}
