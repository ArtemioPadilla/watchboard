/** Asked for only by readers who follow a topic (src/lib/follow-client.ts). */
import type { APIRoute } from 'astro';
import { loadTopicsNow } from '../../lib/topics-now-node';

export const GET: APIRoute = () => new Response(JSON.stringify(loadTopicsNow()), { headers: { 'Content-Type': 'application/json' } });
