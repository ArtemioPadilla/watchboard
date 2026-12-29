/** Asked for only by readers who follow this name (src/lib/follow-client.ts). */
import type { APIRoute } from 'astro';
import type { TopicNow } from '../../../lib/followed-topics';
import { loadNamesNow } from '../../../lib/names-now-node';

export const getStaticPaths = () => loadNamesNow().map((name) => ({ params: { id: name.slug }, props: { name } }));
export const GET: APIRoute<{ name: TopicNow }> = ({ props }) => new Response(JSON.stringify(props.name), { headers: { 'Content-Type': 'application/json' } });
