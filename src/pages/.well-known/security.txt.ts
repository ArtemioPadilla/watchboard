import type { APIRoute } from 'astro';
import { REPO_URL } from '../../lib/site-menu';

/** RFC 9116. Built with each deploy, so its expiry is never in the past. */
export const GET: APIRoute = () => {
  const expires = new Date(Date.now() + 180 * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
  return new Response([
    `Contact: ${REPO_URL}/security/advisories/new`,
    'Contact: https://watchboard.dev/report/?kind=security',
    `Expires: ${expires}`,
    'Preferred-Languages: es, en',
    'Canonical: https://watchboard.dev/.well-known/security.txt',
    '',
  ].join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
