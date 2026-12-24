// Cloudflare Worker: Unified backend for Three Living Maps (三张活地图).
//   - GET  /, /status       : Service health & AI toggle status
//   - POST /, /ask          : DeepSeek AI Q&A proxy (guarded by AI_ENABLED + DEEPSEEK_API_KEY)
//   - POST /classify-node   : DeepSeek AI node-placement classifier for card-addition requests
//   - GET  /feedback        : Public feedback list with filters & pagination (Cloudflare D1)
//   - GET  /feedback/FB-... : Single public feedback detail (Cloudflare D1)
//   - POST /feedback        : Submit public feedback with idempotency & rate limit (Cloudflare D1)
//   - GET  /community-nodes : Approved dynamic map nodes (Cloudflare D1, status = '已完成')
//
// Configure Environment Variables / Secrets in Worker Settings:
//   - DEEPSEEK_API_KEY (Secret)  : Your DeepSeek API Key (never committed to Git).
//   - AI_ENABLED       (Variable): "true" to open AI Q&A; anything else (e.g. "false") closes it instantly.
//   - ALLOWED_ORIGINS  (Variable): Comma-separated origins, default allows GitHub Pages & localhost.
//   - DEEPSEEK_MODEL   (Variable): Optional, default "deepseek-chat".
//   - RATE_LIMIT_PER_MIN (Var)   : Optional, default "8" AI requests/min per IP.
//   - FEEDBACK_DB      (D1 Bind) : Cloudflare D1 database bound in wrangler.toml [[d1_databases]].

import { FEEDBACK_MAPS, handleCommunityNodesRequest, handleFeedbackRequest, resetFeedbackRateLimiterForTests } from './feedback-d1.js';
import { ACTIVE_TARGETS } from './targets.js';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://2008ccy.github.io',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
  'http://localhost:3000',
];

const DEFAULT_MODEL = 'deepseek-chat';
const DEFAULT_UPSTREAM_URL = 'https://api.deepseek.com/v1/chat/completions';
const DEFAULT_RATE_LIMIT = 8;
const RATE_WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 32_768;
const MAX_HISTORY = 6;
const MAX_MESSAGE_CHARS = 800;
const MAX_CONTEXT_NODES = 6;
const MAX_CONTEXT_CHARS = 5200;

// In-memory sliding window rate limiter per Worker isolate.
const rateBuckets = new Map();

export function resetRateLimiterForTests() {
  rateBuckets.clear();
  resetFeedbackRateLimiterForTests();
}

function parseAllowedOrigins(env) {
  const raw = typeof env?.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS.trim() : '';
  if (!raw) return DEFAULT_ALLOWED_ORIGINS;
  return raw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter((item) => /^https?:\/\/[^/\s]+$/i.test(item));
}

function isServiceEnabled(env) {
  const flag = String(env?.AI_ENABLED ?? '').trim().toLowerCase();
  const key = String(env?.DEEPSEEK_API_KEY ?? '').trim();
  return flag === 'true' && key.length > 0;
}

function resolveModel(env) {
  const model = String(env?.DEEPSEEK_MODEL ?? '').trim();
  return model || DEFAULT_MODEL;
}

function resolveRateLimit(env) {
  const parsed = Number.parseInt(String(env?.RATE_LIMIT_PER_MIN ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 120 ? parsed : DEFAULT_RATE_LIMIT;
}

function corsHeaders(origin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonResponse(body, status, origin, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), ...extraHeaders },
  });
}

function checkRateLimit(ip, limit, now = Date.now()) {
  const key = ip || 'unknown';
  const cutoff = now - RATE_WINDOW_MS;
  const timestamps = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (timestamps.length >= limit) {
    const oldest = timestamps[0];
    const retryAfter = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000));
    rateBuckets.set(key, timestamps);
    return { allowed: false, retryAfter };
  }
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  if (rateBuckets.size > 1000) {
    for (const [bucketIp, list] of rateBuckets.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) rateBuckets.delete(bucketIp);
      else rateBuckets.set(bucketIp, fresh);
    }
  }
  return { allowed: true, retryAfter: 0 };
}

