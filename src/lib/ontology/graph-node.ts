/**
 * ontology/graph-node.ts — load the ontology graph from a repository root
 * with node:fs (graph.ts itself takes its file access as an argument so the
 * MCP package can carry an identical copy).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildGraph, loadGraphInput, type Graph, type GraphInput, type GraphIO } from './graph';

export const nodeGraphIO: GraphIO = {
  readJson(path) {
    if (!existsSync(path)) return undefined;
    // A file that exists and does not parse is a data defect: let it throw.
    return JSON.parse(readFileSync(path, 'utf8'));
  },
  list(dir) {
    return existsSync(dir) ? readdirSync(dir) : [];
  },
  join,
};

export function loadGraph(root: string): { input: GraphInput; graph: Graph } {
  const input = loadGraphInput(root, nodeGraphIO);
  return { input, graph: buildGraph(input) };
}
