/** /og/storylines/{id}.png — the share card of a storyline. */
import type { APIRoute, GetStaticPaths } from 'astro';
import { storylineCardPng } from '../../../lib/storyline-card';
import type { Storyline } from '../../../lib/storylines';
import { storylines } from '../../../lib/storylines-node';

export const getStaticPaths = (() => storylines().map((story) => ({ params: { id: story.id }, props: { story } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response((await storylineCardPng((props as { story: Storyline }).story, 'en')) as BodyInit, { headers: { 'Content-Type': 'image/png' } });
