/**
 * Edge privacy gate.
 *
 * Enabled only when SITE_PASSWORD is set in Vercel. This is deliberately a
 * server-side check: a client-side overlay would not protect anything.
 * security.txt stays public for vulnerability disclosure.
 */
export const config = {
  matcher: '/((?!.well-known/security.txt).*)',
};

export default function middleware(request: Request) {
  const password = process.env.SITE_PASSWORD;
  if (!password) return;

  const url = new URL(request.url);
  if (url.pathname === '/.well-known/security.txt') return;

  const expected = `Basic ${btoa(`ftw:${password}`)}`;
  if (request.headers.get('authorization') === expected) return;

  return new Response('FTW is private during beta.', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="FTW private beta", charset="UTF-8"',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store',
    },
  });
}
