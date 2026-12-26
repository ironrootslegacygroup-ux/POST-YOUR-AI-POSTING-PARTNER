/**
 * PostLogo — Brand emblem for POST.
 *
 * Renders the final Post logo image from /post-logo.png.
 * Fully scalable via the `size` prop.
 */

interface PostLogoProps {
  size?: number;
  className?: string;
}

export function PostEmblem({ size = 40, className }: PostLogoProps) {
  return (
    <img
      src="/post-logo.png"
      alt="POST logo"
      width={size}
      height={size}
      className={className ? `rounded ${className}` : "rounded"}
      style={{ objectFit: "contain", borderRadius: "20%" }}
    />
  );
}

export default function PostLogo({ size = 40, className }: PostLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ""}`}>
      <PostEmblem size={size} />
      <span className="text-xl font-bold tracking-wide text-foreground">
        POST
      </span>
    </span>
  );
}
