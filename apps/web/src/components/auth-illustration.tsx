interface AuthIllustrationProps {
  className?: string;
}

export function AuthIllustration({ className }: AuthIllustrationProps) {
  return (
    <svg
      viewBox="0 0 440 290"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="ops-canvas" x1="20" y1="10" x2="420" y2="280" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f0fdfa" />
          <stop offset="100%" stopColor="#ecfdf5" />
        </linearGradient>
        <linearGradient id="ops-teal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0d9488" />
          <stop offset="100%" stopColor="#0f766e" />
        </linearGradient>
      </defs>

      <rect x="8" y="8" width="424" height="274" rx="24" fill="url(#ops-canvas)" />

      {/* Connector lines */}
      <path d="M86 102C112 102 120 118 140 118" stroke="#14b8a6" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M86 190C112 190 120 166 140 166" stroke="#0f766e" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M300 122C322 122 328 102 350 102" stroke="#0f766e" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M300 182C322 182 328 198 350 198" stroke="#14b8a6" strokeWidth="2" strokeDasharray="4 4" />

      {/* Central Hub */}
      <rect x="134" y="40" width="172" height="210" rx="18" fill="#ffffff" />
      <rect x="134" y="40" width="172" height="34" rx="18" fill="#0f172a" />
      <rect x="134" y="58" width="172" height="16" fill="#0f172a" />
      <circle cx="152" cy="57" r="7" fill="#0f766e" />
      <circle cx="152" cy="57" r="3" fill="#99f6e4" />
      <rect x="166" y="54" width="64" height="6" rx="3" fill="#f8fafc" fillOpacity="0.9" />
      <rect x="266" y="52" width="26" height="10" rx="5" fill="#134e4a" />

      {/* Inbox stream */}
      <rect x="146" y="86" width="148" height="44" rx="12" fill="#f8fafc" />
      <circle cx="162" cy="108" r="9" fill="#f0fdfa" />
      <path d="M158 107H166M158 110H163" stroke="#0f766e" strokeWidth="1.7" strokeLinecap="round" />
      <rect x="177" y="98" width="60" height="6" rx="3" fill="#0f172a" fillOpacity="0.82" />
      <rect x="177" y="110" width="80" height="5" rx="2.5" fill="#94a3b8" />
      <rect x="252" y="96" width="32" height="12" rx="6" fill="#dcfce7" />

      {/* COD verification */}
      <rect x="146" y="138" width="148" height="44" rx="12" fill="#f0fdfa" />
      <circle cx="162" cy="160" r="9" fill="#0f766e" />
      <path d="M158.5 160L161 162.5L166 157.5" stroke="#99f6e4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="177" y="150" width="68" height="6" rx="3" fill="#0f172a" fillOpacity="0.85" />
      <rect x="177" y="162" width="52" height="5" rx="2.5" fill="#0f766e" fillOpacity="0.65" />
      <rect x="250" y="152" width="34" height="16" rx="6" fill="#0f766e" />

      {/* Dispatch progress */}
      <rect x="146" y="190" width="148" height="44" rx="12" fill="#f8fafc" />
      <rect x="156" y="201" width="44" height="5" rx="2.5" fill="#475569" />
      <rect x="252" y="199" width="32" height="10" rx="5" fill="#e0f2fe" />
      <rect x="156" y="215" width="128" height="7" rx="3.5" fill="#e2e8f0" />
      <rect x="156" y="215" width="94" height="7" rx="3.5" fill="url(#ops-teal)" />

      {/* Left Channel 1 */}
      <g transform="translate(22, 70)">
        <rect width="74" height="60" rx="16" fill="#ffffff" />
        <circle cx="24" cy="24" r="10" fill="#e0f2fe" />
        <path d="M20 24.5L23 22L25.5 24.5L28 22" stroke="#0284c7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="40" y="18" width="22" height="5" rx="2.5" fill="#0f172a" fillOpacity="0.75" />
        <rect x="40" y="27" width="16" height="4" rx="2" fill="#94a3b8" />
        <rect x="14" y="42" width="46" height="6" rx="3" fill="#e2e8f0" />
      </g>

      {/* Left Channel 2 */}
      <g transform="translate(22, 160)">
        <rect width="74" height="60" rx="16" fill="#ffffff" />
        <circle cx="24" cy="24" r="10" fill="#dcfce7" />
        <path d="M20 22.5C20 25.5 22.5 28 25.5 28L27.2 26.5L25.5 25.3L24.5 26C23.4 25.5 22.5 24.6 22 23.5L22.7 22.5L21.5 20.8L20 22.5Z" fill="#15803d" />
        <rect x="40" y="18" width="22" height="5" rx="2.5" fill="#0f172a" fillOpacity="0.75" />
        <rect x="40" y="27" width="18" height="4" rx="2" fill="#0f766e" fillOpacity="0.6" />
        <rect x="14" y="42" width="46" height="6" rx="3" fill="#ccfbf1" />
      </g>

      {/* Right Courier */}
      <g transform="translate(344, 70)">
        <rect width="74" height="66" rx="16" fill="#ffffff" />
        <rect x="14" y="13" width="22" height="22" rx="6" fill="#f0fdfa" />
        <path d="M25 18L31 21.5V27.5L25 31L19 27.5V21.5L25 18Z" stroke="#0f766e" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M19 21.5L25 25L31 21.5M25 25V31" stroke="#0f766e" strokeWidth="1.5" />
        <rect x="42" y="17" width="20" height="5" rx="2.5" fill="#0f172a" fillOpacity="0.8" />
        <rect x="42" y="26" width="14" height="4" rx="2" fill="#94a3b8" />
        <circle cx="18" cy="48" r="3" fill="#0f766e" />
        <path d="M23 48H50" stroke="#14b8a6" strokeWidth="2" strokeDasharray="3 3" />
        <circle cx="55" cy="48" r="3.5" fill="#14b8a6" />
      </g>

      {/* Right BDT Settlement */}
      <g transform="translate(344, 160)">
        <rect width="74" height="66" rx="16" fill="#0f766e" />
        <circle cx="24" cy="24" r="11" fill="#134e4a" />
        <text x="24" y="28.5" textAnchor="middle" fill="#99f6e4" fontFamily="system-ui, sans-serif" fontSize="13" fontWeight="700">৳</text>
        <rect x="41" y="17" width="21" height="5" rx="2.5" fill="#ffffff" fillOpacity="0.92" />
        <rect x="41" y="26" width="14" height="4" rx="2" fill="#99f6e4" fillOpacity="0.85" />
        <rect x="13" y="44" width="48" height="8" rx="4" fill="#134e4a" />
        <rect x="13" y="44" width="34" height="8" rx="4" fill="#5eead4" />
      </g>
    </svg>
  );
}
