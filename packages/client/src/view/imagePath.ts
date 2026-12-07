/**
 * The event's image (CONTRACTS §8.3, §8.4): `imageUrl` is a path of the service's own origin
 * (the page's CSP allows images of `'self'` only), so anything else is no image.
 */
export function sameOriginPath(url: string | null | undefined): string | null {
  if (typeof url !== 'string' || !url.startsWith('/')) return null;
  // `//host` and `/\host` are read by a browser as another origin.
  if (url[1] === '/' || url[1] === '\\') return null;
  return url;
}
