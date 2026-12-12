/**
 * Material Symbols Rounded iconography (24x24 viewBox, `currentColor`) plus Material Design 3
 * Expressive signature geometry: morphing loading indicator, 12-sided scalloped hero emblem,
 * and tonal file-category tiles. All icons are `aria-hidden` because host buttons own the label.
 */

type Props = { className?: string };

const base = {
  className: 'icon',
  viewBox: '0 0 24 24',
  width: 20,
  height: 20,
  fill: 'currentColor',
  fillRule: 'evenodd',
  'aria-hidden': true,
  focusable: false,
} as const;

function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/**
 * M3 Expressive loading indicator shapes: every path uses an identical 16-segment closed cubic
 * Bezier grammar so Chromium interpolates `d: path(...)` smoothly across the full morph loop.
 */
export const M3_SHAPE_COOKIE8 =
  'M 12 2.4 C 13.21 2.4 13.79 5.49 14.56 5.81 C 15.34 6.13 17.94 4.36 18.79 5.21 C 19.64 6.06 17.87 8.66 18.19 9.44 C 18.51 10.21 21.6 10.79 21.6 12 C 21.6 13.21 18.51 13.79 18.19 14.56 C 17.87 15.34 19.64 17.94 18.79 18.79 C 17.94 19.64 15.34 17.87 14.56 18.19 C 13.79 18.51 13.21 21.6 12 21.6 C 10.79 21.6 10.21 18.51 9.44 18.19 C 8.66 17.87 6.06 19.64 5.21 18.79 C 4.36 17.94 6.13 15.34 5.81 14.56 C 5.49 13.79 2.4 13.21 2.4 12 C 2.4 10.79 5.49 10.21 5.81 9.44 C 6.13 8.66 4.36 6.06 5.21 5.21 C 6.06 4.36 8.66 6.13 9.44 5.81 C 10.21 5.49 10.79 2.4 12 2.4 Z';

export const M3_SHAPE_CLOVER4 =
  'M 12 2.4 C 13.24 2.4 14.56 4.01 14.93 4.93 C 15.3 5.85 15.51 7.45 16.03 7.97 C 16.55 8.49 18.15 8.7 19.07 9.07 C 19.99 9.44 21.6 10.76 21.6 12 C 21.6 13.24 19.99 14.56 19.07 14.93 C 18.15 15.3 16.55 15.51 16.03 16.03 C 15.51 16.55 15.3 18.15 14.93 19.07 C 14.56 19.99 13.24 21.6 12 21.6 C 10.76 21.6 9.44 19.99 9.07 19.07 C 8.7 18.15 8.49 16.55 7.97 16.03 C 7.45 15.51 5.85 15.3 4.93 14.93 C 4.01 14.56 2.4 13.24 2.4 12 C 2.4 10.76 4.01 9.44 4.93 9.07 C 5.85 8.7 7.45 8.49 7.97 7.97 C 8.49 7.45 8.7 5.85 9.07 4.93 C 9.44 4.01 10.76 2.4 12 2.4 Z';

export const M3_SHAPE_SQUIRCLE =
  'M 12 3.5 C 13.1 3.5 14.31 3.48 15.48 3.6 C 16.65 3.71 18.1 4.08 19.01 4.99 C 19.92 5.9 20.29 7.35 20.4 8.52 C 20.52 9.69 20.5 10.9 20.5 12 C 20.5 13.1 20.52 14.31 20.4 15.48 C 20.29 16.65 19.92 18.1 19.01 19.01 C 18.1 19.92 16.65 20.29 15.48 20.4 C 14.31 20.52 13.1 20.5 12 20.5 C 10.9 20.5 9.69 20.52 8.52 20.4 C 7.35 20.29 5.9 19.92 4.99 19.01 C 4.08 18.1 3.71 16.65 3.6 15.48 C 3.48 14.31 3.5 13.1 3.5 12 C 3.5 10.9 3.48 9.69 3.6 8.52 C 3.71 7.35 4.08 5.9 4.99 4.99 C 5.9 4.08 7.35 3.71 8.52 3.6 C 9.69 3.48 10.9 3.5 12 3.5 Z';

