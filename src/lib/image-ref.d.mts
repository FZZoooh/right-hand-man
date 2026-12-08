/** Scheme of a reference produced by replaceInlineImages(); the backend's view_image resolves it. */
export const IMAGE_REF_SCHEME: string;

/** SHA-256 of a string or byte array as lowercase hex. */
export function sha256Hex(input: string | Uint8Array): string;

/** Replaces every inline `data:image/…;base64,…` with its `base64_encoded_image://<hash>` reference. */
export function replaceInlineImages(text: string, options?: { maxBytes?: number; maxImages?: number }): string;
