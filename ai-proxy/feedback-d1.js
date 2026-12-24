// Cloudflare D1 feedback backend matching website/src/lib/feedback-contract.ts.
// Routes:
//   GET  /feedback         -> 200 { items, nextCursor }
//   GET  /feedback/FB-UUID -> 200 { item }
//   POST /feedback         -> 201 { item } (200 on idempotent replay, 409 on conflict)
//   GET  /community-nodes  -> 200 { nodes } (approved node requests where status = '已完成')

import { ACTIVE_TARGETS } from './targets.js';

export const FEEDBACK_TYPES = ['内容错误', '链接问题', '使用体验', '其他建议'];
export const FEEDBACK_STATUSES = ['待核实', '已采纳待修改', '已完成', '暂不采纳'];
export const FEEDBACK_MAPS = ['domain', 'ecosystem', 'cognition'];
export const FEEDBACK_ID_RE = /^FB-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const RELEASE_VERSION_RE = /^v\d+\.\d+$/;
const NODE_ID_RE = /^[a-z0-9-]+$/;
const IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9-]{16,100}$/;
const MAX_FEEDBACK_BODY_BYTES = 16_000;
const FEEDBACK_RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60_000;

const feedbackRateBuckets = new Map();

export function resetFeedbackRateLimiterForTests() {
  feedbackRateBuckets.clear();
}

const codepoints = (value) => Array.from(value).length;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(obj, allowed) {
  return isPlainObject(obj) && Object.keys(obj).every((key) => allowed.includes(key));
}

function isValidIsoDate(value) {
  return typeof value === 'string' && DATE_RE.test(value) && new Date(value).toISOString() === value;
}

