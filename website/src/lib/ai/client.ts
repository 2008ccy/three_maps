import type { AiServiceConfig } from './config.ts';
import type { AiCorpusNode } from './corpus.ts';

export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export type AiStatus = {
  enabled: boolean;
  model: string | null;
};

export type AiErrorCode =
  | 'NOT_CONFIGURED'
  | 'AI_DISABLED'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'ABORTED'
  | 'SERVER_ERROR';

export class AiClientError extends Error {
  code: AiErrorCode;
  status: number;

  constructor(code: AiErrorCode, message: string, status = 0) {
    super(message);
    this.name = 'AiClientError';
    this.code = code;
    this.status = status;
  }
}

const MAX_HISTORY_MESSAGES = 6;

export async function checkAiStatus(
  service: AiServiceConfig,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<AiStatus> {
  if (!service.configured) {
    return { enabled: false, model: null };
  }
  const runFetch = options.fetcher ?? fetch;
  let response: Response;
  try {
    response = await runFetch(`${service.baseUrl}/status`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new AiClientError('ABORTED', '已取消状态检查。');
    }
    throw new AiClientError('NETWORK', '暂时无法连接问答服务，请稍后重试。');
  }

  if (!response.ok) {
    if (response.status === 503) return { enabled: false, model: null };
    throw new AiClientError('SERVER_ERROR', '问答服务状态异常，请稍后重试。', response.status);
  }

  const data = (await response.json().catch(() => null)) as { enabled?: unknown; model?: unknown } | null;
  if (!data || typeof data.enabled !== 'boolean') {
    throw new AiClientError('SERVER_ERROR', '问答服务返回格式异常。', response.status);
  }
  return {
    enabled: data.enabled,
    model: typeof data.model === 'string' && data.model.trim() ? data.model.trim() : null,
  };
}

export function buildProxyPayload(
  messages: ChatMessage[],
  contextNodes: AiCorpusNode[],
  currentLocation?: string,
) {
  return {
    messages: messages.slice(-MAX_HISTORY_MESSAGES).map(({ role, content }) => ({
      role,
      content: content.trim(),
    })),
    contextNodes: contextNodes.slice(0, 6).map(({ id, mapTitle, title, path, text }) => ({
      id,
      mapTitle,
      title,
      path,
      text,
    })),
    ...(currentLocation ? { currentLocation } : {}),
  };
}

export async function askMapAi(
  service: AiServiceConfig,
  messages: ChatMessage[],
  contextNodes: AiCorpusNode[],
  options: { currentLocation?: string; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<string> {
  if (!service.configured) {
    throw new AiClientError('NOT_CONFIGURED', service.message || 'AI 问答当前未开放。');
  }

  const runFetch = options.fetcher ?? fetch;
  let response: Response;
  try {
    response = await runFetch(`${service.baseUrl}/ask`, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildProxyPayload(messages, contextNodes, options.currentLocation)),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new AiClientError('ABORTED', '已取消提问。');
    }
    throw new AiClientError('NETWORK', '暂时无法连接问答服务，请稍后重试。');
  }

  type ProxyResponse = { answer?: unknown; error?: { code?: string; message?: string } };
  const rawText = await response.text();
  let parsed: ProxyResponse | null = null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as ProxyResponse) : null;
  } catch {
    // Handled below.
  }

  if (!response.ok) {
    const code = parsed?.error?.code;
    const message = parsed?.error?.message;
    if (code === 'AI_DISABLED' || response.status === 503) {
      throw new AiClientError('AI_DISABLED', message || 'AI 问答当前未开放。', response.status);
    }
    if (response.status === 429) {
      throw new AiClientError('RATE_LIMITED', message || '提问过于频繁，请稍后再试。', 429);
    }
    throw new AiClientError('SERVER_ERROR', message || '问答请求失败，请稍后重试。', response.status);
  }

  const answer = typeof parsed?.answer === 'string' ? parsed.answer.trim() : '';
  if (!answer) {
    throw new AiClientError('SERVER_ERROR', '模型未返回有效回答，请重试。', response.status);
  }
  return answer;
}

