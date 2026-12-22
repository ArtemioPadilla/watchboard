/** /og/today/2026-12-22.png — the share card of one edition. */
import type { APIRoute, GetStaticPaths } from 'astro';
import type { Edition } from '../../../lib/edition';
import { editionCardPng } from '../../../lib/edition-card';
import { loadEditions } from '../../../lib/edition-node';

export const getStaticPaths = (() => loadEditions().map((edition) => ({ params: { date: edition.date }, props: { edition } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response((await editionCardPng((props as { edition: Edition }).edition, 'en')) as BodyInit, { headers: { 'Content-Type': 'image/png' } });
