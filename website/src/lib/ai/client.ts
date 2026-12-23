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