export const M3_SHAPE_PILL_OVAL =
  'M 12 5.7 C 12.82 5.7 13.68 5.77 14.51 5.93 C 15.35 6.09 16.36 6.37 17.23 6.77 C 18.11 7.16 19.24 7.86 20 8.69 C 20.76 9.51 21.4 10.78 21.4 12 C 21.4 13.22 20.76 14.49 20 15.31 C 19.24 16.14 18.11 16.84 17.23 17.23 C 16.36 17.63 15.35 17.91 14.51 18.07 C 13.68 18.23 12.82 18.3 12 18.3 C 11.18 18.3 10.32 18.23 9.49 18.07 C 8.65 17.91 7.64 17.63 6.77 17.23 C 5.89 16.84 4.76 16.14 4 15.31 C 3.24 14.49 2.6 13.22 2.6 12 C 2.6 10.78 3.24 9.51 4 8.69 C 4.76 7.86 5.89 7.16 6.77 6.77 C 7.64 6.37 8.65 6.09 9.49 5.93 C 10.32 5.77 11.18 5.7 12 5.7 Z';

export const M3_SHAPE_DIAMOND =
  'M 12 2.9 C 13.14 2.9 14.31 3.74 15.18 4.32 C 16.05 4.9 16.93 5.65 17.64 6.36 C 18.35 7.07 19.1 7.95 19.68 8.82 C 20.26 9.69 21.1 10.86 21.1 12 C 21.1 13.14 20.26 14.31 19.68 15.18 C 19.1 16.05 18.35 16.93 17.64 17.64 C 16.93 18.35 16.05 19.1 15.18 19.68 C 14.31 20.26 13.14 21.1 12 21.1 C 10.86 21.1 9.69 20.26 8.82 19.68 C 7.95 19.1 7.07 18.35 6.36 17.64 C 5.65 16.93 4.9 16.05 4.32 15.18 C 3.74 14.31 2.9 13.14 2.9 12 C 2.9 10.86 3.74 9.69 4.32 8.82 C 4.9 7.95 5.65 7.07 6.36 6.36 C 7.07 5.65 7.95 4.9 8.82 4.32 C 9.69 3.74 10.86 2.9 12 2.9 Z';

/** Scalloped 12-lobe cookie badge used as the empty-state hero container */
const M3_HERO_COOKIE12 =
  'M 32 2.2 C 34.57 2.2 36.31 7.69 38.37 8.24 C 40.42 8.79 44.67 4.91 46.9 6.19 C 49.13 7.48 47.89 13.1 49.39 14.61 C 50.9 16.11 56.52 14.87 57.81 17.1 C 59.09 19.33 55.21 23.58 55.76 25.63 C 56.31 27.69 61.8 29.43 61.8 32 C 61.8 34.57 56.31 36.31 55.76 38.37 C 55.21 40.42 59.09 44.67 57.81 46.9 C 56.52 49.13 50.9 47.89 49.39 49.39 C 47.89 50.9 49.13 56.52 46.9 57.81 C 44.67 59.09 40.42 55.21 38.37 55.76 C 36.31 56.31 34.57 61.8 32 61.8 C 29.43 61.8 27.69 56.31 25.63 55.76 C 23.58 55.21 19.33 59.09 17.1 57.81 C 14.87 56.52 16.11 50.9 14.61 49.39 C 13.1 47.89 7.48 49.13 6.19 46.9 C 4.91 44.67 8.79 40.42 8.24 38.37 C 7.69 36.31 2.2 34.57 2.2 32 C 2.2 29.43 7.69 27.69 8.24 25.63 C 8.79 23.58 4.91 19.33 6.19 17.1 C 7.48 14.87 13.1 16.11 14.61 14.61 C 16.11 13.1 14.87 7.48 17.1 6.19 C 19.33 4.91 23.58 8.79 25.63 8.24 C 27.69 7.69 29.43 2.2 32 2.2 Z';

