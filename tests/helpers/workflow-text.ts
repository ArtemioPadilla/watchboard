/**
 * A workflow's text with its YAML aliases written out, for the tests that read
 * workflows line by line: `with: *session` becomes the block `with: &session`
 * holds, at the alias's own indentation. Parsed YAML needs none of this.
 */
export function expandAliases(src: string): string {
  const lines = src.split('\n');
  const indentOf = (l: string) => l.length - l.trimStart().length;
  const blocks = new Map<string, { indent: number; body: string[] }>();
  lines.forEach((l, i) => {
    const m = /^(\s*)[\w-]+: &([\w-]+)\s*$/.exec(l);
    if (!m) return;
    const indent = m[1].length;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length && (!lines[j].trim() || indentOf(lines[j]) > indent); j++) body.push(lines[j]);
    while (body.length > 0 && !body.at(-1)!.trim()) body.pop();
    blocks.set(m[2], { indent, body });
  });
  return lines.flatMap((l) => {
    const m = /^(\s*)([\w-]+): \*([\w-]+)\s*$/.exec(l);
    if (!m) return [l];
    const block = blocks.get(m[3]);
    if (!block) throw new Error(`alias *${m[3]} has no anchor`);
    const shift = m[1].length - block.indent;
    return [`${m[1]}${m[2]}:`, ...block.body.map((b) => (b.trim() ? ' '.repeat(indentOf(b) + shift) + b.trimStart() : b))];
  }).join('\n');
}
