export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-label="Wildan Face Attendance Logo"
    >
      <defs>
        <linearGradient id="wfa-bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#172554" />
          <stop offset="100%" stopColor="#0B1220" />
        </linearGradient>
        <linearGradient id="wfa-accent" x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#wfa-bg)" stroke="#38BDF8" strokeOpacity="0.45" strokeWidth="1.5" />
      <path d="M16 24V18a2 2 0 0 1 2-2h6M40 16h6a2 2 0 0 1 2 2v6M48 40v6a2 2 0 0 1-2 2h-6M24 48h-6a2 2 0 0 1-2-2v-6" stroke="url(#wfa-accent)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <ellipse cx="32" cy="31" rx="9.5" ry="11.5" stroke="#E2E8F0" strokeWidth="2" />
      <circle cx="28.3" cy="28.5" r="1.6" fill="#E2E8F0" />
      <circle cx="35.7" cy="28.5" r="1.6" fill="#E2E8F0" />
      <path d="M27.5 34.5c1.2 1.8 2.8 2.7 4.5 2.7s3.3-.9 4.5-2.7" stroke="#10B981" strokeWidth="2" strokeLinecap="round" />
      <line x1="18" y1="32" x2="46" y2="32" stroke="#38BDF8" strokeWidth="1.2" strokeDasharray="3 2" strokeOpacity="0.7" />
    </svg>
  );
}
