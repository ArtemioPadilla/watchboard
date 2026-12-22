import type { Env } from '../index';
import { sendPushNotification } from '../web-push';
import { deleteSubscription, indexNames, isAllowedPushEndpoint } from '../lib/push-subs';

interface RssItem {
  title: string;
  link: string;
  guid: string;
  description: string;
  category: string;
  pubDate: string;
  image: string | null;
}

function parseRssItems(xml: string): RssItem[] {
  const items: RssItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const content = match[1];
    const get = (tag: string) => {
      const m = content.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? m[1].replace(/<!\\[CDATA\\[|\\]\\]>/g, '').trim() : '';
    };
    const rawDescription = get('description');
    const imageUrl = extractImageUrl(rawDescription, content);
    items.push({
      title: decodeXmlEntities(get('title')),
      link: get('link'),
      guid: get('guid'),
      description: decodeXmlEntities(rawDescription).slice(0, 200),
      category: get('category') || 'daily',
      pubDate: get('pubDate'),
      image: imageUrl,
    });
  }
  return items;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&rsquo;/g, '\u2019')
    .replace(/&lsquo;/g, '\u2018')
    .replace(/&rdquo;/g, '\u201d')
    .replace(/&ldquo;/g, '\u201c')
    .replace(/&hellip;/g, '…')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(parseInt(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractImageUrl(description: string, fullItemXml?: string): string | null {
  // 1. Check for media:content or media:thumbnail in the raw XML
  if (fullItemXml) {
    const mediaMatch = fullItemXml.match(/<media:(?:content|thumbnail)[^>]+url=["']([^"']+)["']/i);
    if (mediaMatch) return decodeXmlEntities(mediaMatch[1]);
  }

  // 2. Check for <img> tag in description
  const imgMatch = description.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch) return decodeXmlEntities(imgMatch[1]);

  // 3. Check for <enclosure> with image type in raw XML
  if (fullItemXml) {
    const enclosureMatch = fullItemXml.match(/<enclosure[^>]+type=["']image\/[^"']+["'][^>]+url=["']([^"']+)["']/i);
    if (enclosureMatch) return decodeXmlEntities(enclosureMatch[1]);
    // Also try url before type
    const enclosureMatch2 = fullItemXml.match(/<enclosure[^>]+url=["']([^"']+)["'][^>]+type=["']image\/[^"']+["']/i);
    if (enclosureMatch2) return decodeXmlEntities(enclosureMatch2[1]);
  }

  return null;
}

function extractTrackerSlug(link: string): string | null {
  const m = link.match(/watchboard\.dev\/([a-z0-9-]+)/);
  return m ? m[1] : null;
}

async function fetchTrackerImage(slug: string): Promise<string | null> {
  try {
    const res = await fetch(`https://watchboard.dev/api/v1/trackers/${slug}.json`, {
      headers: { 'User-Agent': 'Watchboard-Push/1.0' },
    });
    if (!res.ok) return null;
    const data = await res.json() as {
      recentEvents?: Array<{ media?: Array<{ thumbnail?: string; url?: string; type?: string }> }>;
    };
    for (const event of data.recentEvents ?? []) {
      for (const media of event.media ?? []) {
        if (media.thumbnail) return media.thumbnail;
        if (media.type === 'image' && media.url && /\.(jpg|jpeg|png|webp|gif)/i.test(media.url)) {
          return media.url;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function handleCron(env: Env): Promise<Response> {
  // Fetch RSS
  const res = await fetch('https://watchboard.dev/rss.xml', {
    headers: { 'User-Agent': 'Watchboard-Push/1.0' },
  });
  if (!res.ok) {
    return Response.json({ error: `RSS fetch failed: ${res.status}` }, { status: 502 });
  }

  const xml = await res.text();
  const items = parseRssItems(xml);

  // Get last seen GUIDs
  const lastSeen = await env.PUSH_SUBSCRIPTIONS.get('last-seen-guids', 'json') as string[] | null;
  const seenSet = new Set(lastSeen ?? []);

  // Find new items
  const newItems = items.filter(item => !seenSet.has(item.guid));
  if (newItems.length === 0) {
    return Response.json({ ok: true, newItems: 0, pushed: 0 });
  }

  // Update seen GUIDs (keep last 200)
  const allGuids = [...new Set([...items.map(i => i.guid), ...(lastSeen ?? [])])].slice(0, 200);
  await env.PUSH_SUBSCRIPTIONS.put('last-seen-guids', JSON.stringify(allGuids));

  // Enrich items with images from JSON API (RSS doesn't include them)
  for (const item of newItems) {
    if (!item.image) {
      const slug = extractTrackerSlug(item.link);
      if (slug) {
        item.image = await fetchTrackerImage(slug);
      }
    }
  }

  let totalPushed = 0;
  // subKey → index names, for subscriptions to delete with their index entries:
  // push service said "gone", or the endpoint is not a browser push service
  // (registered before POST /subscribe checked it — never POSTed to).
  const toDelete = new Map<string, string[] | undefined>();

  for (const item of newItems) {
    const slug = extractTrackerSlug(item.link);
    if (!slug) continue;

    // Get subscribers for this tracker
    const indexKey = `tracker-subs:${slug}`;
    const subKeys = await env.PUSH_SUBSCRIPTIONS.get(indexKey, 'json') as string[] | null;
    if (!subKeys?.length) continue;

    const isBreaking = item.category === 'breaking';
    const notificationPayload: Record<string, string> = {
      title: isBreaking ? `⚡ ${item.title}` : `🔴 ${item.title}`,
      body: item.description,
      icon: '/icons/icon-192.png',
      url: item.link,
      tag: `${slug}-${item.category}-${new Date().toISOString().slice(0, 10)}`,
    };
    // Image fallback chain: event thumbnail → tracker OG image → site OG card
    const imageUrl = item.image
      || `https://watchboard.dev/og/${slug}.png`;
    notificationPayload.image = imageUrl;
    const payload = JSON.stringify(notificationPayload);

    const dangling: string[] = [];
    for (const subKey of subKeys) {
      if (toDelete.has(subKey)) continue;
      const sub = await env.PUSH_SUBSCRIPTIONS.get(subKey, 'json') as {
        endpoint: string;
        keys: { p256dh: string; auth: string };
        trackers?: string[];
        categories: string[];
      } | null;
      if (!sub) {
        // Index entry left behind by an older cleanup.
        dangling.push(subKey);
        continue;
      }
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        toDelete.set(subKey, indexNames(sub));
        continue;
      }

      // Check category preference
      if (!sub.categories?.includes(item.category)) continue;

      try {
        const result = await sendPushNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload,
          {
            publicKey: env.VAPID_PUBLIC_KEY,
            privateKey: env.VAPID_PRIVATE_KEY,
            subject: env.VAPID_SUBJECT,
          }
        );

        if (result.success) totalPushed++;
        if (result.gone) toDelete.set(subKey, indexNames(sub));
      } catch (e) {
        console.error(`Push failed for ${subKey}:`, e);
      }
    }
    if (dangling.length) {
      const remaining = subKeys.filter((k) => !dangling.includes(k));
      if (remaining.length) await env.PUSH_SUBSCRIPTIONS.put(indexKey, JSON.stringify(remaining));
      else await env.PUSH_SUBSCRIPTIONS.delete(indexKey);
    }
  }

  // Clean stale subscriptions, index entries included.
  for (const [subKey, names] of toDelete) {
    await deleteSubscription(env.PUSH_SUBSCRIPTIONS, subKey, names);
  }
  const staleEndpoints = [...toDelete.keys()];

  return Response.json({ ok: true, newItems: newItems.length, pushed: totalPushed, cleaned: staleEndpoints.length });
}
