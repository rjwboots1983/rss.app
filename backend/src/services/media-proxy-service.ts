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

    const mime = (result.contentType.split(";")[0] ?? "").trim().toLowerCase();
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
