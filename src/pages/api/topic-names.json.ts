/** What each topic is called in the four languages, asked for when a reader looks for one (src/lib/topic-names.ts). */
import type { APIRoute } from 'astro';
import { topicNames } from '../../lib/topic-names-node';

export const GET: APIRoute = () => new Response(JSON.stringify(topicNames()), { headers: { 'Content-Type': 'application/json' } });
