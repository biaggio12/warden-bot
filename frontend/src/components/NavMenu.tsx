import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface Props {
  href: string;
  label: string;
  current: boolean;
  className: string;
  /** The views under this tab; `current` marks the open one. */
  items: { href: string; label: string; current: boolean }[];
  children: ReactNode;
}

const MENU_WIDTH = 176;

/**
 * A tab that unfolds the views under it on hover or keyboard focus. The tab itself is a link
 * to the first view; on a touch screen, where nothing hovers, the first tap unfolds the list.
 */
export default function NavMenu({ href, label, current, className, items, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  /** The pointer pressed on the tab, until its click: tells a tap from a mouse click and from keyboard focus. */
  const pressed = useRef<string | null>(null);
  // The tab row scrolls sideways on phones, which would clip a menu placed inside it: it is
  // positioned on the screen instead.
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  function open() {
    const box = root.current!.getBoundingClientRect();
    setPlace({ left: Math.max(0, Math.min(box.left, window.innerWidth - MENU_WIDTH - 8)), top: box.bottom });
  }
  const close = () => setPlace(null);
  const isOpen = place !== null;

  useEffect(() => {
    if (!isOpen) return;
    const onPress = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', onPress);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPress);
      window.removeEventListener('resize', close);
    };
  }, [isOpen]);

  return (
    <div
      ref={root}
      className="flex flex-1 sm:flex-none"
      onPointerEnter={(e) => e.pointerType !== 'touch' && open()}
      onPointerLeave={(e) => e.pointerType !== 'touch' && close()}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}
      onKeyDown={(e) => e.key === 'Escape' && close()}
    >
      <a
        href={href}
        aria-label={label}
        aria-current={current ? 'page' : undefined}
        aria-expanded={isOpen}
        className={className}
        onPointerDown={(e) => (pressed.current = e.pointerType)}
        onFocus={() => pressed.current === null && open()}
        onClick={(e) => {
          const tap = pressed.current === 'touch';
          pressed.current = null;
          if (tap && !isOpen) {
            e.preventDefault();
            open();
          } else {
            close();
          }
        }}
      >
        {children}
      </a>
      {place && (
        <ul
          aria-label={label}
          className="fixed z-(--z-sticky-nav) border-3 border-outline bg-paper-2"
          style={{ left: place.left, top: place.top, width: MENU_WIDTH }}
        >
          {items.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                aria-current={item.current ? 'page' : undefined}
                className={`flex min-h-11 items-center px-3 text-sm font-semibold hover:bg-paper-3 ${item.current ? 'text-accent-text' : 'text-ink'}`}
                onClick={close}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
