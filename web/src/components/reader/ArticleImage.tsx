import { ImageOff, ZoomIn } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface LightboxImage {
  src: string;
  alt: string;
  caption: string | null;
}

interface ArticleImageProps {
  src: string;
  alt: string;
  caption?: string | null;
  width?: number;
  height?: number;
  insideLink?: boolean;
  onOpenLightbox?: (image: LightboxImage) => void;
}

export function ArticleImage({
  src,
  alt,
  caption = null,
  width,
  height,
  insideLink = false,
  onOpenLightbox,
}: ArticleImageProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");

  useEffect(() => {
    const el = imgRef.current;
    if (el?.complete) {
      setStatus(el.naturalWidth > 0 ? "loaded" : "error");
    }
  }, []);

  if (status === "error") {
    const label = alt.trim() || caption?.trim();
    if (!label) {
      return null;
    }
    return (
      <span className="article-image-fallback" role="img" aria-label={label}>
        <ImageOff size={15} />
        <span>Image unavailable: {label}</span>
      </span>
    );
  }

  const aspectStyle =
    width && height && status === "loading" ? { aspectRatio: `${width} / ${height}` } : undefined;

  const imgElement = (
    <img
      ref={imgRef}
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
      className={`article-img ${status === "loaded" ? "is-loaded" : "is-loading"}`}
      style={aspectStyle}
      onLoad={() => setStatus("loaded")}
      onError={() => setStatus("error")}
    />
  );

  if (insideLink || !onOpenLightbox) {
    return <span className="article-image-frame">{imgElement}</span>;
  }

  return (
    <button
      type="button"
      className="article-image-zoom-btn"
      aria-label={alt ? `View full image: ${alt}` : "View full image"}
      onClick={() => onOpenLightbox({ src, alt, caption })}
    >
      {imgElement}
      {status === "loaded" && (
        <span className="article-image-zoom-hint" aria-hidden="true">
          <ZoomIn size={14} />
        </span>
      )}
    </button>
  );
}