/** Material 3 Expressive Loading Indicator: rotates and morphs between expressive polygons */
export function M3LoadingIndicator({
  size = 18,
  contained = false,
  className,
}: {
  size?: number;
  contained?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx('m3-loader', contained && 'contained', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg className="m3-loader-svg" viewBox="0 0 24 24">
        <path className="m3-loader-shape" d={M3_SHAPE_COOKIE8} fill="currentColor" />
      </svg>
    </span>
  );
}

/** Material Symbols Rounded: chevron_right (points right; rotates 90 deg when open) */
export function IconChevron({ open, className }: { open?: boolean; className?: string }) {
  return (
    <svg {...base} className={cx('icon chevron', open && 'open', className)}>
      <path d="M9.29 6.71a1 1 0 0 0 0 1.41L13.17 12l-3.88 3.88a1 1 0 1 0 1.42 1.41l4.59-4.59a1 1 0 0 0 0-1.41L10.71 6.7a1 1 0 0 0-1.42.01Z" />
    </svg>
  );
}

/** Material Symbols Rounded: format_quote */
export function IconQuote({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M7.17 17c.51 0 .98-.29 1.2-.74l1.42-2.84c.14-.28.21-.58.21-.89V8c0-.55-.45-1-1-1H5c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1h2l-1.03 2.06c-.45.89.2 1.94 1.2 1.94Zm10 0c.51 0 .98-.29 1.2-.74l1.42-2.84c.14-.28.21-.58.21-.89V8c0-.55-.45-1-1-1h-4c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1h2l-1.03 2.06c-.45.89.2 1.94 1.2 1.94Z" />
    </svg>
  );
}

/** Opening double quote in Material Symbols Rounded proportions (rotated 180 deg into 66 orientation) */
export function IconQuoteMark({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width={20} height={20} fill="currentColor" aria-hidden="true" focusable={false}>
      <g transform="rotate(180 12 12)">
        <path d="M7.17 17c.51 0 .98-.29 1.2-.74l1.42-2.84c.14-.28.21-.58.21-.89V8c0-.55-.45-1-1-1H5c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1h2l-1.03 2.06c-.45.89.2 1.94 1.2 1.94Zm10 0c.51 0 .98-.29 1.2-.74l1.42-2.84c.14-.28.21-.58.21-.89V8c0-.55-.45-1-1-1h-4c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1h2l-1.03 2.06c-.45.89.2 1.94 1.2 1.94Z" />
      </g>
    </svg>
  );
}

/** Material Symbols Rounded: arrow_upward */
export function IconSend({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M11 19V7.83l-4.88 4.88a1 1 0 0 1-1.41-1.42l6.59-6.59a1 1 0 0 1 1.41 0l6.59 6.59a1 1 0 0 1-1.41 1.42L13 7.83V19a1 1 0 1 1-2 0Z" />
    </svg>
  );
}

/** Material Symbols Rounded: open_in_full / close_fullscreen */
export function IconExpand({ expanded }: { expanded: boolean }) {
  return (
    <svg {...base} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={expanded ? 'M20 4l-6 6M14 4v6h6M4 20l6-6M10 20v-6H4' : 'M14 4h6v6M20 4l-6.5 6.5M10 20H4v-6M4 20l6.5-6.5'} />
    </svg>
  );
}

/** Material Symbols Rounded: stop */
export function IconStop({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <rect x="6" y="6" width="12" height="12" rx="3" />
    </svg>
  );
}

/** Material Symbols Rounded: content_copy */
export function IconCopy({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M16 1H6a2 2 0 0 0-2 2v12a1 1 0 1 0 2 0V3h10a1 1 0 1 0 0-2Zm3 4H10a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Zm0 16h-9V7h9v14Z" />
    </svg>
  );
}

/** Material Symbols Rounded: edit */
export function IconEdit({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M4 20h3.62c.26 0 .52-.11.71-.29l10.6-10.6a1 1 0 0 0 0-1.41l-2.63-2.63a1 1 0 0 0-1.41 0L4.29 15.67c-.19.19-.29.45-.29.71V20Zm2-3.17 8.98-8.98 1.17 1.17L7.17 18H6v-1.17ZM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.35 1.35 3.75 3.75 1.35-1.35Z" />
    </svg>
  );
}

/** Material Symbols Rounded: chat_bubble (outlined default, filled when Chat tab is active) */
export function IconChat({ filled = false, className }: Props & { filled?: boolean }) {
  return (
    <svg {...base} className={cx('icon', className)}>
      {filled ? (
        <path d="M20 2H4a2 2 0 0 0-2 2v16.59a.5.5 0 0 0 .85.35L6 18h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2Z" />
      ) : (
        <path d="M20 2H4a2 2 0 0 0-2 2v16.59a.5.5 0 0 0 .85.35L6 18h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2Zm0 14H5.17L4 17.17V4h16v12Z" />
      )}
    </svg>
  );
}

/** Material Symbols Rounded: arrow_back */
export function IconArrowBack({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M19 11H7.83l4.88-4.88a1 1 0 1 0-1.42-1.41l-6.59 6.59a1 1 0 0 0 0 1.41l6.59 6.59a1 1 0 1 0 1.42-1.41L7.83 13H19a1 1 0 1 0 0-2Z" />
    </svg>
  );
}

/** Material Symbols Rounded: edit_square */
export function IconNewChat({ className }: Props) {
  return (
    <svg
      {...base}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx('icon', className)}
    >
      <path d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
      <path d="M18.38 3.62a2.12 2.12 0 1 1 3 3L12.5 15.5 8.5 16.5l1-4 8.88-8.88Z" />
    </svg>
  );
}

