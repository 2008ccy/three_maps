import { maps } from '../maps/content.ts';
import { buildCatalog } from '../maps/catalog.ts';
import type { MapKey } from '../maps/types';

export type AiCorpusNode = {
  id: string;
  mapId: MapKey;
  mapTitle: string;
  title: string;
  url: string;
  path: string[];
  summary: string;
  text: string;
};

export type AiCorpus = {
  generatedAt: string;
  nodes: AiCorpusNode[];
};

const MAX_NODE_TEXT = 1100;

function compact(parts: (string | undefined)[]): string {
  const joined = [...new Set(parts.map((part) => part?.trim()).filter((part): part is string => !!part))].join('\n');
  return joined.length > MAX_NODE_TEXT ? `${joined.slice(0, MAX_NODE_TEXT)}…` : joined;
}

export function buildAiCorpus(): AiCorpus {
  const nodes: AiCorpusNode[] = maps.flatMap((map) =>
    buildCatalog(map).map((node) => {
      const lesson = node.lesson;
      const text = compact([
        node.summary,
        node.detail,
        node.boundary ? `边界说明：${node.boundary}` : undefined,
        node.topic ? `主题问题：${node.topic.question}` : undefined,
        ...(node.topic?.overview ?? []),
        lesson ? `学习目标：${lesson.goal}` : undefined,
        ...(lesson?.explanation ?? []),
        lesson?.confusions?.length ? `易混淆点：${lesson.confusions.join('；')}` : undefined,
        ...(node.records ?? []).map((record) => record.text),
      ]);
      return {
        id: node.id,
        mapId: map.id,
        mapTitle: map.title,
        title: node.title,
        url: `/docs/${map.id}/#node-${node.id}`,
        path: node.path,
        summary: node.summary,
        text,
      };
    }),
  );
  return { generatedAt: new Date().toISOString().slice(0, 10), nodes };
}

function tokenize(query: string): string[] {
  const normalized = query.toLowerCase().trim();
  if (!normalized) return [];
  const tokens = new Set<string>();
  for (const word of normalized.match(/[a-z0-9_-]{2,}/g) ?? []) tokens.add(word);
  for (const segment of normalized.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (segment.length <= 2) {
      tokens.add(segment);
      continue;
    }
    for (let i = 0; i < segment.length - 1; i++) tokens.add(segment.slice(i, i + 2));
    if (segment.length <= 6) tokens.add(segment);
  }
  return [...tokens];
}

export function retrieveNodes(
  nodes: AiCorpusNode[],
  query: string,
  options: { currentMap?: MapKey | null; currentNodeId?: string | null; limit?: number } = {},
): AiCorpusNode[] {
  const limit = options.limit ?? 5;
  const tokens = tokenize(query);
  const scored = nodes.map((node) => {
    let score = 0;
    const titleLower = node.title.toLowerCase();
    const idLower = node.id.toLowerCase();
    const summaryLower = node.summary.toLowerCase();
    const textLower = node.text.toLowerCase();
    const pathLower = node.path.join(' ').toLowerCase();

    if (options.currentNodeId && node.id === options.currentNodeId) score += 25;
    if (options.currentMap && node.mapId === options.currentMap) score += 2;

    for (const token of tokens) {
      if (idLower === token || titleLower === token) score += 16;
      else if (titleLower.includes(token)) score += 9;
      if (summaryLower.includes(token)) score += 5;
      if (pathLower.includes(token)) score += 3;
      if (textLower.includes(token)) score += 2;
    }
    return { node, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const matched = scored.filter((item) => item.score > 0).slice(0, limit).map((item) => item.node);
  if (matched.length > 0) return matched;
  return nodes.slice(0, limit);
}

export type CitationSegment =
  | { type: 'text'; value: string }
  | { type: 'node'; node: AiCorpusNode };

export function parseCitations(answer: string, nodes: AiCorpusNode[]): {
  segments: CitationSegment[];
  cited: AiCorpusNode[];
} {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const segments: CitationSegment[] = [];
  const citedMap = new Map<string, AiCorpusNode>();
  const pattern = /\[\[node:([a-z0-9-]+)\]\]/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(answer)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: answer.slice(lastIndex, match.index) });
    }
    const id = match[1].toLowerCase();
    const node = byId.get(id);
    if (node) {
      segments.push({ type: 'node', node });
      citedMap.set(node.id, node);
    } else {
      segments.push({ type: 'text', value: match[0] });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < answer.length) {
    segments.push({ type: 'text', value: answer.slice(lastIndex) });
  }
  return { segments, cited: [...citedMap.values()] };
}
