interface ManobshetuLogoProps {
  className?: string;
}

/**
 * Vector emblem faithful to the Manobshetu (মানবসেতু) brand mark,
 * styled directly in the website's forest green (#2F5241), soft sage (#B8D0BF),
 * warm gold (#C8A96E), and crisp warm ivory (#FAF8F4) theme palette.
 */
export function ManobshetuLogo({ className = 'w-9 h-9' }: ManobshetuLogoProps) {
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="100" height="100" rx="22" fill="#2F5241" />
      <rect x="1.5" y="1.5" width="97" height="97" rx="20.5" stroke="#244032" strokeWidth="3" />

      {/* Outer soft-sage halo arc */}
      <path
        d="M36 53 C30 33 43 17 59 20 C67 21 73 26 76 32 C70 26 62 23 53 25 C41 28 36 40 40 52 Z"
        fill="#8FB39B"
      />
      {/* Lower soft-sage halo continuation */}
      <path
        d="M41 61 C45 68 53 71 60 69 C53 73 43 72 37 64 Z"
        fill="#8FB39B"
      />
      {/* Inner warm-gold crescent arc matching website accent */}
      <path
        d="M45 31 C56 23 71 29 73 43 C74 48 73 53 70 57 C71 45 64 34 52 33 C49 33 47 33 45 34 Z"
        fill="#C8A96E"
      />

      {/* Left figure (warm ivory) */}
      <circle cx="29" cy="40" r="5" fill="#FAF8F4" />
      <path
        d="M14 36 C20 46 26 51 28 59 C31 56 35 53 38 51 C33 46 23 44 14 36 Z"
        fill="#FAF8F4"
      />

      {/* Sweeping bridge arch: warm ivory outer lane */}
      <path
        d="M15 84 C27 60 45 48 61 48 C59 51 56 54 54 55 C42 56 30 67 23 84 Z"
        fill="#FAF8F4"
      />
      {/* Sweeping bridge arch: soft sage inner lane */}
      <path
        d="M25 84 C34 65 46 57 59 56 C58 58 57 60 56 61 C47 62 38 70 33 84 Z"
        fill="#B9CEBE"
      />

      {/* Right bridge pier (ivory + soft sage lanes) */}
      <path
        d="M68 68 C73 72 77 77 80 84 L73 84 C71 78 68 74 65 71 Z"
        fill="#FAF8F4"
      />
      <path
        d="M73 63 C79 68 84 75 87 84 L81 84 C78 76 74 70 69 66 Z"
        fill="#B9CEBE"
      />

      {/* Center arching figure (warm ivory) */}
      <circle cx="55" cy="36" r="5.3" fill="#FAF8F4" />
      <path
        d="M42 35 C49 45 58 49 60 60 C61 68 55 74 46 76 C59 77 69 68 68 56 C67 47 59 42 42 35 Z"
        fill="#FAF8F4"
      />

      {/* Right arching figure (soft sage) */}
      <circle cx="71" cy="39" r="5" fill="#B9CEBE" />
      <path
        d="M86 34 C81 45 73 48 69 57 C65 67 57 74 44 76 C58 81 74 74 78 58 C80 51 85 45 86 34 Z"
        fill="#B9CEBE"
      />
    </svg>
  );
}