/** Material Symbols Rounded: history (outlined default, filled schedule when active) */
export function IconHistory({ filled = false, className }: Props & { filled?: boolean }) {
  return (
    <svg {...base} className={cx('icon', className)}>
      {filled ? (
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm3.65 14.35a1 1 0 0 1-1.41 0l-2.94-2.94A1 1 0 0 1 11 12.7V7a1 1 0 1 1 2 0v5.29l2.65 2.65c.39.39.39 1.02 0 1.41Z" />
      ) : (
        <path d="M13 3a9 9 0 0 0-9 9H2.21a.5.5 0 0 0-.35.85l2.79 2.8a.5.5 0 0 0 .7 0l2.8-2.8a.5.5 0 0 0-.36-.85H6a7 7 0 1 1 2.05 4.95 1 1 0 0 0-1.41 1.41A9 9 0 1 0 13 3Zm-1 5a1 1 0 0 0-1 1v3.69l3.2 1.9a1 1 0 1 0 1.02-1.72L13 11.54V9a1 1 0 0 0-1-1Z" />
      )}
    </svg>
  );
}

/** Material Symbols Rounded: settings (outlined default, filled when panel is open) */
export function IconSettings({ filled = false, className }: Props & { filled?: boolean }) {
  if (filled) {
    return (
      <svg {...base} className={cx('icon', className)}>
        <path d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65a.5.5 0 0 0 .12-.64l-2-3.46a.5.5 0 0 0-.61-.22l-2.49 1a7.3 7.3 0 0 0-1.69-.98l-.38-2.65A.49.49 0 0 0 14 2h-4a.49.49 0 0 0-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1a.49.49 0 0 0-.61.22l-2 3.46a.49.49 0 0 0 .12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65a.5.5 0 0 0-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46a.5.5 0 0 0-.12-.64l-2.11-1.65ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z" />
      </svg>
    );
  }
  return (
    <svg
      {...base}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx('icon', className)}
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Material Symbols Rounded: refresh */
export function IconReload({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.75 10.02 1 1 0 1 0-1.94-.5A6 6 0 1 1 16.22 7.78l-2.01 2.01a.5.5 0 0 0 .35.85h4.94a.5.5 0 0 0 .5-.5V5.2a.5.5 0 0 0-.85-.35l-1.5 1.5Z" />
    </svg>
  );
}

/** Material Symbols Rounded: arrow_downward */
export function IconArrowDown({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M13 5v11.17l4.88-4.88a1 1 0 1 1 1.41 1.42l-6.59 6.59a1 1 0 0 1-1.41 0l-6.59-6.59a1 1 0 0 1 1.41-1.42L11 16.17V5a1 1 0 1 1 2 0Z" />
    </svg>
  );
}

/** Material Symbols Rounded: check */
export function IconCheck({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M9.55 17.6a1 1 0 0 1-.71-.29l-4.25-4.24a1 1 0 1 1 1.42-1.42l3.54 3.54 8.44-8.44a1 1 0 1 1 1.42 1.42l-9.15 9.14a1 1 0 0 1-.71.29Z" />
    </svg>
  );
}

/** Material Symbols Rounded: add */
export function IconPlus({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M11 13H6a1 1 0 1 1 0-2h5V6a1 1 0 1 1 2 0v5h5a1 1 0 1 1 0 2h-5v5a1 1 0 1 1-2 0v-5Z" />
    </svg>
  );
}

/** Material Symbols Rounded: close */
export function IconClose({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59 7.11 5.7A1 1 0 1 0 5.7 7.11L10.59 12 5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4Z" />
    </svg>
  );
}

/** Material Symbols Rounded: download */
export function IconDownload({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M16.59 9H15V4a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5H7.41a1 1 0 0 0-.71 1.71l4.59 4.59a1 1 0 0 0 1.41 0l4.59-4.59a1 1 0 0 0-.7-1.71ZM5 19a1 1 0 0 0 1 1h12a1 1 0 1 0 0-2H6a1 1 0 0 0-1 1Z" />
    </svg>
  );
}

/** Material Symbols Rounded: delete */
export function IconDelete({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M7 21a2 2 0 0 1-2-2V7H4a1 1 0 1 1 0-2h4l.71-.71A1 1 0 0 1 9.41 4h5.18a1 1 0 0 1 .7.29L16 5h4a1 1 0 1 1 0 2h-1v12a2 2 0 0 1-2 2H7Zm0-2h10V7H7v12Zm3-2a1 1 0 0 0 1-1v-6a1 1 0 1 0-2 0v6a1 1 0 0 0 1 1Zm4 0a1 1 0 0 0 1-1v-6a1 1 0 1 0-2 0v6a1 1 0 0 0 1 1Z" />
    </svg>
  );
}

/** Material Symbols Rounded: auto_awesome */
export function IconSparkle({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="m19 9 1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9Zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5ZM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15Z" />
    </svg>
  );
}

/** Material Symbols Rounded: article (web document badge) */
export function IconWeb({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Zm-3 14H8a1 1 0 1 1 0-2h8a1 1 0 1 1 0 2Zm0-4H8a1 1 0 1 1 0-2h8a1 1 0 1 1 0 2Zm0-4H8a1 1 0 1 1 0-2h8a1 1 0 1 1 0 2Z" />
    </svg>
  );
}

/** Material Symbols Rounded: picture_as_pdf */
export function IconPdf({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M20 2H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2Zm-8.5 7.5a1.5 1.5 0 0 1-1.5 1.5H9v1.5a.75.75 0 0 1-1.5 0V8a.75.75 0 0 1 .75-.75H10a1.5 1.5 0 0 1 1.5 1.5v.75Zm4.5 1.75A1.75 1.75 0 0 1 14.25 13H12.5a.75.75 0 0 1-.75-.75V8a.75.75 0 0 1 .75-.75h1.75A1.75 1.75 0 0 1 16 9v2.25Zm4-2.5H18.5v1H19.75a.75.75 0 0 1 0 1.5H18.5v1.25a.75.75 0 0 1-1.5 0V8a.75.75 0 0 1 .75-.75H20a.75.75 0 0 1 0 1.5ZM4 6a1 1 0 0 0-1 1v12a2 2 0 0 0 2 2h12a1 1 0 1 0 0-2H5V7a1 1 0 0 0-1-1Zm5.25 2.75H9v.75h.25a.25.25 0 0 0 .25-.25V9a.25.25 0 0 0-.25-.25Zm4.75 0h-.75v2.75H14a.25.25 0 0 0 .25-.25V9a.25.25 0 0 0-.25-.25Z" />
    </svg>
  );
}

/** Material Symbols Rounded: open_in_new */
export function IconOpenInNew({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M19 19H5V5h6a1 1 0 1 0 0-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a1 1 0 1 0-2 0v6ZM14 4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 1 1-2 0V6.41l-9.12 9.12a1 1 0 0 1-1.41-1.41L17.59 5H15a1 1 0 0 1-1-1Z" />
    </svg>
  );
}

/** Material Symbols Rounded: check_circle */
export function IconCheckCircle({ className }: Props) {
  return (
    <svg {...base} className={cx('icon', className)}>
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm-1.29 14.29a1 1 0 0 1-1.42 0l-3.29-3.3a1 1 0 1 1 1.42-1.41l2.58 2.58 5.88-5.88a1 1 0 1 1 1.41 1.41l-6.58 6.6Z" />
    </svg>
  );
}

/** Material Symbols Rounded: error (aligned to a 16x16 grid for crisp small-size rendering) */
export function IconError({ className }: Props) {
  return (
    <svg {...base} viewBox="0 0 16 16" width={16} height={16} className={cx('icon', className)}>
      <path d="M8 1a7 7 0 1 0 0 14A7 7 0 1 0 8 1Zm0 3a1 1 0 0 0-1 1v3a1 1 0 0 0 2 0V5a1 1 0 0 0-1-1Zm0 6.1a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2Z" />
    </svg>
  );
}

/** Exclamation mark glyph on an integer 16x16 grid for crisp rendering inside circular badges */
export function IconExclamation({ className }: Props) {
  return (
    <svg {...base} viewBox="0 0 16 16" width={16} height={16} className={cx('icon', className)}>
      <rect x="7" y="3" width="2" height="6.5" rx="1" />
      <circle cx="8" cy="12" r="1.25" />
    </svg>
  );
}

/** Material 3 Expressive 12-sided scalloped cookie hero emblem for the empty state */
export function M3HeroEmblem({ ready }: { ready: boolean }) {
  return (
    <div className={cx('hero-emblem', ready && 'ready')} aria-hidden="true">
      <svg className="hero-cookie" viewBox="0 0 64 64" width={60} height={60}>
        <path d={M3_HERO_COOKIE12} fill="currentColor" />
      </svg>
      <span className="hero-emblem-icon">{ready ? <IconSparkle /> : <IconWeb />}</span>
    </div>
  );
}

const FILE_ICON_KINDS: Record<string, string> = {
  md: 'markdown', markdown: 'markdown',
  html: 'html', htm: 'html', xml: 'html',
  css: 'style',
  json: 'json',
  csv: 'table', tsv: 'table', sql: 'table',
  yaml: 'config', yml: 'config', toml: 'config', ini: 'config',
  js: 'code', mjs: 'code', jsx: 'code', ts: 'code', tsx: 'code', py: 'code',
  rs: 'code', go: 'code', java: 'code', c: 'code', cpp: 'code', h: 'code',
};

const ATT_FORMAT_KINDS: Record<string, string> = {
  pdf: 'pdf', docx: 'text', xlsx: 'table', pptx: 'slide', image: 'image', file: 'text',
};

function FileCategoryGlyph({ kind }: { kind: string }) {
  if (kind === 'pdf') return <IconPdf />;
  if (kind === 'code' || kind === 'html' || kind === 'style') {
    return (
      <svg {...base}>
        <path d="M8.7 16.6a1 1 0 0 1-1.41 0l-3.9-3.9a1 1 0 0 1 0-1.41l3.9-3.9a1 1 0 1 1 1.41 1.42L5.51 12l3.19 3.19a1 1 0 0 1 0 1.41Zm6.6 0a1 1 0 0 1 0-1.41L18.49 12l-3.19-3.19a1 1 0 0 1 1.41-1.42l3.9 3.9a1 1 0 0 1 0 1.41l-3.9 3.9a1 1 0 0 1-1.41 0Zm-4.15 2.34a1 1 0 0 1-.68-1.24l2.9-10.2a1 1 0 1 1 1.92.54l-2.9 10.2a1 1 0 0 1-1.24.7Z" />
      </svg>
    );
  }
  if (kind === 'json') {
    return (
      <svg {...base}>
        <path d="M5 3h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 1.5 1.5h.5v3h-.5A1.5 1.5 0 0 0 9 15v4a2 2 0 0 1-2 2H5v-2h2v-4a3 3 0 0 1 1.2-2.4A3 3 0 0 1 7 10.2V5H5V3Zm14 0h-2a2 2 0 0 0-2 2v4a1.5 1.5 0 0 1-1.5 1.5H13v3h.5A1.5 1.5 0 0 1 15 15v4a2 2 0 0 0 2 2h2v-2h-2v-4a3 3 0 0 0-1.2-2.4A3 3 0 0 0 17 10.2V5h2V3Z" />
      </svg>
    );
  }
  if (kind === 'table') {
    return (
      <svg {...base}>
        <path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2ZM4 8h16v2H4V8Zm0 4h5v6H4v-6Zm7 0h9v6h-9v-6Z" />
      </svg>
    );
  }
  if (kind === 'config') {
    return (
      <svg {...base}>
        <path d="M4 17a1 1 0 1 0 0 2h5a1 1 0 1 0 0-2H4Zm0-6a1 1 0 1 0 0 2h9a1 1 0 1 0 0-2H4Zm9 6a1 1 0 1 0 0 2h7a1 1 0 1 0 0-2h-7ZM17 11a1 1 0 1 0 0 2h3a1 1 0 1 0 0-2h-3ZM4 5a1 1 0 1 0 0 2h3a1 1 0 1 0 0-2H4Zm7 0a1 1 0 1 0 0 2h9a1 1 0 1 0 0-2h-9Zm-2 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm6-6a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
      </svg>
    );
  }
  if (kind === 'slide') {
    return (
      <svg {...base}>
        <path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm-9.22 11.4a.75.75 0 0 1-1.15-.63V9.23a.75.75 0 0 1 1.15-.63l4.38 2.77a.75.75 0 0 1 0 1.26l-4.38 2.77Z" />
      </svg>
    );
  }
  if (kind === 'image') {
    return (
      <svg {...base}>
        <path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Zm-9.5 6.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3ZM6 17l3.2-4.1c.38-.49 1.11-.51 1.52-.04L12.6 15l2.5-3.2c.4-.51 1.17-.51 1.57 0L19 15.2V17H6Z" />
      </svg>
    );
  }
  if (kind === 'markdown') {
    return <IconWeb />;
  }
  return (
    <svg {...base}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm2 16H8a1 1 0 1 1 0-2h8a1 1 0 1 1 0 2Zm0-4H8a1 1 0 1 1 0-2h8a1 1 0 1 1 0 2Zm-3-5V3.5L18.5 9H13Z" />
    </svg>
  );
}

/** M3 Expressive tonal icon tile for generated artifact cards */
export function IconArtifactFile({ extension }: { extension: string }) {
  const kind = FILE_ICON_KINDS[extension.toLowerCase()] ?? 'text';
  return (
    <span className="artifact-tile" data-kind={kind} aria-hidden="true">
      <FileCategoryGlyph kind={kind} />
    </span>
  );
}

/** M3 Expressive tonal icon tile for attached files */
export function IconAttachmentFile({ format, name }: { format: string; name: string }) {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const kind = format === 'text'
    ? (FILE_ICON_KINDS[ext] ?? 'text')
    : (ATT_FORMAT_KINDS[format] ?? 'text');
  return (
    <span className="att-tile" data-format={format} aria-hidden="true">
      <FileCategoryGlyph kind={kind} />
    </span>
  );
}