function buildSystemPrompt(contextNodes, currentLocation) {
  let budget = MAX_CONTEXT_CHARS;
  const blocks = [];

  for (const raw of contextNodes.slice(0, MAX_CONTEXT_NODES)) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 64) : '';
    const mapTitle = typeof raw.mapTitle === 'string' ? raw.mapTitle.trim().slice(0, 32) : '';
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : '';
    const path = Array.isArray(raw.path)
      ? raw.path
          .filter((item) => typeof item === 'string')
          .map((item) => item.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, 1200) : '';
    if (!id || !title || !text) continue;

    const locationLabel = [mapTitle, ...path].filter(Boolean).join(' / ');
    const block = `[节点 ${id}]${locationLabel ? `（${locationLabel}）` : ''}\n标题：${title}\n内容：${text}`;
    if (block.length > budget && blocks.length > 0) break;
    blocks.push(block);
    budget -= block.length;
  }

  const cleanLocation =
    typeof currentLocation === 'string' ? currentLocation.trim().slice(0, 120) : '';

  return [
    '你是「三张活地图 · 模型构建」网站的课程学习助手。',
    '回答要求：',
    '1. 优先依据下方提供的本站地图节点资料作答，保持简洁、清楚、客观。',
    '2. 如果资料中没有覆盖用户的问题，请明确说明“本站当前地图资料未收录该内容”，再按常识补充简短提示，不要把推测当成本站依据。',
    '3. 引用下方节点时，请用 [[node:节点id]] 的格式标注（例如 [[node:rag]]），方便页面生成跳转链接；只使用下方实际出现的节点 id。',
    '4. 避免冗长客套，优先分点说明。',
    cleanLocation ? `用户当前所在页面：${cleanLocation}` : '',
    '',
    '【本站相关节点资料】',
    blocks.join('\n\n'),
  ]
    .filter(Boolean)
    .join('\n');
}

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { error: '请求格式无效。' };
  }
  const rawMessages = payload.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return { error: '请输入问题后再发送。' };
  }

  const messages = [];
  for (const item of rawMessages.slice(-MAX_HISTORY)) {
    if (!item || typeof item !== 'object') return { error: '消息格式无效。' };
    const role = item.role === 'user' || item.role === 'assistant' ? item.role : null;
    const content = typeof item.content === 'string' ? item.content.trim() : '';
    if (!role || !content) return { error: '消息内容不能为空。' };
    if (content.length > MAX_MESSAGE_CHARS) {
      return { error: `单条问题不能超过 ${MAX_MESSAGE_CHARS} 字。` };
    }
    messages.push({ role, content });
  }

  if (messages[messages.length - 1]?.role !== 'user') {
    return { error: '最后一条消息必须为用户提问。' };
  }

  const contextNodes = Array.isArray(payload.contextNodes) ? payload.contextNodes : [];
  const currentLocation = typeof payload.currentLocation === 'string' ? payload.currentLocation : '';
  return { messages, contextNodes, currentLocation };
}

function validateClassifyPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { error: '请求格式无效。' };
  }
  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const summary = typeof payload.summary === 'string' ? payload.summary.trim() : '';
  if (Array.from(title).length < 2 || Array.from(title).length > 60) {
    return { error: '请先填写 2—60 字的卡片名称。' };
  }
  if (Array.from(summary).length < 5 || Array.from(summary).length > 600) {
    return { error: '请先填写 5—600 字的节点说明。' };
  }

  const rawMapId = typeof payload.mapId === 'string' ? payload.mapId.trim() : '';
  if (rawMapId && !FEEDBACK_MAPS.includes(rawMapId)) {
    return { error: '所属地图参数无效。' };
  }
  const rawPrev = typeof payload.prevNodeId === 'string' ? payload.prevNodeId.trim() : '';
  const rawNext = typeof payload.nextNodeId === 'string' ? payload.nextNodeId.trim() : '';
  if (rawPrev && !/^[a-z0-9-]+$/.test(rawPrev)) {
    return { error: '前置节点参数无效。' };
  }
  if (rawNext && !/^[a-z0-9-]+$/.test(rawNext)) {
    return { error: '后续节点参数无效。' };
  }

  const catalog = [];
  if (Array.isArray(payload.catalog)) {
    for (const item of payload.catalog.slice(0, 80)) {
      if (!item || typeof item !== 'object') continue;
      const mapId = typeof item.mapId === 'string' ? item.mapId.trim() : '';
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      const nodeTitle = typeof item.title === 'string' ? item.title.trim().slice(0, 60) : '';
      const path = Array.isArray(item.path)
        ? item.path.filter((p) => typeof p === 'string').map((p) => p.trim().slice(0, 30)).filter(Boolean).slice(0, 3)
        : [];
      if (FEEDBACK_MAPS.includes(mapId) && ACTIVE_TARGETS.has(`${mapId}:${id}`) && nodeTitle) {
        catalog.push({ mapId, id, title: nodeTitle, path });
      }
    }
  }

  return {
    title,
    summary,
    mapId: rawMapId || null,
    prevNodeId: rawPrev || null,
    nextNodeId: rawNext || null,
    catalog,
  };
}

