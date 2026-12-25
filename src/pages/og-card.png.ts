/** The site's own share card (site-card.ts). */
import type { APIRoute } from 'astro';
import { siteCard } from '../lib/site-card';

export const GET: APIRoute = () => siteCard('en');
