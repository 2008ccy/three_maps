import type { ConceptRelation, MapDefinition, MapKey, MapNode } from './maps/types';
import { isPublicReferenceUrl } from './feedback-contract.ts';
import type { FeedbackService } from './feedback-client.ts';

export type CommunityNode = {
  id: string;
  feedbackId: string;
  mapId: MapKey;
  title: string;
  summary: string;
  prevNodeId: string | null;
  nextNodeId: string | null;
  classifyNote?: string;
  nickname?: string;
  referenceUrl?: string;
  createdAt: string;
};

const VALID_MAPS = new Set<MapKey>(['domain', 'ecosystem', 'cognition']);
const NODE_ID_RE = /^[a-z0-9-]+$/;

function isHttpEndpoint(url: string) {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.pathname.includes('/.cloud/database/rest');
  } catch {
    return false;
  }
}

function sanitizeCommunityNode(raw: unknown): CommunityNode | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const feedbackId = typeof item.feedbackId === 'string' ? item.feedbackId.trim() : '';
  const mapId = typeof item.mapId === 'string' && VALID_MAPS.has(item.mapId as MapKey) ? (item.mapId as MapKey) : null;
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  const summary = typeof item.summary === 'string' ? item.summary.trim() : '';
  const createdAt = typeof item.createdAt === 'string' ? item.createdAt.trim() : '';
  if (!NODE_ID_RE.test(id) || !feedbackId || !mapId || !title || !summary || !createdAt) return null;

  const prevNodeId = typeof item.prevNodeId === 'string' && NODE_ID_RE.test(item.prevNodeId.trim()) ? item.prevNodeId.trim() : null;
  const rawNext = typeof item.nextNodeId === 'string' && NODE_ID_RE.test(item.nextNodeId.trim()) ? item.nextNodeId.trim() : null;
  const nextNodeId = rawNext && rawNext !== prevNodeId ? rawNext : null;
  const classifyNote = typeof item.classifyNote === 'string' && item.classifyNote.trim() ? item.classifyNote.trim() : undefined;
  const nickname = typeof item.nickname === 'string' && item.nickname.trim() ? item.nickname.trim() : undefined;
  const referenceUrl =
    typeof item.referenceUrl === 'string' && isPublicReferenceUrl(item.referenceUrl.trim())
      ? item.referenceUrl.trim()
      : undefined;

  return { id, feedbackId, mapId, title, summary, prevNodeId, nextNodeId, classifyNote, nickname, referenceUrl, createdAt };
}

export async function fetchCommunityNodes(
  service: FeedbackService,
  options: { mapId?: MapKey; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<CommunityNode[]> {
  if (!service.configured || !isHttpEndpoint(service.baseUrl)) return [];
  const runFetch = options.fetcher ?? fetch;
  const query = options.mapId ? `?map=${encodeURIComponent(options.mapId)}` : '';
  try {
    const response = await runFetch(`${service.baseUrl}/community-nodes${query}`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      signal: options.signal,
    });
    if (!response.ok) return [];
    const data = (await response.json().catch(() => null)) as { nodes?: unknown } | null;
    if (!data || !Array.isArray(data.nodes)) return [];
    return data.nodes.map(sanitizeCommunityNode).filter((item): item is CommunityNode => item !== null);
  } catch {
    return [];
  }
}

function findBranchIndexForNode(branches: MapNode[], targetId: string | null): number {
  if (!targetId) return -1;
  return branches.findIndex(
    (branch) => branch.id === targetId || (branch.children ?? []).some((child) => child.id === targetId),
  );
}

function collectMapNodeIds(map: MapDefinition): Set<string> {
  const ids = new Set<string>();
  const visit = (node: MapNode) => {
    ids.add(node.id);
    node.children?.forEach(visit);
  };
  map.branches.forEach(visit);
  return ids;
}

function shortSummary(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const firstSentence = clean.split(/[。！？\n]/)[0]?.trim() || clean;
  const chars = Array.from(firstSentence);
  return chars.length > 52 ? `${chars.slice(0, 51).join('')}…` : firstSentence;
}

function splitParagraphs(text: string): string[] {
  const parts = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [text.trim()];
}

export function mergeCommunityNodes(maps: MapDefinition[], communityNodes: CommunityNode[]): MapDefinition[] {
  if (communityNodes.length === 0) return maps;

  return maps.map((map) => {
    const additions = communityNodes.filter((item) => item.mapId === map.id);
    if (additions.length === 0) return map;

    const existingIds = collectMapNodeIds(map);
    const branches = map.branches.map((branch) => ({
      ...branch,
      children: branch.children ? [...branch.children] : [],
    }));
    const conceptRelations: ConceptRelation[] = [...(map.conceptRelations ?? [])];
    const learningPath = map.learningPath ? [...map.learningPath] : undefined;

    for (const item of additions) {
      if (existingIds.has(item.id)) continue;

      let branchIdx = findBranchIndexForNode(branches, item.prevNodeId);
      if (branchIdx === -1) branchIdx = findBranchIndexForNode(branches, item.nextNodeId);
      if (branchIdx === -1) branchIdx = 0;
      if (!branches[branchIdx]) continue;

      const newNode: MapNode = {
        id: item.id,
        title: item.title,
        summary: shortSummary(item.summary),
        detail: item.summary,
        documents: [],
        sources: [],
        type: '社区补充',
        understanding: '待深入学习',
        verification: '已核实',
        lesson: {
          role: '社区补充',
          goal: shortSummary(item.summary),
          explanation: splitParagraphs(item.summary),
          example: { input: '', steps: [], output: '', materials: [] },
          confusions: [],
          check: { question: '', answer: '' },
        },
        community: {
          feedbackId: item.feedbackId,
          nickname: item.nickname,
          referenceUrl: item.referenceUrl,
          classifyNote: item.classifyNote,
          createdAt: item.createdAt,
        },
      };

      branches[branchIdx].children.push(newNode);
      existingIds.add(item.id);

      if (item.prevNodeId && existingIds.has(item.prevNodeId)) {
        conceptRelations.push({
          from: item.prevNodeId,
          to: item.id,
          label: '前置衔接',
          description: item.classifyNote || `社区补充节点「${item.title}」承接自该节点。`,
          sources: [],
          core: true,
          direction: 'directed',
          basis: 'editorial',
        });
      }
      if (item.nextNodeId && existingIds.has(item.nextNodeId) && item.nextNodeId !== item.prevNodeId) {
        conceptRelations.push({
          from: item.id,
          to: item.nextNodeId,
          label: '衔接后续',
          description: item.classifyNote || `社区补充节点「${item.title}」流向该后续节点。`,
          sources: [],
          core: true,
          direction: 'directed',
          basis: 'editorial',
        });
      }

      if (learningPath && !learningPath.includes(item.id)) {
        const prevPos = item.prevNodeId ? learningPath.indexOf(item.prevNodeId) : -1;
        const nextPos = item.nextNodeId ? learningPath.indexOf(item.nextNodeId) : -1;
        if (prevPos >= 0) learningPath.splice(prevPos + 1, 0, item.id);
        else if (nextPos >= 0) learningPath.splice(nextPos, 0, item.id);
        else learningPath.push(item.id);
      }
    }

    return {
      ...map,
      branches,
      conceptRelations,
      ...(learningPath ? { learningPath } : {}),
    };
  });
}