export type NodeClassifyCatalogItem = {
  mapId: 'domain' | 'ecosystem' | 'cognition';
  id: string;
  title: string;
  path: string[];
};

export type NodeClassifyInput = {
  title: string;
  summary: string;
  mapId?: 'domain' | 'ecosystem' | 'cognition' | '';
  prevNodeId?: string;
  nextNodeId?: string;
  catalog: NodeClassifyCatalogItem[];
};

export type NodeClassifyResult = {
  mapId: 'domain' | 'ecosystem' | 'cognition';
  prevNodeId: string | null;
  nextNodeId: string | null;
  reason: string;
  model: string | null;
};

const VALID_MAP_IDS = new Set(['domain', 'ecosystem', 'cognition']);

export const AI_BUSY_EVENT = 'three-maps:ai-busy';

function emitAiBusy(busy: boolean) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(AI_BUSY_EVENT, { detail: { busy } }));
  } catch {
    // Ignore environments without CustomEvent support.
  }
}

export async function classifyNodeWithAi(
  service: AiServiceConfig,
  input: NodeClassifyInput,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<NodeClassifyResult> {
  if (!service.configured) {
    throw new AiClientError('NOT_CONFIGURED', 'AI 助手当前未开放，请手动选择所属地图和前后链接。');
  }

  const runFetch = options.fetcher ?? fetch;
  let response: Response;
  emitAiBusy(true);
  try {
    try {
      response = await runFetch(`${service.baseUrl}/classify-node`, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: input.title.trim(),
          summary: input.summary.trim(),
          ...(input.mapId ? { mapId: input.mapId } : {}),
          ...(input.prevNodeId ? { prevNodeId: input.prevNodeId } : {}),
          ...(input.nextNodeId ? { nextNodeId: input.nextNodeId } : {}),
          catalog: input.catalog,
        }),
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new AiClientError('ABORTED', '已取消 AI 归类。');
      }
      throw new AiClientError('NETWORK', '暂时无法连接 AI 归类服务，请手动选择或稍后重试。');
    }

    type ClassifyResponse = {
      mapId?: unknown;
      prevNodeId?: unknown;
      nextNodeId?: unknown;
      reason?: unknown;
      model?: unknown;
      error?: { code?: string; message?: string };
    };

    const rawText = await response.text();
    let parsed: ClassifyResponse | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as ClassifyResponse) : null;
    } catch {
      // Handled below.
    }

    if (!response.ok) {
      const code = parsed?.error?.code;
      const message = parsed?.error?.message;
      if (code === 'AI_DISABLED' || response.status === 503) {
        throw new AiClientError('AI_DISABLED', message || 'AI 助手当前未开放，请手动选择所属地图和前后链接。', response.status);
      }
      if (response.status === 429) {
        throw new AiClientError('RATE_LIMITED', message || 'AI 归类请求过于频繁，请稍后再试。', 429);
      }
      throw new AiClientError('SERVER_ERROR', message || 'AI 归类失败，请手动选择或稍后重试。', response.status);
    }

    const mapId = typeof parsed?.mapId === 'string' && VALID_MAP_IDS.has(parsed.mapId)
      ? (parsed.mapId as 'domain' | 'ecosystem' | 'cognition')
      : null;
    if (!mapId) {
      throw new AiClientError('SERVER_ERROR', 'AI 归类返回格式异常，请手动选择。', response.status);
    }

    const prevNodeId = typeof parsed?.prevNodeId === 'string' && parsed.prevNodeId.trim() ? parsed.prevNodeId.trim() : null;
    const nextNodeId = typeof parsed?.nextNodeId === 'string' && parsed.nextNodeId.trim() ? parsed.nextNodeId.trim() : null;
    const reason = typeof parsed?.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim() : '已结合现有三张地图结构完成归类。';
    const model = typeof parsed?.model === 'string' && parsed.model.trim() ? parsed.model.trim() : null;

    return { mapId, prevNodeId, nextNodeId, reason, model };
  } finally {
    emitAiBusy(false);
  }
}
