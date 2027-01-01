const DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i;

/** Allow a user-supplied http(s) link, upgrading public http to https. */
export function safeExternalUrl(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, typeof window !== 'undefined' ? window.location.origin : 'https://ftw.ag');
    if (url.protocol === 'http:') {
      if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') url.protocol = 'https:';
      return url.toString();
    }
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

/**
 * Image metadata is user-controlled. Allow HTTPS (or loopback HTTP in local
 * development) and raster data images, but never javascript:, SVG, or other
 * HTML-capable data URLs.
 */
export function safeImageUrl(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (DATA_IMAGE.test(raw)) return raw.replace(/\s+/g, '');
  return safeExternalUrl(raw);
}
