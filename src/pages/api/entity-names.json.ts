/** What each person, country and organisation with a page is called, asked for by the search page (src/lib/topic-names.ts). */
import type { APIRoute } from 'astro';
import { entityNames } from '../../lib/topic-names-node';

export const GET: APIRoute = () => new Response(JSON.stringify(entityNames()), { headers: { 'Content-Type': 'application/json' } });
