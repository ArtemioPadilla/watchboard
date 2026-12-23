/**
 * domain-gradients.ts — what stands behind a topic's sign when it has no
 * picture: one dark gradient per domain, for the home map's cards and stories.
 */
const GRADIENTS: Record<string, string> = {
  conflict: 'linear-gradient(135deg, #1a0a0a, #2c1010, #0d1117)',
  security: 'linear-gradient(135deg, #1a0a1a, #2c102c, #0d1117)',
  governance: 'linear-gradient(135deg, #0a0a1a, #101030, #0d1117)',
  disaster: 'linear-gradient(135deg, #1a0f00, #2c1a05, #0d1117)',
  culture: 'linear-gradient(135deg, #1a0a1a, #2c102c, #0d1117)',
};
const DEFAULT = 'linear-gradient(135deg, #12141a, #181b23, #0d1117)';

export function domainGradient(domain: string | undefined): string {
  return (domain && GRADIENTS[domain]) || DEFAULT;
}
