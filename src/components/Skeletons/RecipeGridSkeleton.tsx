interface RecipeGridSkeletonProps {
  /** Number of placeholder cards. Default 6. */
  count?: number;
  className?: string;
}

/**
 * 2-col shimmer grid shaped exactly like editorial <GridCard>: a 150px,
 * 18px-radius photo tile with the title and meta lines over its bottom edge.
 * Same grid as `.card-grid`, so results replace it without a layout jump.
 */
export default function RecipeGridSkeleton({ count = 6, className = '' }: RecipeGridSkeletonProps) {
  return (
    <div className={`card-grid ${className}`} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="skel-shine" style={{ position: 'relative', height: 150, borderRadius: 18 }}>
          <div style={{ position: 'absolute', left: 12, right: 12, bottom: 10 }}>
            <div style={{ width: '78%', height: 14, borderRadius: 6, background: 'color-mix(in srgb, var(--card) 70%, transparent)' }} />
            <div style={{ width: '42%', height: 10, marginTop: 7, borderRadius: 5, background: 'color-mix(in srgb, var(--card) 55%, transparent)' }} />
          </div>
        </div>
      ))}
    </div>
  );
}
