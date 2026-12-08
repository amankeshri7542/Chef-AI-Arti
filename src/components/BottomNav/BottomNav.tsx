'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { haptic } from '@/lib/haptics';
import Icon, { type IconName } from '@/components/editorial/Icon';

type NavItem = {
  href: string;
  icon: IconName;
  label: string;
  /** Accessible name — starts with the visible label so voice control matches. */
  aria: string;
  /** Fill for the active state (filled icon = "you are here"). */
  activeFill: (color: string) => string;
};

const ITEMS: NavItem[] = [
  { href: '/home', icon: 'home', label: 'Ghar', aria: 'Ghar', activeFill: (c) => c },
  { href: '/search', icon: 'search', label: 'Khoj', aria: 'Khoj — recipe dhoondhein', activeFill: () => 'none' },
  { href: '/fridge', icon: 'camera', label: 'Scan', aria: 'Scan — fridge ki photo', activeFill: () => 'color-mix(in srgb, var(--hero) 16%, transparent)' },
  { href: '/profile', icon: 'profile', label: 'Aap', aria: 'Aap — aapki profile', activeFill: (c) => c },
];

export default function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const activeIndex = ITEMS.findIndex((item) => pathname === item.href || pathname.startsWith(item.href + '/'));

  return (
    <nav
      aria-label="Mukhya navigation"
      className="fixed bottom-0 left-0 right-0 z-30 px-3 pb-[max(8px,env(safe-area-inset-bottom))] pt-2"
      style={{ background: 'linear-gradient(to top, var(--cream) 70%, color-mix(in srgb, var(--cream) 76%, transparent))' }}
    >
      <div
        className="relative mx-auto flex h-[66px] max-w-md items-stretch overflow-hidden rounded-[23px] border"
        style={{
          borderColor: 'color-mix(in srgb, var(--border) 86%, transparent)',
          background: 'color-mix(in srgb, var(--card) 94%, transparent)',
          boxShadow: '0 14px 38px rgba(73, 36, 16, 0.16), inset 0 1px 0 rgba(255,255,255,.8)',
          backdropFilter: 'blur(20px) saturate(1.22)',
          WebkitBackdropFilter: 'blur(20px) saturate(1.22)',
        }}
      >
        {activeIndex >= 0 && (
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-2 top-2 rounded-[17px] transition-[left,width] duration-300"
            style={{
              width: `calc(${100 / ITEMS.length}% - 8px)`,
              left: `calc(${(100 / ITEMS.length) * activeIndex}% + 4px)`,
              background: 'linear-gradient(145deg, var(--hero-lt), color-mix(in srgb, var(--hero-lt) 60%, white))',
              boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--hero) 12%, transparent), 0 5px 14px rgba(95,45,17,.05)',
              transitionTimingFunction: 'cubic-bezier(.22,1,.36,1)',
            }}
          />
        )}

        {ITEMS.map((item, index) => {
          const active = index === activeIndex;
          const color = active ? 'var(--hero-dk)' : 'var(--muted)';
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.aria}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                haptic('tap');
                if (!active) router.prefetch?.(item.href);
              }}
              className="relative z-10 flex flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl transition-transform active:scale-[.96]"
            >
              <span
                className="leading-none transition-transform duration-300"
                style={{
                  transform: active ? 'translateY(-1px) scale(1.08)' : 'scale(1)',
                  transitionTimingFunction: 'cubic-bezier(.22,1,.36,1)',
                }}
              >
                <Icon name={item.icon} size={23} color={color} sw={active ? 2 : 1.9} fill={active ? item.activeFill(color) : 'none'} />
              </span>
              <span className="text-[11px] font-semibold tracking-[-0.01em] transition-colors" style={{ color }}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
