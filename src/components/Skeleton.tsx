import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react';
import './skeleton.css';

type Length = number | string;
export type SkeletonProps = Omit<ComponentPropsWithRef<'span'>, 'children'> & {
  width?: Length;
  height?: Length;
  radius?: Length;
  /** Wrap a short bar in a line-height box to preserve the eventual text row height. */
  line?: boolean | Length;
};

export function Skeleton({ width = '100%', height = 12, radius, line, className, style, ...rest }: SkeletonProps) {
  const bar = (
    <span
      {...(line ? {} : rest)}
      className={['ui-skeleton', line ? undefined : className].filter(Boolean).join(' ')}
      style={{ width, height, borderRadius: radius, ...(line ? undefined : style) }}
      aria-hidden="true"
    />
  );
  if (!line) return bar;
  return (
    <span
      {...rest}
      className={['ui-skeleton-line', className].filter(Boolean).join(' ')}
      style={{ height: line === true ? '1lh' : line, ...style } as CSSProperties}
      aria-hidden="true"
    >
      {bar}
    </span>
  );
}

export type LoadingProps = Omit<ComponentPropsWithRef<'div'>, 'role' | 'aria-label'> & {
  label?: string;
  children?: ReactNode;
};

/** Accessible busy region to wrap a matching skeleton layout. */
export function Loading({ label = 'Loading', className, children, ...rest }: LoadingProps) {
  return <div {...rest} className={['ui-skeleton-loading', className].filter(Boolean).join(' ')} role="status" aria-busy="true" aria-label={label}>{children}</div>;
}