function buildClassifySystemPrompt(catalog) {
  const byMap = { domain: [], ecosystem: [], cognition: [] };
  if (catalog.length > 0) {
    for (const item of catalog) {
      const pathLabel = item.path.length ? `（${item.path.join('/')}）` : '';
      byMap[item.mapId].push(`- ${item.id}: ${item.title}${pathLabel}`);
    }
  } else {
    for (const key of ACTIVE_TARGETS) {
      const [mapId, nodeId] = key.split(':');
      if (nodeId && byMap[mapId]) byMap[mapId].push(`- ${nodeId}`);
    }
  }

  return [
    '你是「三张活地图 · 模型构建」的地图结构归类助手。用户正在申请新增一张知识卡片节点，请你判断它最适合放进哪张地图，以及应该衔接哪个前置节点（上游）和后续节点（下游）。',
    '三张地图分工：',
    '- domain（领域地图）：模型核心概念、任务、数据、训练、微调、RAG、推理、部署、监控等技术方法与原理。',
    '- ecosystem（生态地图）：模型家族、开源社区、推理框架、托管 API 平台、评测工具、成本与协作角色。',
    '- cognition（认知地图）：工程思维视角、分析判断方法、学习习惯、依据核对与迭代修正。',
    '',
    '【现有合法节点清单（只能从对应地图中选用下列 id）】',
    '## domain（领域地图）',
    byMap.domain.join('\n'),
    '',
    '## ecosystem（生态地图）',
    byMap.ecosystem.join('\n'),
    '',
    '## cognition（认知地图）',
    byMap.cognition.join('\n'),
    '',
    '输出要求：',
    '1. 严格只输出一个 JSON 对象，不要包含额外解释或 Markdown 代码块：',
    '   {"mapId":"domain|ecosystem|cognition","prevNodeId":"节点id或null","nextNodeId":"节点id或null","reason":"一句话说明归类与前后衔接理由（不超过60字）"}',
    '2. 如果用户已指定 mapId、prevNodeId 或 nextNodeId，请尽量尊重已指定项，只补全缺失项。',
    '3. prevNodeId 和 nextNodeId 必须来自所选 mapId 的现有节点清单（或为 null），且两者不能相同。',
  ].join('\n');
}

