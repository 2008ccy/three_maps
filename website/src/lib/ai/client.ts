import type { AiConfig } from './config.ts';
import type { AiCorpusNode } from './corpus.ts';

export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export type BuiltChatRequest = {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
};

const MAX_HISTORY_MESSAGES = 6;
const MAX_CONTEXT_CHARS = 5200;

export function buildSystemPrompt(contextNodes: AiCorpusNode[], currentLocation?: string): string {
  let budget = MAX_CONTEXT_CHARS;
  const blocks: string[] = [];
  for (const node of contextNodes) {
    const block = `[节点 ${node.id}]（${node.mapTitle} / ${node.path.join(' / ')}）\n标题：${node.title}\n内容：${node.text}`;
    if (block.length > budget && blocks.length > 0) break;
    blocks.push(block);
    budget -= block.length;
  }

  return [
    '你是「三张活地图 · 模型构建」网站的课程学习助手。',
    '回答要求：',
    '1. 优先依据下方提供的本站地图节点资料作答，保持简洁、清楚、客观。',
    '2. 如果资料中没有覆盖用户的问题，请明确说明“本站当前地图资料未收录该内容”，再按常识补充简短提示，不要把推测当成本站依据。',
    '3. 引用下方节点时，请用 [[node:节点id]] 的格式标注（例如 [[node:rag]]），方便页面生成跳转链接；只使用下方实际出现的节点 id。',
    '4. 避免冗长客套，优先分点说明。',
    currentLocation ? `用户当前所在页面：${currentLocation}` : '',
    '',
    '【本站相关节点资料】',
    blocks.join('\n\n'),
  ]
    .filter(Boolean)
    .join('\n');
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('接口地址必须以 http:// 或 https:// 开头。');
  }
  return trimmed;
}

export function buildChatRequest(
  config: AiConfig,
  messages: ChatMessage[],
  contextNodes: AiCorpusNode[],
  currentLocation?: string,
): BuiltChatRequest {
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new Error('尚未填入 API Key。请点击右上角「配置」粘贴你的 API Key 后再提问。');
  }
  const model = config.model.trim();
  if (!model) {
    throw new Error('请填写模型名称。');
  }
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const systemPrompt = buildSystemPrompt(contextNodes, currentLocation);
  const recent = messages.slice(-MAX_HISTORY_MESSAGES);

  if (config.protocol === 'gemini') {
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: recent.map((message) => ({
          role: message.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: message.content }],
        })),
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 800,
        },
      },
    };
  }

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  return {
    url: endpoint,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: {
      model,
      temperature: 0.3,
      max_tokens: 800,
      messages: [
        { role: 'system', content: systemPrompt },
        ...recent.map((message) => ({ role: message.role, content: message.content })),
      ],
    },
  };
}

export function extractAnswerText(protocol: AiConfig['protocol'], payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    throw new Error('模型返回格式异常。');
  }
  if (protocol === 'gemini') {
    const candidates = (payload as { candidates?: { content?: { parts?: { text?: string }[] } }[] }).candidates;
    const text = candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim();
    if (!text) throw new Error('模型未返回有效回答。');
    return text;
  }
  const choices = (payload as { choices?: { message?: { content?: string } }[] }).choices;
  const text = choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('模型未返回有效回答。');
  return text;
}

export async function askMapAi(
  config: AiConfig,
  messages: ChatMessage[],
  contextNodes: AiCorpusNode[],
  options: { currentLocation?: string; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<string> {
  const req = buildChatRequest(config, messages, contextNodes, options.currentLocation);
  const runFetch = options.fetcher ?? fetch;
  let response: Response;
  try {
    response = await runFetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('无法连接到模型接口：可能是网络不可达、接口地址有误，或该服务商不允许浏览器直接跨域请求。');
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    // Non-JSON response body handled below.
  }

  if (!response.ok) {
    const apiMessage =
      (parsed as { error?: { message?: string }; message?: string } | null)?.error?.message ??
      (parsed as { message?: string } | null)?.message ??
      '';
    if (response.status === 401 || response.status === 403) {
      throw new Error(`鉴权失败（${response.status}）：请检查 API Key 是否有效。${apiMessage ? `（${apiMessage}）` : ''}`);
    }
    if (response.status === 429) {
      throw new Error(`请求频率或额度超限（429）：请稍后再试或检查账号余额。${apiMessage ? `（${apiMessage}）` : ''}`);
    }
    throw new Error(`接口返回错误（HTTP ${response.status}）${apiMessage ? `：${apiMessage}` : '。'}`);
  }

  return extractAnswerText(config.protocol, parsed);
}
