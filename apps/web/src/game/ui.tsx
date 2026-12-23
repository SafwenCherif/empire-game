import { useLayoutEffect, useRef, useId, type ReactNode } from 'react';

/** The small set of parts every panel is built from. */

export const count = (value: number): string =>
  Math.round(value).toLocaleString('en');
export const signed = (value: number): string =>
  `${value >= 0 ? '+' : '−'}${count(Math.abs(value))}`;
export const percent = (value: number): string => `${Math.round(value)}%`;
/** A chance is never certain, however strong an army looks. */
export const chance = (share: number): string =>
  share > 0.97 ? 'over 97%' : share < 0.03 ? 'under 3%' : percent(share * 100);
export const plural = (value: number, one: string, many = `${one}s`): string =>
  `${count(value)} ${Math.round(value) === 1 ? one : many}`;

const ICONS = {
  gold: 'M12 3c5 0 9 1.600 9 3.700S17 10.400 12 10.400 3 8.800 3 6.700 7 3 12 3zM3 9c1.500 1.800 5 2.800 9 2.800S19.500 10.800 21 9v3.300c0 2-4 3.700-9 3.700s-9-1.700-9-3.700zM3 14.600c1.500 1.800 5 2.800 9 2.800s7.500-1 9-2.800v2.700c0 2.100-4 3.700-9 3.700s-9-1.600-9-3.700z',
  income:
    'M4 19h16v2H4zM5 15l5-6 4 3 5-7 1.600 1.200L14.400 15 10.200 11.800 6.500 16.200z',
  people:
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4 0-7 2-7 5v2h14v-2c0-3-3-5-7-5zm8-2a3 3 0 1 0-1.500-5.600A6 6 0 0 1 15 10c.6.6 1.300 1 2 1zm.5 2c-.4 0-.9 0-1.300.100C17.300 14.300 18 16 18 18v2h4v-2c0-2.800-2-5-4.500-5z',
  soldiers:
    'M4 3h9v8c0 4.500-3 7-4.500 8C7 18 4 15.500 4 11zM18 2l2.200 4H19v15h-2V6h-1.200z',
  cannons:
    'M2 9l14-4 1.200 4.200L9.500 11.500A5 5 0 1 1 4 13.200zM8 13.500a2.500 2.500 0 1 0 .01 0zM19 4l3 1-1 3-2.500-.6z',
  food: 'M11 22V11C7 11 5 8.500 5 5c3.500 0 6 1.500 7 4 1-2.500 3.500-4 7-4 0 3.500-2 6-6 6v2c4 0 6 2 6 5-3 0-5-1-6-3v7z',
  mood: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM8.500 8.500a1.500 1.500 0 1 1 0 3 1.500 1.500 0 0 1 0-3zm7 0a1.500 1.500 0 1 1 0 3 1.500 1.500 0 0 1 0-3zM7 14h10c-.6 2.600-2.600 4-5 4s-4.400-1.400-5-4z',
  power: 'M3 7l4.500 4L12 4l4.500 7L21 7l-2 11H5zM5 20h14v2H5z',
  powder:
    'M8 2h8v3h-1v2c3 1 5 4 5 7.500C20 19 16.500 22 12 22s-8-3-8-7.500C4 11 6 8 9 7V5H8zM7 14v2h10v-2z',
  equipment:
    'M12 2l8 3v6c0 5-3.500 9-8 11-4.500-2-8-6-8-11V5zm0 3L7 6.800V11c0 3.600 2 6.500 5 8.200z',
  castle: 'M3 3h3v3h3V3h3v3h3V3h3v3h3V3v18h-7v-5a2 2 0 0 0-4 0v5H3z',
  city: 'M3 21V9l5-3v4l5-3v4l8-4v14zM6 14v2h2v-2zm5 0v2h2v-2zm5 0v2h2v-2z',
  port: 'M12 2a3 3 0 0 0-1 5.800V10H8v2h3v7.900A7 7 0 0 1 5 14l2 .5-3-4.500-2 5 2-.7A10 10 0 0 0 12 22a10 10 0 0 0 8-7.700l2 .7-2-5-3 4.500 2-.5a7 7 0 0 1-6 5.900V12h3v-2h-3V7.800A3 3 0 0 0 12 2z',
  war: 'M4 3l9 9-2 2-8-9zM20 3l1 2-13 14 1.500 1.500-1.400 1.400-2-2L3.500 22 2 20.500l2.600-2.600-2-2L4 14.500 5.500 16zM15 14l2 2 1.500-1.500 1.400 1.400-2 2L20.500 20.500 19 22l-2.600-2.600-2 2-1.400-1.400L14.500 18.500l-1.500-1.500z',
  peace:
    'M21 4c-5 0-8 2-9.500 5L4 6c0 4 2 7 5 8l-6 4c2 1 5 1 7 0l1 4c6-1 9-5 9-11 0-2 .3-4 1-7z',
  date: 'M7 2h2v3h6V2h2v3h4v16H3V5h4zM5 10v9h14v-9z',
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" className="g-icon" aria-hidden="true">
      <path d={ICONS[name]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

export function Swatch({ color }: { color: string }) {
  return <i className="g-swatch" style={{ background: color }} />;
}

/** A label, a value and, if needed, a note on what the number means. */
export function Row({
  label,
  children,
  hint,
  tone,
}: {
  label: ReactNode;
  children: ReactNode;
  hint?: string;
  tone?: 'good' | 'bad' | 'dim';
}) {
  return (
    <div className="g-row" title={hint}>
      <span>{label}</span>
      <b className={tone ? `g-${tone}` : undefined}>{children}</b>
    </div>
  );
}

export function Figure({
  icon,
  label,
  value,
  note,
  tone,
  hint,
}: {
  icon?: IconName;
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: 'good' | 'bad';
  hint?: string;
}) {
  return (
    <div className="g-figure" title={hint}>
      <span>
        {icon ? <Icon name={icon} /> : null}
        {label}
      </span>
      <b className={tone ? `g-${tone}` : undefined}>{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

export function Meter({
  value,
  max = 100,
  tone = 'mint',
  label,
}: {
  value: number;
  max?: number;
  tone?: 'mint' | 'gold' | 'red' | 'blue' | 'cream' | 'auto';
  label?: string;
}) {
  const share = Math.max(0, Math.min(1, value / Math.max(1e-9, max)));
  const color =
    tone === 'auto'
      ? share < 0.4
        ? 'red'
        : share < 0.6
          ? 'gold'
          : 'mint'
      : tone;
  return (
    <div
      className={`g-meter g-meter-${color}`}
      role="img"
      aria-label={label ?? `${Math.round(share * 100)}%`}
    >
      <i style={{ width: `${share * 100}%` }} />
    </div>
  );
}

export function Slider({
  label,
  value,
  min = 0,
  max,
  step = 1,
  display,
  note,
  disabled,
  onChange,
}: {
  label: ReactNode;
  value: number;
  min?: number;
  max: number;
  step?: number;
  display?: ReactNode;
  note?: ReactNode;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const top = Math.max(min, max);
  const share = top > min ? ((value - min) / (top - min)) * 100 : 0;
  return (
    <label className="g-slider">
      <span>
        {label}
        <b>{display ?? count(value)}</b>
      </span>
      <input
        type="range"
        min={min}
        max={top}
        step={step}
        value={Math.min(value, top)}
        disabled={disabled || top <= min}
        style={{ '--fill': `${share}%` } as React.CSSProperties}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
      {note ? <small>{note}</small> : null}
    </label>
  );
}

/**
 * How many out of so many: a slider, a number to type, and quick shares. Used
 * wherever soldiers, cannons or supplies change places.
 */
export function Amount({
  label,
  value,
  max,
  step = 1,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const set = (next: number): void =>
    onChange(Math.max(0, Math.min(max, Math.floor(next) || 0)));
  const share = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="g-amount">
      <span>{label}</span>
      <input
        type="range"
        aria-label={label}
        min={0}
        max={max}
        step={step}
        value={value}
        disabled={disabled || max <= 0}
        style={{ '--fill': `${share}%` } as React.CSSProperties}
        onChange={(event) => {
          const next = Number(event.currentTarget.value);
          // The last notch always means everybody.
          set(max - next < step ? max : next);
        }}
      />
      <input
        type="number"
        aria-label={`${label}, exact number`}
        min={0}
        max={max}
        value={value}
        disabled={disabled || max <= 0}
        onChange={(event) => set(Number(event.currentTarget.value))}
      />
      <em>of {count(max)}</em>
      <div role="group" aria-label={`Share of the ${label.toLowerCase()}`}>
        {[0, 25, 50, 75, 100].map((part) => (
          <button
            key={part}
            type="button"
            disabled={disabled || max <= 0}
            aria-pressed={value === Math.floor((max * part) / 100)}
            onClick={() => set((max * part) / 100)}
          >
            {part}%
          </button>
        ))}
      </div>
    </div>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="g-choice" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            title={option.hint}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A button that, when it cannot be used, says why right below itself. */
export function Order({
  children,
  onClick,
  blocked,
  main,
  danger,
  note,
}: {
  children: ReactNode;
  onClick: () => void;
  /** The reason it is not possible, or null when it is. */
  blocked?: string | null;
  main?: boolean;
  danger?: boolean;
  note?: ReactNode;
}) {
  return (
    <div className="g-order">
      <button
        type="button"
        className={`g-button${main ? ' g-main' : ''}${danger ? ' g-danger' : ''}`}
        disabled={!!blocked}
        onClick={onClick}
      >
        {children}
      </button>
      {blocked || note ? (
        <small className={blocked ? 'g-blocked' : undefined}>
          {blocked || note}
        </small>
      ) : null}
    </div>
  );
}

export function Modal({
  title,
  kicker,
  wide,
  onClose,
  children,
  footer,
}: {
  title: ReactNode;
  kicker?: ReactNode;
  wide?: boolean;
  /** Without it the question has to be answered. */
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const prior = document.activeElement;
    if (!dialog.contains(prior)) dialog.focus();
    return () => {
      if (prior instanceof HTMLElement && !dialog.contains(prior))
        prior.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className="g-veil">
      <section
        className={`g-modal${wide ? ' g-wide' : ''}`}
        role="dialog"
        tabIndex={-1}
        ref={ref}
        aria-labelledby={heading}
        aria-modal="true"
        onKeyDown={(event) => {
          if (event.key === 'Tab') {
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                'button:enabled,input:enabled,select:enabled,textarea:enabled,a[href],[tabindex="0"]',
              ),
            ).filter((el) => el.getClientRects().length);
            const first = buttons[0],
              last = buttons.at(-1);
            if (
              event.shiftKey &&
              (event.target === first || event.target === event.currentTarget)
            ) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && event.target === last) {
              event.preventDefault();
              first?.focus();
            }
          }
          if (event.key === 'Escape' && onClose) {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header>
          <div>
            {kicker ? <p>{kicker}</p> : null}
            <h2 id={heading}>{title}</h2>
          </div>
          {onClose ? (
            <button className="g-close" aria-label="Close" onClick={onClose}>
              ×
            </button>
          ) : null}
        </header>
        <div className="g-modal-body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </section>
    </div>
  );
}