function parseJsonObject(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function handleClassifyNode(request, env, matchedOrigin, deps) {
  const runFetch = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;

  if (!isServiceEnabled(env)) {
    return jsonResponse(
      { error: { code: 'AI_DISABLED', message: 'AI 助手当前未开放，请手动选择所属地图和前后链接。' } },
      503,
      matchedOrigin,
    );
  }

  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return jsonResponse(
      { error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '请求体必须为 JSON。' } },
      415,
      matchedOrigin,
    );
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return jsonResponse(
      { error: { code: 'PAYLOAD_TOO_LARGE', message: '请求内容过长，请精简后再试。' } },
      413,
      matchedOrigin,
    );
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return jsonResponse(
      { error: { code: 'INVALID_JSON', message: '请求体不是有效的 JSON。' } },
      400,
      matchedOrigin,
    );
  }

  const validated = validateClassifyPayload(parsedBody);
  if (validated.error) {
    return jsonResponse(
      { error: { code: 'INVALID_INPUT', message: validated.error } },
      400,
      matchedOrigin,
    );
  }

  const clientIp = request.headers.get('CF-Connecting-IP') ?? 'anonymous';
  const rate = checkRateLimit(clientIp, resolveRateLimit(env), now());
  if (!rate.allowed) {
    return jsonResponse(
      { error: { code: 'RATE_LIMITED', message: `AI 归类请求过于频繁，请在 ${rate.retryAfter} 秒后再试。` } },
      429,
      matchedOrigin,
      { 'Retry-After': String(rate.retryAfter) },
    );
  }

  const apiKey = String(env.DEEPSEEK_API_KEY).trim();
  const model = resolveModel(env);
  const upstreamUrl = String(env.DEEPSEEK_UPSTREAM_URL ?? '').trim() || DEFAULT_UPSTREAM_URL;
  const systemPrompt = buildClassifySystemPrompt(validated.catalog);
  const userPrompt = [
    `卡片名称：${validated.title}`,
    `节点说明：${validated.summary}`,
    validated.mapId ? `用户已选所属地图：${validated.mapId}` : '用户未指定所属地图，请帮忙判断。',
    validated.prevNodeId ? `用户已选前置节点：${validated.prevNodeId}` : '用户未指定前置节点，请推荐最合适的上游节点（如无合适可返回 null）。',
    validated.nextNodeId ? `用户已选后续节点：${validated.nextNodeId}` : '用户未指定后续节点，请推荐最合适的下游节点（如无合适可返回 null）。',
  ].join('\n');

  let upstream;
  try {
    upstream = await runFetch(upstreamUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 300,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
  } catch {
    return jsonResponse(
      { error: { code: 'UPSTREAM_UNREACHABLE', message: '暂时无法连接 AI 归类服务，请手动选择或稍后重试。' } },
      502,
      matchedOrigin,
    );
  }

  const upstreamText = await upstream.text();
  let upstreamJson = null;
  try {
    upstreamJson = upstreamText ? JSON.parse(upstreamText) : null;
  } catch {
    // Non-JSON response from upstream.
  }

  if (!upstream.ok) {
    if (upstream.status === 401 || upstream.status === 402 || upstream.status === 403) {
      return jsonResponse(
        { error: { code: 'UPSTREAM_AUTH', message: 'AI 归类服务鉴权或余额异常，请手动选择。' } },
        503,
        matchedOrigin,
      );
    }
    if (upstream.status === 429) {
      return jsonResponse(
        { error: { code: 'UPSTREAM_RATE_LIMITED', message: '当前 AI 归类请求较多，请稍后再试。' } },
        429,
        matchedOrigin,
      );
    }
    return jsonResponse(
      { error: { code: 'UPSTREAM_ERROR', message: 'AI 归类服务暂时异常，请手动选择或稍后重试。' } },
      502,
      matchedOrigin,
    );
  }

  const content = upstreamJson?.choices?.[0]?.message?.content;
  const suggestion = parseJsonObject(content);
  if (!suggestion) {
    return jsonResponse(
      { error: { code: 'EMPTY_RESPONSE', message: 'AI 未返回有效归类结果，请重试或手动选择。' } },
      502,
      matchedOrigin,
    );
  }

  const suggestedMap = typeof suggestion.mapId === 'string' && FEEDBACK_MAPS.includes(suggestion.mapId.trim())
    ? suggestion.mapId.trim()
    : 'domain';
  const finalMapId = validated.mapId ?? suggestedMap;

  const isValidNode = (candidate) =>
    typeof candidate === 'string' && ACTIVE_TARGETS.has(`${finalMapId}:${candidate.trim()}`);

  const finalPrev =
    validated.prevNodeId && isValidNode(validated.prevNodeId)
      ? validated.prevNodeId
      : isValidNode(suggestion.prevNodeId)
        ? suggestion.prevNodeId.trim()
        : null;

  let finalNext =
    validated.nextNodeId && isValidNode(validated.nextNodeId)
      ? validated.nextNodeId
      : isValidNode(suggestion.nextNodeId)
        ? suggestion.nextNodeId.trim()
        : null;
  if (finalNext && finalNext === finalPrev) {
    finalNext = null;
  }

  const rawReason = typeof suggestion.reason === 'string' ? suggestion.reason.replace(/\s+/g, ' ').trim() : '';
  const reason = rawReason ? Array.from(rawReason).slice(0, 120).join('') : '已结合三张地图现有节点结构完成归类。';

  return jsonResponse(
    { mapId: finalMapId, prevNodeId: finalPrev, nextNodeId: finalNext, reason, model },
    200,
    matchedOrigin,
  );
}

