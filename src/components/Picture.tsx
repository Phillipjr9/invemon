/**
 * Renders a WebP source with the original raster as the fallback, so browsers
 * without WebP support still get a valid image and nothing is ever blank.
 *
 * Two selection strategies:
 *  - With `sizes`: the browser picks by available width (correct for images
 *    that stretch, like a full-width photo card).
 *  - Without `sizes`: the largest width is treated as the 2x asset, which is
 *    right for fixed-size images such as the hero artwork.
 *
 * The caller keeps ownership of width/height/loading/alt so layout and
 * accessibility attributes are never guessed here.
 */
type Props = {
  /** Path stem without extension, e.g. `/assets/hero` for `/assets/hero-560.webp`. */
  name: string;
  /** Original raster used by the <img> fallback, e.g. `/assets/hero.png`. */
  fallback: string;
  /** Widths that exist as `${name}-${width}.webp`, ascending. */
  widths: number[];
  alt: string;
  width?: number;
  height?: number;
  className?: string;
  loading?: 'lazy' | 'eager';
  fetchPriority?: 'high' | 'low' | 'auto';
  /** Enables width-based selection; see the note above. */
  sizes?: string;
};

export default function Picture({
  name,
  fallback,
  widths,
  alt,
  width,
  height,
  className,
  loading,
  fetchPriority,
  sizes,
}: Props) {
  const sorted = [...widths].sort((a, b) => a - b);
  const largest = sorted[sorted.length - 1];

  const srcSet = sorted.length > 1
    ? sorted
        .map(w => (sizes ? `${name}-${w}.webp ${w}w` : `${name}-${w}.webp ${w >= largest ? 2 : 1}x`))
        .join(', ')
    : `${name}-${largest}.webp`;

  return (
    <picture>
      <source type="image/webp" srcSet={srcSet} sizes={sizes} />
      <img
        src={fallback}
        alt={alt}
        width={width}
        height={height}
        className={className}
        loading={loading}
        fetchPriority={fetchPriority}
      />
    </picture>
  );
}