function isValidPublicUrl(value) {
  if (typeof value !== 'string' || /\s/.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function validateInput(raw) {
  if (!hasOnlyKeys(raw, ['target', 'type', 'content', 'nickname', 'referenceUrl'])) {
    return { error: '反馈信息无效，请检查内容与链接。' };
  }
  if (!hasOnlyKeys(raw.target, ['mapId', 'nodeId'])) {
    return { error: '请选择当前有效的地图或知识点。' };
  }
  const mapId = raw.target.mapId;
  const nodeId = raw.target.nodeId;
  if (!FEEDBACK_MAPS.includes(mapId)) {
    return { error: '请选择当前有效的地图或知识点。' };
  }
  if (nodeId !== undefined && (typeof nodeId !== 'string' || !NODE_ID_RE.test(nodeId))) {
    return { error: '请选择当前有效的地图或知识点。' };
  }
  const targetKey = `${mapId}:${nodeId ?? ''}`;
  if (!ACTIVE_TARGETS.has(targetKey)) {
    return { error: '请选择当前有效的地图或知识点。' };
  }
  if (!FEEDBACK_TYPES.includes(raw.type) || typeof raw.content !== 'string') {
    return { error: '反馈信息无效，请检查内容与链接。' };
  }
  const content = raw.content.trim();
  if (codepoints(content) < 5 || codepoints(content) > 1000) {
    return { error: '反馈内容需要5—1000字。' };
  }

  let nickname;
  if (raw.nickname !== undefined) {
    if (typeof raw.nickname !== 'string') return { error: '昵称格式无效。' };
    const trimmed = raw.nickname.trim();
    if (trimmed) {
      if (codepoints(trimmed) > 20) return { error: '昵称最多20字。' };
      nickname = trimmed;
    }
  }

  let referenceUrl;
  if (raw.referenceUrl !== undefined) {
    if (typeof raw.referenceUrl !== 'string') return { error: '参考链接格式无效。' };
    const trimmed = raw.referenceUrl.trim();
    if (trimmed) {
      if (codepoints(trimmed) > 2048 || !isValidPublicUrl(trimmed)) {
        return { error: '参考链接需为有效的HTTP或HTTPS地址，最多2048字符。' };
      }
      referenceUrl = trimmed;
    }
  }

  return {
    data: {
      target: nodeId ? { mapId, nodeId } : { mapId },
      type: raw.type,
      content,
      ...(nickname ? { nickname } : {}),
      ...(referenceUrl ? { referenceUrl } : {}),
    },
  };
}

function projectRow(row) {
  if (!row || Number(row.is_public) !== 1) return null;
  if (
    !FEEDBACK_ID_RE.test(String(row.id ?? '')) ||
    !FEEDBACK_MAPS.includes(row.map_id) ||
    !FEEDBACK_TYPES.includes(row.type) ||
    !FEEDBACK_STATUSES.includes(row.status) ||
    !isValidIsoDate(row.created_at)
  ) {
    return null;
  }
  const item = {
    id: row.id,
    target: row.node_id ? { mapId: row.map_id, nodeId: row.node_id } : { mapId: row.map_id },
    type: row.type,
    content: row.content,
    createdAt: row.created_at,
    status: row.status,
  };
  if (typeof row.nickname === 'string' && row.nickname.trim()) item.nickname = row.nickname.trim();
  if (typeof row.reference_url === 'string' && row.reference_url.trim()) {
    item.referenceUrl = row.reference_url.trim();
  }
  if (typeof row.reply === 'string' && row.reply.trim() && codepoints(row.reply) <= 10000) {
    item.reply = row.reply;
  }
  if (typeof row.resolution === 'string' && row.resolution.trim() && codepoints(row.resolution) <= 10000) {
    item.resolution = row.resolution;
  }
  if (typeof row.release_version === 'string' && RELEASE_VERSION_RE.test(row.release_version.trim())) {
    item.releaseVersion = row.release_version.trim();
  }
  return item;
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeCursor(lastItem, filters) {
  return toBase64Url(JSON.stringify({ createdAt: lastItem.createdAt, id: lastItem.id, filters }));
}

function decodeCursor(raw, filters) {
  if (!raw) return null;
  if (typeof raw !== 'string' || raw.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    return { error: '分页位置无效，请重新查询。' };
  }
  try {
    const parsed = JSON.parse(fromBase64Url(raw));
    if (
      !parsed ||
      !isValidIsoDate(parsed.createdAt) ||
      !FEEDBACK_ID_RE.test(String(parsed.id ?? '')) ||
      JSON.stringify(parsed.filters ?? {}) !== JSON.stringify(filters)
    ) {
      return { error: '分页筛选已改变，请重新查询。' };
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    return { error: '分页位置无效，请重新查询。' };
  }
}

function checkFeedbackRateLimit(ip, now) {
  const key = ip || 'anonymous';
  const cutoff = now - RATE_WINDOW_MS;
  const list = (feedbackRateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (list.length >= FEEDBACK_RATE_LIMIT) {
    const retryAfter = Math.max(1, Math.ceil((list[0] + RATE_WINDOW_MS - now) / 1000));
    feedbackRateBuckets.set(key, list);
    return { allowed: false, retryAfter };
  }
  list.push(now);
  feedbackRateBuckets.set(key, list);
  return { allowed: true, retryAfter: 0 };
}

function feedbackCorsHeaders(origin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Accept, Content-Type, Idempotency-Key';
    headers['Access-Control-Expose-Headers'] = 'Retry-After';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function respond(body, status, origin, extra = {}) {
  if (status === 204) {
    return new Response(null, { status: 204, headers: { ...feedbackCorsHeaders(origin), ...extra } });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...feedbackCorsHeaders(origin), ...extra },
  });
}

function fail(status, code, message, origin, extra = {}) {
  return respond({ error: { code, message } }, status, origin, extra);
}

const SELECT_PUBLIC_COLS =
  'id, map_id, node_id, type, content, nickname, reference_url, created_at, status, reply, resolution, release_version, is_public';
const NODE_REQUEST_PREFIX = '【申请添加节点】';

function extractNodeIdFromLine(line, mapId) {
  if (!line || line === '暂未指定') return null;
  const match = line.match(/\(([a-z0-9-]+)\)\s*$/);
  const candidate = match ? match[1] : (NODE_ID_RE.test(line) ? line : null);
  if (!candidate || !ACTIVE_TARGETS.has(`${mapId}:${candidate}`)) return null;
  return candidate;
}

function projectCommunityNode(row) {
  if (!row || Number(row.is_public) !== 1 || row.status !== '已完成') return null;
  const feedbackId = String(row.id ?? '');
  if (!FEEDBACK_ID_RE.test(feedbackId) || !FEEDBACK_MAPS.includes(row.map_id) || !isValidIsoDate(row.created_at)) {
    return null;
  }
  const content = typeof row.content === 'string' ? row.content : '';
  if (!content.startsWith(NODE_REQUEST_PREFIX)) return null;
  const lines = content.split('\n');
  const title = lines[0].slice(NODE_REQUEST_PREFIX.length).trim();
  if (!title) return null;

  let prevNodeId = null;
  let nextNodeId = null;
  let classifyNote;
  let summaryStart = -1;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('前置链接：')) prevNodeId = extractNodeIdFromLine(line.slice('前置链接：'.length).trim(), row.map_id);
    else if (line.startsWith('后续链接：')) nextNodeId = extractNodeIdFromLine(line.slice('后续链接：'.length).trim(), row.map_id);
    else if (line.startsWith('归类方式：')) classifyNote = line.slice('归类方式：'.length).trim() || undefined;
    else if (line === '节点说明：') {
      summaryStart = i + 1;
      break;
    }
  }
  if (prevNodeId && nextNodeId === prevNodeId) nextNodeId = null;
  const summary = (summaryStart >= 0 ? lines.slice(summaryStart).join('\n') : lines.slice(1).join('\n')).trim();
  if (!summary) return null;

  const shortId = feedbackId.slice(3, 11).toLowerCase();
  const node = {
    id: `community-${shortId}`,
    feedbackId,
    mapId: row.map_id,
    title,
    summary,
    prevNodeId,
    nextNodeId,
    createdAt: row.created_at,
  };
  if (classifyNote) node.classifyNote = classifyNote;
  if (typeof row.nickname === 'string' && row.nickname.trim()) node.nickname = row.nickname.trim();
  if (typeof row.reference_url === 'string' && isValidPublicUrl(row.reference_url.trim())) {
    node.referenceUrl = row.reference_url.trim();
  }
  return node;
}

export async function handleCommunityNodesRequest(request, env, matchedOrigin) {
  if (request.method === 'OPTIONS') {
    return respond(null, 204, matchedOrigin);
  }
  if (request.method !== 'GET') {
    return fail(405, 'METHOD_NOT_ALLOWED', '不支持的请求方法。', matchedOrigin);
  }
  const db = env?.FEEDBACK_DB;
  if (!db) {
    return respond({ nodes: [] }, 200, matchedOrigin);
  }

  const url = new URL(request.url);
  for (const key of url.searchParams.keys()) {
    if (key !== 'map') {
      return fail(400, 'INVALID_INPUT', '筛选参数无效。', matchedOrigin);
    }
  }
  const map = url.searchParams.get('map') ?? '';
  if (map && !FEEDBACK_MAPS.includes(map)) {
    return fail(400, 'INVALID_INPUT', '地图筛选参数无效。', matchedOrigin);
  }

  try {
    const conditions = ['is_public = 1', "status = '已完成'", "content LIKE '【申请添加节点】%'"];
    const params = [];
    if (map) {
      conditions.push('map_id = ?');
      params.push(map);
    }
    const sql = `SELECT ${SELECT_PUBLIC_COLS} FROM feedback WHERE ${conditions.join(' AND ')} ORDER BY created_at ASC, id ASC LIMIT 100`;
    const result = await db.prepare(sql).bind(...params).all();
    const rows = Array.isArray(result?.results) ? result.results : [];
    const nodes = rows.map(projectCommunityNode).filter(Boolean);
    return respond({ nodes }, 200, matchedOrigin);
  } catch {
    return fail(503, 'SERVICE_UNAVAILABLE', '动态节点服务暂时不可用。', matchedOrigin);
  }
}

export async function handleFeedbackRequest(request, env, matchedOrigin, deps = {}) {
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? (() => crypto.randomUUID());

  if (request.method === 'OPTIONS') {
    return respond(null, 204, matchedOrigin);
  }

  const db = env?.FEEDBACK_DB;
  if (!db) {
    return fail(503, 'SERVICE_UNAVAILABLE', '共享反馈服务尚未完成数据库绑定。', matchedOrigin);
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '');
  const id = pathname.startsWith('/feedback/') ? decodeURIComponent(pathname.slice('/feedback/'.length)) : null;

  if (pathname !== '/feedback' && !(id && FEEDBACK_ID_RE.test(id))) {
    return fail(404, 'NOT_FOUND', '反馈接口不存在。', matchedOrigin);
  }

  if (request.method !== 'GET' && request.method !== 'POST') {
    return fail(405, 'METHOD_NOT_ALLOWED', '访客不能修改、回复或删除反馈。', matchedOrigin);
  }
  if (id && request.method !== 'GET') {
    return fail(405, 'METHOD_NOT_ALLOWED', '访客不能修改、回复或删除反馈。', matchedOrigin);
  }

  try {
    if (request.method === 'GET' && id) {
      if ([...url.searchParams.keys()].length > 0) {
        return fail(400, 'INVALID_INPUT', '查询参数无效。', matchedOrigin);
      }
      const row = await db
        .prepare(`SELECT ${SELECT_PUBLIC_COLS} FROM feedback WHERE id = ? AND is_public = 1`)
        .bind(id)
        .first();
      const item = projectRow(row);
      if (!item) return fail(404, 'NOT_FOUND', '这条反馈不存在或暂未公开。', matchedOrigin);
      return respond({ item }, 200, matchedOrigin);
    }

    if (request.method === 'GET') {
      const allowedQuery = ['map', 'type', 'status', 'cursor'];
      for (const key of url.searchParams.keys()) {
        if (!allowedQuery.includes(key)) {
          return fail(400, 'INVALID_INPUT', '筛选参数无效。', matchedOrigin);
        }
      }
      const filters = {};
      const map = url.searchParams.get('map') ?? '';
      const type = url.searchParams.get('type') ?? '';
      const status = url.searchParams.get('status') ?? '';
      const rawCursor = url.searchParams.get('cursor') ?? '';

      if (map) {
        if (!FEEDBACK_MAPS.includes(map)) return fail(400, 'INVALID_INPUT', '地图筛选参数无效。', matchedOrigin);
        filters.map = map;
      }
      if (type) {
        if (!FEEDBACK_TYPES.includes(type)) return fail(400, 'INVALID_INPUT', '类型筛选参数无效。', matchedOrigin);
        filters.type = type;
      }
      if (status) {
        if (!FEEDBACK_STATUSES.includes(status)) return fail(400, 'INVALID_INPUT', '状态筛选参数无效。', matchedOrigin);
        filters.status = status;
      }

      const cursor = decodeCursor(rawCursor, filters);
      if (cursor?.error) {
        return fail(400, 'INVALID_INPUT', cursor.error, matchedOrigin);
      }

      const conditions = ['is_public = 1'];
      const params = [];
      if (filters.map) {
        conditions.push('map_id = ?');
        params.push(filters.map);
      }
      if (filters.type) {
        conditions.push('type = ?');
        params.push(filters.type);
      }
      if (filters.status) {
        conditions.push('status = ?');
        params.push(filters.status);
      }
      if (cursor) {
        conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
        params.push(cursor.createdAt, cursor.createdAt, cursor.id);
      }

      const sql = `SELECT ${SELECT_PUBLIC_COLS} FROM feedback WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT 21`;
      const result = await db.prepare(sql).bind(...params).all();
      const rows = Array.isArray(result?.results) ? result.results : [];
      const pageRows = rows.slice(0, 20);
      const items = pageRows.map(projectRow).filter(Boolean);
      const nextCursor = rows.length > 20 && items.length > 0 ? encodeCursor(items[items.length - 1], filters) : null;
      return respond({ items, nextCursor }, 200, matchedOrigin);
    }

    // POST /feedback
    if ([...url.searchParams.keys()].length > 0) {
      return fail(400, 'INVALID_INPUT', '提交请求不接受查询参数。', matchedOrigin);
    }
    const contentType = (request.headers.get('Content-Type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return fail(415, 'UNSUPPORTED_MEDIA_TYPE', '请使用JSON提交反馈。', matchedOrigin);
    }
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? '';
    if (!IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
      return fail(400, 'INVALID_INPUT', '提交请求标识无效，请刷新页面重试。', matchedOrigin);
    }

    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_FEEDBACK_BODY_BYTES) {
      return fail(413, 'PAYLOAD_TOO_LARGE', '提交内容过长，请缩短后重试。', matchedOrigin);
    }
    let parsedBody;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      return fail(400, 'INVALID_INPUT', '请求体不是有效的 JSON。', matchedOrigin);
    }

    const validated = validateInput(parsedBody);
    if (validated.error) {
      return fail(400, 'INVALID_INPUT', validated.error, matchedOrigin);
    }
    const input = validated.data;
    const requestHash = await sha256Hex(JSON.stringify(input));

    // Check idempotency BEFORE rate limit so retries never consume extra slots.
    const existing = await db
      .prepare(`SELECT ${SELECT_PUBLIC_COLS}, request_hash FROM feedback WHERE request_key = ?`)
      .bind(idempotencyKey)
      .first();

    if (existing) {
      if (existing.request_hash !== requestHash) {
        return fail(409, 'IDEMPOTENCY_CONFLICT', '这次提交与先前请求不一致，请重新提交。', matchedOrigin);
      }
      const item = projectRow(existing);
      if (!item) return fail(404, 'NOT_FOUND', '这条反馈不存在或暂未公开。', matchedOrigin);
      return respond({ item }, 200, matchedOrigin);
    }

    const clientIp = request.headers.get('CF-Connecting-IP') ?? 'anonymous';
    const rate = checkFeedbackRateLimit(clientIp, now());
    if (!rate.allowed) {
      return fail(429, 'RATE_LIMITED', `提交过于频繁，请在 ${rate.retryAfter} 秒后重试。`, matchedOrigin, {
        'Retry-After': String(rate.retryAfter),
      });
    }

    const newId = `FB-${uuid()}`;
    const createdAt = new Date(now()).toISOString();

    try {
      await db
        .prepare(
          `INSERT INTO feedback (id, map_id, node_id, type, content, nickname, reference_url, created_at, status, is_public, request_key, request_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, '待核实', 1, ?, ?)`,
        )
        .bind(
          newId,
          input.target.mapId,
          input.target.nodeId ?? null,
          input.type,
          input.content,
          input.nickname ?? null,
          input.referenceUrl ?? null,
          createdAt,
          idempotencyKey,
          requestHash,
        )
        .run();
    } catch (insertError) {
      // Handle rare concurrent idempotency race.
      const raced = await db
        .prepare(`SELECT ${SELECT_PUBLIC_COLS}, request_hash FROM feedback WHERE request_key = ?`)
        .bind(idempotencyKey)
        .first();
      if (raced) {
        if (raced.request_hash !== requestHash) {
          return fail(409, 'IDEMPOTENCY_CONFLICT', '这次提交与先前请求不一致，请重新提交。', matchedOrigin);
        }
        const item = projectRow(raced);
        if (!item) return fail(404, 'NOT_FOUND', '这条反馈不存在或暂未公开。', matchedOrigin);
        return respond({ item }, 200, matchedOrigin);
      }
      throw insertError;
    }

    const createdItem = {
      id: newId,
      target: input.target,
      type: input.type,
      content: input.content,
      ...(input.nickname ? { nickname: input.nickname } : {}),
      ...(input.referenceUrl ? { referenceUrl: input.referenceUrl } : {}),
      createdAt,
      status: '待核实',
    };
    return respond({ item: createdItem }, 201, matchedOrigin);
  } catch {
    return fail(503, 'SERVICE_UNAVAILABLE', '共享反馈服务暂时不可用，请稍后重试。', matchedOrigin);
  }
}
