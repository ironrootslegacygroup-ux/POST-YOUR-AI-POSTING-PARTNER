/**
 * PostLogo — Programmatic SVG brand emblem for POST.
 *
 * Renders the geometric capital "P" constructed from stacked upward-pointing
 * arrows with a deep violet → cyan gradient. No image upload required.
 * Fully scalable via the `size` prop.
 */

interface PostLogoProps {
  size?: number;
  className?: string;
}

export function PostEmblem({ size = 40, className }: PostLogoProps) {
  const id = `post-grad-${size}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="POST logo"
    >
      <defs>
        <linearGradient id={id} x1="20" y1="40" x2="20" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4C1D95" />
          <stop offset="40%" stopColor="#7C3AED" />
          <stop offset="100%" stopColor="#22D3EE" />
        </linearGradient>
      </defs>
      {/* Stem of the P — vertical bar */}
      <rect x="7" y="4" width="5" height="32" rx="2" fill={`url(#${id})`} />
      {/* Arrow stack forming the bowl of the P — 4 stacked upward arrows */}
      {/* Arrow 1 (bottom) */}
      <polygon points="12,28 12,24 22,24 22,20 28,26 22,32 22,28" fill={`url(#${id})`} />
      {/* Arrow 2 */}
      <polygon points="12,22 12,18 22,18 22,14 28,20 22,26 22,22" fill={`url(#${id})`} opacity="0.85" />
      {/* Arrow 3 */}
      <polygon points="12,16 12,12 22,12 22,8 28,14 22,20 22,16" fill={`url(#${id})`} opacity="0.7" />
      {/* Arrow 4 (top — lightest, cyan tip) */}
      <polygon points="12,10 12,6 22,6 22,2 28,8 22,14 22,10" fill={`url(#${id})`} opacity="0.55" />
    </svg>
  );
}

/** Full wordmark: emblem + "POST" text + optional tagline */
export function PostWordmark({
  size = 40,
  showTagline = false,
  className,
}: PostLogoProps & { showTagline?: boolean }) {
  return (
    <div className={`flex flex-col items-start gap-0 ${className ?? ""}`}>
      <div className="flex items-center gap-3">
        <PostEmblem size={size} />
        <span
          className="font-heading font-bold tracking-tight text-foreground"
          style={{ fontSize: size * 0.6, lineHeight: 1 }}
        >
          POST
        </span>
      </div>
      {showTagline && (
        <span
          className="text-muted-foreground font-medium tracking-wide"
          style={{ fontSize: size * 0.27, marginLeft: size + 12 }}
        >
          Your AI Posting Partner
        </span>
      )}
    </div>
  );
}

export default PostEmblem;
