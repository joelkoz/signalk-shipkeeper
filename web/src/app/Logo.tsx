export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 0 128 128" width={size} height={size} aria-hidden>
      <rect width="128" height="128" rx="24" fill="#0b4f6c" />
      <g fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="64" cy="29" r="9" />
        <path d="M64 38v64M46 52h36M26 70c2 20 18 32 38 32s36-12 38-32M26 70l-8 10M26 70l11 7M102 70l8 10M102 70l-11 7" />
      </g>
    </svg>
  )
}
