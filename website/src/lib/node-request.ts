import type { FeedbackInput, FeedbackTarget } from './feedback-contract.ts';
import { feedbackCatalogNodes, feedbackMaps } from './feedback-targets.ts';

export const NODE_REQUEST_PREFIX = '【申请添加节点】';

export type NodeRequestDraft = {
  title: string;
  summary: string;
  mapId: FeedbackTarget['mapId'];
  prevNodeId?: string;
  nextNodeId?: string;
  classifySource: 'manual' | 'ai' | 'mixed';
  aiReason?: string;
  nickname?: string;
  referenceUrl?: string;
};

export type ParsedNodeRequest = {
  title: string;
  mapLabel?: string;
  prevLabel?: string;
  nextLabel?: string;
  classifyNote?: string;
  summary: string;
};

const countChars = (value: string) => Array.from(value).length;

function nodeLabel(mapId: FeedbackTarget['mapId'], nodeId?: string) {
  if (!nodeId) return '暂未指定';
  const node = feedbackCatalogNodes.find((item) => item.mapId === mapId && item.id === nodeId);
  return node ? `${node.title} (${node.id})` : nodeId;
}

export function mapTitleById(mapId: FeedbackTarget['mapId']) {
  return feedbackMaps.find((item) => item.id === mapId)?.title ?? mapId;
}

export function formatNodeRequestContent(draft: NodeRequestDraft): string {
  const title = draft.title.replace(/\s+/g, ' ').trim();
  const summary = draft.summary.trim();
  const mapLabel = mapTitleById(draft.mapId);
  const prevLabel = nodeLabel(draft.mapId, draft.prevNodeId);
  const nextLabel = nodeLabel(draft.mapId, draft.nextNodeId);
  const cleanReason = draft.aiReason?.replace(/\s+/g, ' ').trim();
  const sourceText =
    draft.classifySource === 'ai'
      ? cleanReason
        ? `AI 自动归类（${cleanReason}）`
        : 'AI 自动归类'
      : draft.classifySource === 'mixed'
        ? cleanReason
          ? `用户填写 + AI 补全（${cleanReason}）`
          : '用户填写 + AI 补全'
        : '用户手动指定';

  const headerLines = [
    `${NODE_REQUEST_PREFIX}${title}`,
    `所属地图：${mapLabel}`,
    `前置链接：${prevLabel}`,
    `后续链接：${nextLabel}`,
    `归类方式：${sourceText}`,
    '',
    '节点说明：',
  ];
  const prefix = `${headerLines.join('\n')}\n`;
  const maxSummaryChars = Math.max(20, 1000 - countChars(prefix));
  const clippedSummary =
    countChars(summary) > maxSummaryChars
      ? `${Array.from(summary).slice(0, maxSummaryChars - 1).join('')}…`
      : summary;
  return `${prefix}${clippedSummary}`;
}

export function buildNodeRequestInput(draft: NodeRequestDraft): FeedbackInput {
  const content = formatNodeRequestContent(draft);
  const nickname = draft.nickname?.trim();
  const referenceUrl = draft.referenceUrl?.trim();
  return {
    target: { mapId: draft.mapId },
    type: '其他建议',
    content,
    ...(nickname ? { nickname } : {}),
    ...(referenceUrl ? { referenceUrl } : {}),
  };
}

export function parseNodeRequestContent(content: string): ParsedNodeRequest | null {
  if (!content.startsWith(NODE_REQUEST_PREFIX)) return null;
  const lines = content.split('\n');
  const title = lines[0].slice(NODE_REQUEST_PREFIX.length).trim();
  if (!title) return null;

  let mapLabel: string | undefined;
  let prevLabel: string | undefined;
  let nextLabel: string | undefined;
  let classifyNote: string | undefined;
  let summaryStart = -1;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('所属地图：')) mapLabel = line.slice('所属地图：'.length).trim();
    else if (line.startsWith('前置链接：')) prevLabel = line.slice('前置链接：'.length).trim();
    else if (line.startsWith('后续链接：')) nextLabel = line.slice('后续链接：'.length).trim();
    else if (line.startsWith('归类方式：')) classifyNote = line.slice('归类方式：'.length).trim();
    else if (line === '节点说明：') {
      summaryStart = i + 1;
      break;
    }
  }

  const summary = summaryStart >= 0 ? lines.slice(summaryStart).join('\n').trim() : lines.slice(1).join('\n').trim();
  return { title, mapLabel, prevLabel, nextLabel, classifyNote, summary };
}