export async function handleRequest(request, env = {}, deps = {}) {
  const runFetch = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;

  const allowedOrigins = parseAllowedOrigins(env);
  const originHeader = request.headers.get('Origin')?.trim() ?? '';
  const originAllowed = !originHeader || allowedOrigins.includes(originHeader);
  const matchedOrigin = originHeader && originAllowed ? originHeader : '';

  if (!originAllowed) {
    return jsonResponse(
      { error: { code: 'ORIGIN_NOT_ALLOWED', message: '当前网站来源未获准访问问答服务。' } },
      403,
      '',
    );
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (pathname === '/feedback' || pathname.startsWith('/feedback/')) {
    return handleFeedbackRequest(request, env, matchedOrigin, deps);
  }

  if (pathname === '/community-nodes') {
    return handleCommunityNodesRequest(request, env, matchedOrigin);
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(matchedOrigin) });
  }

  if (request.method === 'GET' && (pathname === '/' || pathname === '/status')) {
    const enabled = isServiceEnabled(env);
    return jsonResponse(
      { enabled, model: enabled ? resolveModel(env) : null, feedback: Boolean(env?.FEEDBACK_DB) },
      200,
      matchedOrigin,
    );
  }

  if (pathname === '/classify-node') {
    if (request.method !== 'POST') {
      return jsonResponse(
        { error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法。' } },
        405,
        matchedOrigin,
      );
    }
    return handleClassifyNode(request, env, matchedOrigin, deps);
  }

  if (request.method !== 'POST' || (pathname !== '/' && pathname !== '/ask')) {
    return jsonResponse(
      { error: { code: 'NOT_FOUND', message: '不支持的请求路径或方法。' } },
      pathname === '/' || pathname === '/ask' ? 405 : 404,
      matchedOrigin,
    );
  }

  if (!isServiceEnabled(env)) {
    return jsonResponse(
      { error: { code: 'AI_DISABLED', message: 'AI 问答当前未开放。' } },
      503,
      matchedOrigin,
    );
  }

  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return jsonResponse(
      { error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '请求体必须为 JSON。' } },
      415,
      matchedOrigin,
    );
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return jsonResponse(
      { error: { code: 'PAYLOAD_TOO_LARGE', message: '请求内容过长，请精简后再试。' } },
      413,
      matchedOrigin,
    );
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return jsonResponse(
      { error: { code: 'INVALID_JSON', message: '请求体不是有效的 JSON。' } },
      400,
      matchedOrigin,
    );
  }

  const validated = validatePayload(parsedBody);
  if (validated.error) {
    return jsonResponse(
      { error: { code: 'INVALID_INPUT', message: validated.error } },
      400,
      matchedOrigin,
    );
  }

  const clientIp = request.headers.get('CF-Connecting-IP') ?? 'anonymous';
  const rate = checkRateLimit(clientIp, resolveRateLimit(env), now());
  if (!rate.allowed) {
    return jsonResponse(
      { error: { code: 'RATE_LIMITED', message: `提问过于频繁，请在 ${rate.retryAfter} 秒后再试。` } },
      429,
      matchedOrigin,
      { 'Retry-After': String(rate.retryAfter) },
    );
  }

  const apiKey = String(env.DEEPSEEK_API_KEY).trim();
  const model = resolveModel(env);
  const upstreamUrl = String(env.DEEPSEEK_UPSTREAM_URL ?? '').trim() || DEFAULT_UPSTREAM_URL;
  const systemPrompt = buildSystemPrompt(validated.contextNodes, validated.currentLocation);

  let upstream;
  try {
    upstream = await runFetch(upstreamUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_tokens: 700,
        messages: [{ role: 'system', content: systemPrompt }, ...validated.messages],
      }),
    });
  } catch {
    return jsonResponse(
      { error: { code: 'UPSTREAM_UNREACHABLE', message: '暂时无法连接 DeepSeek 服务，请稍后重试。' } },
      502,
      matchedOrigin,
    );
  }

  const upstreamText = await upstream.text();
  let upstreamJson = null;
  try {
    upstreamJson = upstreamText ? JSON.parse(upstreamText) : null;
  } catch {
    // Non-JSON response from upstream.
  }

  if (!upstream.ok) {
    if (upstream.status === 401 || upstream.status === 402 || upstream.status === 403) {
      return jsonResponse(
        { error: { code: 'UPSTREAM_AUTH', message: '问答服务鉴权或余额异常，请联系维护者。' } },
        503,
        matchedOrigin,
      );
    }
    if (upstream.status === 429) {
      return jsonResponse(
        { error: { code: 'UPSTREAM_RATE_LIMITED', message: '当前提问人数较多，请稍后再试。' } },
        429,
        matchedOrigin,
      );
    }
    return jsonResponse(
      { error: { code: 'UPSTREAM_ERROR', message: '模型服务暂时异常，请稍后重试。' } },
      502,
      matchedOrigin,
    );
  }

  const answer = upstreamJson?.choices?.[0]?.message?.content?.trim();
  if (!answer) {
    return jsonResponse(
      { error: { code: 'EMPTY_RESPONSE', message: '模型未返回有效回答，请重试。' } },
      502,
      matchedOrigin,
    );
  }

  return jsonResponse({ answer, model }, 200, matchedOrigin);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
