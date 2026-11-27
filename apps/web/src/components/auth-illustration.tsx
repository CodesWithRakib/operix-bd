export type AuthIllustrationVariant = 'login' | 'recovery' | 'mfa' | 'invite';

interface AuthIllustrationProps {
  variant?: AuthIllustrationVariant;
  className?: string;
}

export function AuthIllustration({ variant = 'login', className }: AuthIllustrationProps) {
  if (variant === 'recovery') {
    return (
      <svg
        viewBox="0 0 420 260"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={className}
      >
        <defs>
          <linearGradient id="rec-bg" x1="20" y1="10" x2="400" y2="250" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f0fdfa" />
            <stop offset="100%" stopColor="#f8fafc" />
          </linearGradient>
          <linearGradient id="rec-teal" x1="160" y1="55" x2="260" y2="185" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0d9488" />
            <stop offset="100%" stopColor="#0f766e" />
          </linearGradient>
        </defs>

        <rect x="8" y="8" width="404" height="244" rx="18" fill="url(#rec-bg)" stroke="#e2e8f0" />
        {/* Background subtle grid */}
        <path d="M56 36V224M136 36V224M210 36V224M284 36V224M364 36V224" stroke="#cbd5e1" strokeOpacity="0.35" strokeDasharray="3 5" />
        <path d="M28 76H392M28 130H392M28 184H392" stroke="#cbd5e1" strokeOpacity="0.35" strokeDasharray="3 5" />

        {/* Rotating security halo */}
        <circle cx="210" cy="126" r="76" stroke="#99f6e4" strokeWidth="2" strokeDasharray="8 6" />
        <path d="M267 74A76 76 0 0 1 282 146" stroke="#0f766e" strokeWidth="3" strokeLinecap="round" />
        <polygon points="282,152 276,141 288,142" fill="#0f766e" />

        {/* Central credential vault card */}
        <rect x="132" y="64" width="156" height="124" rx="16" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
        <rect x="148" y="80" width="52" height="10" rx="5" fill="#e2e8f0" />
        <rect x="148" y="98" width="124" height="24" rx="7" fill="#f8fafc" stroke="#cbd5e1" />
        <circle cx="164" cy="110" r="3.2" fill="#0f172a" />
        <circle cx="176" cy="110" r="3.2" fill="#0f172a" />
        <circle cx="188" cy="110" r="3.2" fill="#0f172a" />
        <circle cx="200" cy="110" r="3.2" fill="#0f172a" />
        <circle cx="212" cy="110" r="3.2" fill="#0f172a" />
        <circle cx="224" cy="110" r="3.2" fill="#0f766e" />
        <circle cx="236" cy="110" r="3.2" fill="#0f766e" />
        <rect x="148" y="132" width="124" height="6" rx="3" fill="#e2e8f0" />
        <rect x="148" y="132" width="96" height="6" rx="3" fill="#14b8a6" />
        <rect x="148" y="148" width="76" height="22" rx="7" fill="url(#rec-teal)" />
        <rect x="166" y="156" width="40" height="6" rx="3" fill="#ffffff" fillOpacity="0.9" />

        {/* Shield check floating badge */}
        <g transform="translate(262, 46)">
          <rect width="54" height="54" rx="14" fill="#ffffff" stroke="#99f6e4" strokeWidth="1.4" />
          <path d="M27 12L39 17.5V27C39 34.4 33.8 40.4 27 42.5C20.2 40.4 15 34.4 15 27V17.5L27 12Z" fill="#0f766e" />
          <path d="M22 27.5L25.5 31L32.5 23.5" stroke="#99f6e4" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </g>

        {/* Left session reset card */}
        <g transform="translate(36, 134)">
          <rect width="112" height="54" rx="12" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1.2" />
          <circle cx="22" cy="27" r="10" fill="#f0fdfa" stroke="#99f6e4" />
          <path d="M19 27H25M22 24V30" stroke="#0f766e" strokeWidth="2" strokeLinecap="round" transform="rotate(45 22 27)" />
          <rect x="40" y="18" width="56" height="7" rx="3.5" fill="#0f172a" fillOpacity="0.8" />
          <rect x="40" y="30" width="42" height="6" rx="3" fill="#94a3b8" />
        </g>
      </svg>
    );
  }

  if (variant === 'mfa') {
    return (
      <svg
        viewBox="0 0 420 260"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={className}
      >
        <defs>
          <linearGradient id="mfa-bg" x1="20" y1="10" x2="400" y2="250" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f0fdfa" />
            <stop offset="100%" stopColor="#f8fafc" />
          </linearGradient>
        </defs>

        <rect x="8" y="8" width="404" height="244" rx="18" fill="url(#mfa-bg)" stroke="#e2e8f0" />
        <circle cx="210" cy="130" r="88" fill="#ffffff" fillOpacity="0.7" stroke="#ccfbf1" strokeWidth="1.5" />

        {/* Authenticator phone device */}
        <rect x="148" y="36" width="124" height="188" rx="20" fill="#0f172a" />
        <rect x="155" y="44" width="110" height="172" rx="14" fill="#ffffff" />
        <rect x="192" y="50" width="36" height="4" rx="2" fill="#e2e8f0" />

        {/* TOTP Progress Ring */}
        <circle cx="210" cy="96" r="24" stroke="#e2e8f0" strokeWidth="4" />
        <path d="M210 72A24 24 0 1 1 188 106" stroke="#0f766e" strokeWidth="4" strokeLinecap="round" />
        <path d="M210 85L218 89V97C218 102 214.5 106 210 107.5C205.5 106 202 102 202 97V89L210 85Z" fill="#0f766e" />
        <path d="M207 96.5L209.2 98.8L213.5 94" stroke="#99f6e4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

        {/* 6-digit OTP blocks */}
        <g transform="translate(166, 134)">
          <rect x="0" y="0" width="12" height="20" rx="4" fill="#f0fdfa" stroke="#0f766e" />
          <rect x="15" y="0" width="12" height="20" rx="4" fill="#f0fdfa" stroke="#0f766e" />
          <rect x="30" y="0" width="12" height="20" rx="4" fill="#f0fdfa" stroke="#0f766e" />
          <rect x="47" y="0" width="12" height="20" rx="4" fill="#f8fafc" stroke="#cbd5e1" />
          <rect x="62" y="0" width="12" height="20" rx="4" fill="#f8fafc" stroke="#cbd5e1" />
          <rect x="77" y="0" width="12" height="20" rx="4" fill="#f8fafc" stroke="#cbd5e1" />
          <circle cx="6" cy="10" r="2.3" fill="#0f766e" />
          <circle cx="21" cy="10" r="2.3" fill="#0f766e" />
          <circle cx="36" cy="10" r="2.3" fill="#0f766e" />
          <circle cx="53" cy="10" r="2.3" fill="#64748b" />
          <circle cx="68" cy="10" r="2.3" fill="#64748b" />
          <circle cx="83" cy="10" r="2.3" fill="#64748b" />
        </g>

        <rect x="172" y="170" width="76" height="24" rx="7" fill="#0f766e" />
        <rect x="190" y="179" width="40" height="6" rx="3" fill="#ffffff" fillOpacity="0.92" />

        {/* Floating backup code chip */}
        <g transform="translate(46, 98)">
          <rect width="88" height="48" rx="11" fill="#ffffff" stroke="#cbd5e1" />
          <rect x="12" y="13" width="42" height="6" rx="3" fill="#0f172a" fillOpacity="0.75" />
          <rect x="12" y="25" width="64" height="10" rx="4" fill="#f1f5f9" />
          <rect x="18" y="28.5" width="52" height="3" rx="1.5" fill="#0f766e" />
        </g>

        {/* Floating verified badge */}
        <g transform="translate(290, 96)">
          <rect width="86" height="48" rx="11" fill="#ffffff" stroke="#99f6e4" />
          <circle cx="22" cy="24" r="10" fill="#f0fdfa" />
          <path d="M18 24L21 27L26.5 21" stroke="#0f766e" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="38" y="16" width="36" height="6" rx="3" fill="#0f172a" fillOpacity="0.75" />
          <rect x="38" y="26" width="26" height="5" rx="2.5" fill="#14b8a6" />
        </g>
      </svg>
    );
  }

  if (variant === 'invite') {
    return (
      <svg
        viewBox="0 0 420 260"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={className}
      >
        <defs>
          <linearGradient id="inv-bg" x1="20" y1="10" x2="400" y2="250" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f0fdfa" />
            <stop offset="100%" stopColor="#f8fafc" />
          </linearGradient>
        </defs>

        <rect x="8" y="8" width="404" height="244" rx="18" fill="url(#inv-bg)" stroke="#e2e8f0" />
        <path d="M72 132C112 80 156 68 210 68C264 68 308 80 348 132" stroke="#99f6e4" strokeWidth="2" strokeDasharray="5 5" />

        {/* Central onboarding team card */}
        <rect x="106" y="54" width="208" height="150" rx="16" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
        <rect x="106" y="54" width="208" height="36" rx="16" fill="#0f766e" />
        <rect x="106" y="76" width="208" height="14" fill="#0f766e" />
        <circle cx="132" cy="72" r="9" fill="#99f6e4" fillOpacity="0.25" />
        <circle cx="132" cy="72" r="4.5" fill="#99f6e4" />
        <rect x="148" y="68" width="84" height="8" rx="4" fill="#ffffff" fillOpacity="0.92" />

        {/* Avatar & role preview */}
        <circle cx="144" cy="122" r="18" fill="#f0fdfa" stroke="#99f6e4" strokeWidth="1.5" />
        <circle cx="144" cy="117" r="5.5" fill="#0f766e" />
        <path d="M133 132C135.5 127.5 139.4 125.5 144 125.5C148.6 125.5 152.5 127.5 155 132" stroke="#0f766e" strokeWidth="2.4" strokeLinecap="round" />

        <rect x="174" y="110" width="96" height="8" rx="4" fill="#0f172a" fillOpacity="0.85" />
        <rect x="174" y="124" width="66" height="6" rx="3" fill="#94a3b8" />
        <rect x="174" y="136" width="54" height="14" rx="7" fill="#f0fdfa" stroke="#99f6e4" />
        <rect x="184" y="141" width="34" height="4" rx="2" fill="#0f766e" />

        {/* Permission chips */}
        <rect x="124" y="164" width="52" height="22" rx="6" fill="#f8fafc" stroke="#e2e8f0" />
        <rect x="133" y="172.5" width="34" height="5" rx="2.5" fill="#64748b" />
        <rect x="184" y="164" width="52" height="22" rx="6" fill="#f8fafc" stroke="#e2e8f0" />
        <rect x="193" y="172.5" width="34" height="5" rx="2.5" fill="#64748b" />
        <rect x="244" y="164" width="52" height="22" rx="6" fill="#f0fdfa" stroke="#99f6e4" />
        <rect x="253" y="172.5" width="34" height="5" rx="2.5" fill="#0f766e" />

        {/* Left & Right workspace nodes */}
        <circle cx="56" cy="136" r="22" fill="#ffffff" stroke="#cbd5e1" />
        <path d="M48 136L53.5 141.5L64 130.5" stroke="#0f766e" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />

        <circle cx="364" cy="136" r="22" fill="#ffffff" stroke="#cbd5e1" />
        <rect x="355" y="128" width="18" height="16" rx="3.5" stroke="#0f766e" strokeWidth="2" />
        <path d="M359 134H369M359 138H366" stroke="#0f766e" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }

  // Default: Rich Operix BD E-Commerce Operations & Omnichannel Hub Illustration
  return (
    <svg
      viewBox="0 0 440 276"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="ops-canvas" x1="16" y1="10" x2="424" y2="266" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f0fdfa" />
          <stop offset="55%" stopColor="#f8fafc" />
          <stop offset="100%" stopColor="#ecfdf5" />
        </linearGradient>
        <linearGradient id="ops-teal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0d9488" />
          <stop offset="100%" stopColor="#0f766e" />
        </linearGradient>
      </defs>

      {/* Canvas backdrop */}
      <rect x="6" y="6" width="428" height="264" rx="20" fill="url(#ops-canvas)" stroke="#e2e8f0" />

      {/* Subtle architectural connector lines */}
      <path
        d="M84 96C110 96 118 112 138 112"
        stroke="#14b8a6"
        strokeWidth="2"
        strokeDasharray="4 4"
      />
      <path
        d="M84 182C110 182 118 158 138 158"
        stroke="#0f766e"
        strokeWidth="2"
        strokeDasharray="4 4"
      />
      <path
        d="M302 116C324 116 330 96 352 96"
        stroke="#0f766e"
        strokeWidth="2"
        strokeDasharray="4 4"
      />
      <path
        d="M302 174C324 174 330 190 352 190"
        stroke="#14b8a6"
        strokeWidth="2"
        strokeDasharray="4 4"
      />

      {/* Central Operations Command Console */}
      <rect x="132" y="34" width="176" height="206" rx="16" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
      {/* Console Topbar */}
      <rect x="132" y="34" width="176" height="32" rx="16" fill="#0f172a" />
      <rect x="132" y="52" width="176" height="14" fill="#0f172a" />
      <circle cx="150" cy="50" r="7" fill="#0f766e" />
      <circle cx="150" cy="50" r="3" fill="#99f6e4" />
      <rect x="164" y="47" width="66" height="6" rx="3" fill="#f8fafc" fillOpacity="0.9" />
      <rect x="266" y="45" width="28" height="10" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeOpacity="0.5" />

      {/* Console Row 1: Unified Inbox Thread */}
      <rect x="144" y="78" width="152" height="44" rx="10" fill="#f8fafc" stroke="#e2e8f0" />
      <circle cx="160" cy="100" r="9" fill="#f0fdfa" stroke="#99f6e4" />
      <path d="M156 99H164M156 102H161" stroke="#0f766e" strokeWidth="1.7" strokeLinecap="round" />
      <rect x="175" y="90" width="62" height="6" rx="3" fill="#0f172a" fillOpacity="0.82" />
      <rect x="175" y="102" width="84" height="5" rx="2.5" fill="#94a3b8" />
      <rect x="252" y="88" width="34" height="12" rx="6" fill="#dcfce7" />
      <rect x="260" y="92.5" width="18" height="3" rx="1.5" fill="#15803d" />

      {/* Console Row 2: COD Call Verification */}
      <rect x="144" y="130" width="152" height="44" rx="10" fill="#f0fdfa" stroke="#99f6e4" />
      <circle cx="160" cy="152" r="9" fill="#0f766e" />
      <path d="M156.5 152L159 154.5L164 149.5" stroke="#99f6e4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="175" y="142" width="70" height="6" rx="3" fill="#0f172a" fillOpacity="0.85" />
      <rect x="175" y="154" width="54" height="5" rx="2.5" fill="#0f766e" fillOpacity="0.65" />
      <rect x="250" y="144" width="36" height="16" rx="6" fill="#0f766e" />
      <rect x="258" y="150.5" width="20" height="3" rx="1.5" fill="#ffffff" />

      {/* Console Row 3: Courier Pipeline Bar */}
      <rect x="144" y="182" width="152" height="44" rx="10" fill="#ffffff" stroke="#e2e8f0" />
      <rect x="154" y="193" width="44" height="5" rx="2.5" fill="#475569" />
      <rect x="252" y="191" width="34" height="10" rx="5" fill="#e0f2fe" />
      <rect x="154" y="207" width="132" height="7" rx="3.5" fill="#f1f5f9" />
      <rect x="154" y="207" width="96" height="7" rx="3.5" fill="url(#ops-teal)" />

      {/* Left Floating Bubble 1: Social / Messenger Channel */}
      <g transform="translate(22, 62)">
        <rect width="74" height="60" rx="14" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
        <circle cx="24" cy="24" r="10" fill="#e0f2fe" />
        <path d="M20 24.5L23 22L25.5 24.5L28 22" stroke="#0284c7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="40" y="18" width="22" height="5" rx="2.5" fill="#0f172a" fillOpacity="0.75" />
        <rect x="40" y="27" width="16" height="4" rx="2" fill="#94a3b8" />
        <rect x="14" y="42" width="46" height="6" rx="3" fill="#e2e8f0" />
      </g>

      {/* Left Floating Bubble 2: WhatsApp & Live Chat */}
      <g transform="translate(22, 152)">
        <rect width="74" height="60" rx="14" fill="#ffffff" stroke="#99f6e4" strokeWidth="1.2" />
        <circle cx="24" cy="24" r="10" fill="#dcfce7" />
        <path d="M20 22.5C20 25.5 22.5 28 25.5 28L27.2 26.5L25.5 25.3L24.5 26C23.4 25.5 22.5 24.6 22 23.5L22.7 22.5L21.5 20.8L20 22.5Z" fill="#15803d" />
        <rect x="40" y="18" width="22" height="5" rx="2.5" fill="#0f172a" fillOpacity="0.75" />
        <rect x="40" y="27" width="18" height="4" rx="2" fill="#0f766e" fillOpacity="0.6" />
        <rect x="14" y="42" width="46" height="6" rx="3" fill="#ccfbf1" />
      </g>

      {/* Right Floating Card 1: Parcel & Courier Dispatch */}
      <g transform="translate(342, 62)">
        <rect width="76" height="66" rx="14" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
        <rect x="14" y="13" width="22" height="22" rx="6" fill="#f0fdfa" stroke="#99f6e4" />
        {/* Parcel cube icon */}
        <path d="M25 18L31 21.5V27.5L25 31L19 27.5V21.5L25 18Z" stroke="#0f766e" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M19 21.5L25 25L31 21.5M25 25V31" stroke="#0f766e" strokeWidth="1.5" />
        <rect x="42" y="17" width="22" height="5" rx="2.5" fill="#0f172a" fillOpacity="0.8" />
        <rect x="42" y="26" width="16" height="4" rx="2" fill="#94a3b8" />
        {/* Route dots */}
        <circle cx="18" cy="48" r="3" fill="#0f766e" />
        <path d="M23 48H52" stroke="#14b8a6" strokeWidth="2" strokeDasharray="3 3" />
        <circle cx="57" cy="48" r="3.5" fill="#14b8a6" />
      </g>

      {/* Right Floating Card 2: BDT Settlement & Trust */}
      <g transform="translate(342, 152)">
        <rect width="76" height="66" rx="14" fill="#0f766e" />
        <rect x="0.8" y="0.8" width="74.4" height="64.4" rx="13.2" stroke="#ffffff" strokeOpacity="0.16" />
        <circle cx="24" cy="24" r="11" fill="#134e4a" stroke="#5eead4" strokeOpacity="0.5" />
        <text
          x="24"
          y="28.5"
          textAnchor="middle"
          fill="#99f6e4"
          fontFamily="system-ui, sans-serif"
          fontSize="13"
          fontWeight="700"
        >৳</text>
        <rect x="41" y="17" width="23" height="5" rx="2.5" fill="#ffffff" fillOpacity="0.92" />
        <rect x="41" y="26" width="16" height="4" rx="2" fill="#99f6e4" fillOpacity="0.85" />
        <rect x="13" y="44" width="50" height="8" rx="4" fill="#134e4a" />
        <rect x="13" y="44" width="36" height="8" rx="4" fill="#5eead4" />
      </g>
    </svg>
  );
}
