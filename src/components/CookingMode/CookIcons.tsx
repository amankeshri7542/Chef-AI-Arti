// Two glyphs the editorial Icon set doesn't have, drawn in the same
// 24-viewBox / 1.8 stroke language so they sit next to <Icon /> seamlessly.

export function PauseIcon({ size = 22, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
      <path d="M9 6v12M15 6v12" />
    </svg>
  );
}

export function ListIcon({ size = 22, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m4 7 1.5 1.5L8 6M4 13l1.5 1.5L8 12" />
      <path d="M11 7.5h9M11 13.5h9M11 19h9M5.8 19h.01" />
    </svg>
  );
}
