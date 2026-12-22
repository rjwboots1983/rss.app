import { X } from "lucide-react";
import { useEscapeKey } from "../../hooks/useEscapeKey.ts";
import type { LightboxImage } from "./ArticleImage.tsx";

interface ImageLightboxProps {
  image: LightboxImage;
  onClose: () => void;
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
  useEscapeKey(onClose);

  const description = image.caption || image.alt;

  return (
    <div
      className="lightbox-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <dialog open className="lightbox-dialog" aria-label={description || "Full-size image"}>
        <button
          type="button"
          className="lightbox-close-btn"
          aria-label="Close image viewer"
          onClick={onClose}
        >
          <X size={20} />
        </button>
        <img src={image.src} alt={image.alt} className="lightbox-img" />
        {description && <p className="lightbox-caption">{description}</p>}
      </dialog>
    </div>
  );
}
