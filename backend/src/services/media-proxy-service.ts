import { ForbiddenError, UpstreamFetchError } from "../domain/errors.ts";
import { normalizeExternalUrl } from "../domain/url.ts";
import type { MediaUrlSigner } from "./media-signer.ts";
import type { PoliteFetcher } from "./polite-fetcher.ts";

/**
 * Strictly allowlisted raster image MIME types.
 * SVG is intentionally excluded to eliminate script-execution attacks via proxied images.
 */
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const GENERIC_BINARY_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"]);

function sniffRasterImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 4) {
    return null;
  }
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];

  // PNG: 89 50 4E 47
  if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) {
    return "image/jpeg";
  }
  // GIF: 47 49 46 38
  if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38) {
    return "image/gif";
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    b0 === 0x52 &&
    b1 === 0x49 &&
    b2 === 0x46 &&
    b3 === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // AVIF: ....ftypavif or ....ftypavis
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  ) {
    return "image/avif";
  }
  // BMP: 42 4D
  if (b0 === 0x42 && b1 === 0x4d) {
    return "image/bmp";
  }
  // ICO: 00 00 01 00
  if (b0 === 0x00 && b1 === 0x00 && b2 === 0x01 && b3 === 0x00) {
    return "image/x-icon";
  }
  return null;
}

export interface ProxiedImageResult {
  bytes: Uint8Array;
  contentType: string;
}

export class MediaProxyService {
  constructor(
    private readonly fetcher: PoliteFetcher,
    private readonly signer: MediaUrlSigner,
    private readonly maxImageBytes = 10 * 1024 * 1024,
  ) {}

  async fetchSignedImage(rawUrl: string, signature: string): Promise<ProxiedImageResult> {
    if (!rawUrl || !signature) {
      throw new ForbiddenError("Missing media proxy URL or signature");
    }

    if (!this.signer.verify(rawUrl, signature)) {
      throw new ForbiddenError("Invalid media proxy signature");
    }

    const normalized = normalizeExternalUrl(rawUrl);
    const result = await this.fetcher.fetchResource(normalized, {
      accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.1",
      maxBytes: this.maxImageBytes,
    });

    let mime = (result.contentType.split(";")[0] ?? "").trim().toLowerCase();
    if (GENERIC_BINARY_MIMES.has(mime)) {
      const sniffed = sniffRasterImageMime(result.body);
      if (sniffed) {
        mime = sniffed;
      }
    }

    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      throw new UpstreamFetchError(`Unsupported media Content-Type '${mime || "unknown"}'`, {
        contentType: mime,
      });
    }

    return {
      bytes: result.body,
      contentType: mime === "image/jpg" ? "image/jpeg" : mime,
    };
  }
}
