// Cloudflare Worker: Unified backend for Three Living Maps (三张活地图).
//   - GET  /, /status       : Service health & AI toggle status
//   - POST /, /ask          : DeepSeek AI Q&A proxy (guarded by AI_ENABLED + DEEPSEEK_API_KEY)
//   - GET  /feedback        : Public feedback list with filters & pagination (Cloudflare D1)
//   - GET  /feedback/FB-... : Single public feedback detail (Cloudflare D1)
//   - POST /feedback        : Submit public feedback with idempotency & rate limit (Cloudflare D1)
//
// Configure Environment Variables / Secrets in Worker Settings:
//   - DEEPSEEK_API_KEY (Secret)  : Your DeepSeek API Key (never committed to Git).
//   - AI_ENABLED       (Variable): "true" to open AI Q&A; anything else (e.g. "false") closes it instantly.
//   - ALLOWED_ORIGINS  (Variable): Comma-separated origins, default allows GitHub Pages & localhost.
//   - DEEPSEEK_MODEL   (Variable): Optional, default "deepseek-chat".
//   - RATE_LIMIT_PER_MIN (Var)   : Optional, default "8" AI requests/min per IP.
//   - FEEDBACK_DB      (D1 Bind) : Cloudflare D1 database bound in wrangler.toml [[d1_databases]].

import { handleFeedbackRequest, resetFeedbackRateLimiterForTests } from './feedback-d1.js';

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
