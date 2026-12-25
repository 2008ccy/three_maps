import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { load } from 'cheerio';
import { buildAiCorpus, parseCitations, retrieveNodes } from '../src/lib/ai/corpus.ts';
import { aiServiceConfig } from '../src/lib/ai/config.ts';
import { AiClientError, askMapAi, buildProxyPayload, checkAiStatus, classifyNodeWithAi } from '../src/lib/ai/client.ts';
import { createInitialPets, resolveDropStack, stackHeadY, stepPets } from '../src/lib/ai/pet-physics.ts';
import { handleRequest, resetRateLimiterForTests } from '../../ai-proxy/cloudflare-worker.js';
import { createFeedbackClient } from '../src/lib/feedback-client.ts';
import { feedbackInputSchema } from '../src/lib/feedback-contract.ts';
import { feedbackCatalogNodes } from '../src/lib/feedback-targets.ts';
import { buildNodeRequestInput, formatNodeRequestContent, parseNodeRequestContent } from '../src/lib/node-request.ts';
import { fetchCommunityNodes, mergeCommunityNodes } from '../src/lib/community-nodes.ts';
import { maps } from '../src/lib/maps/content.ts';
import { buildAtlas, buildExpandedGraph } from '../src/lib/maps/expanded-graph.ts';

function createMemoryD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('../ai-proxy/d1-schema.sql', 'utf8'));
  return {
    sqlite,
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      return {
        bind(...params) {
          return {
            async first() {
              return stmt.get(...params) ?? null;
            },
            async all() {
              return { results: stmt.all(...params) };
            },
            async run() {
              return { meta: stmt.run(...params) };
            },
          };
        },
      };
    },
  };
}

test('pure-cloud AI service config validates proxy URLs and defaults to disabled when unset', () => {
  assert.equal(aiServiceConfig(undefined).configured, false);
  assert.equal(aiServiceConfig('').configured, false);
  assert.equal(aiServiceConfig('http://evil.example.com').configured, false);
  assert.equal(aiServiceConfig('https://user:pass@worker.example.dev').configured, false);
  assert.equal(aiServiceConfig('https://worker.example.dev/?key=secret').configured, false);

  const prod = aiServiceConfig('https://three-maps-ai.example.workers.dev/');
  assert.equal(prod.configured, true);
  assert.equal(prod.baseUrl, 'https://three-maps-ai.example.workers.dev');

  const local = aiServiceConfig('http://127.0.0.1:8787/');
  assert.equal(local.configured, true);
  assert.equal(local.baseUrl, 'http://127.0.0.1:8787');
});

test('AI corpus covers all active nodes and static export emits out/api/ai-corpus.json', () => {
  const corpus = buildAiCorpus();
  assert.equal(corpus.nodes.length, 59);
  for (const node of corpus.nodes) {
    assert.match(node.url, /^\/docs\/(domain|ecosystem|cognition)\/#node-[a-z0-9-]+$/);
    assert.ok(node.title.length > 0 && node.text.length > 0, node.id);
  }
  assert.equal(existsSync('out/api/ai-corpus.json'), true);
  const exported = JSON.parse(readFileSync('out/api/ai-corpus.json', 'utf8'));
  assert.equal(exported.nodes.length, 59);
});

test('retrieval matches relevant map nodes and prioritizes the current node', () => {
  const { nodes } = buildAiCorpus();
  const ragHits = retrieveNodes(nodes, 'RAG 检索增强怎样给回答找依据');
  assert.equal(ragHits[0]?.id, 'rag');

  const loraHits = retrieveNodes(nodes, 'LoRA 参数适配');
  assert.equal(loraHits[0]?.id, 'lora');

  const contextual = retrieveNodes(nodes, '这个概念怎么理解', { currentMap: 'cognition', currentNodeId: 'loss-test' });
  assert.equal(contextual[0]?.id, 'loss-test');
});

test('citation parser resolves valid node tokens and leaves unknown ids as plain text', () => {
  const { nodes } = buildAiCorpus();
  const parsed = parseCitations('先看 [[node:rag]]，再核对 [[node:loss-test]]，忽略 [[node:does-not-exist]]。', nodes);
  assert.deepEqual(parsed.cited.map((node) => node.id), ['rag', 'loss-test']);
  assert.ok(parsed.segments.some((seg) => seg.type === 'node' && seg.node.id === 'rag'));
  assert.ok(parsed.segments.some((seg) => seg.type === 'text' && seg.value.includes('[[node:does-not-exist]]')));
});

test('pure-cloud AI client checks status, sends proxy requests, and handles disabled / rate-limit errors', async () => {
  const { nodes } = buildAiCorpus();
  const context = retrieveNodes(nodes, 'RAG', { limit: 2 });
  const disabledService = aiServiceConfig(undefined);
  const liveService = aiServiceConfig('https://three-maps-ai.example.workers.dev');

  assert.deepEqual(await checkAiStatus(disabledService), { enabled: false, model: null });
  await assert.rejects(
    () => askMapAi(disabledService, [{ role: 'user', content: '什么是 RAG？' }], context),
    (err) => err instanceof AiClientError && err.code === 'NOT_CONFIGURED',
  );

  const payload = buildProxyPayload([{ role: 'user', content: '什么是 RAG？' }], context, '领域地图 · RAG');
  assert.equal(payload.messages.length, 1);
  assert.equal(payload.contextNodes.length, 2);
  assert.equal(payload.currentLocation, '领域地图 · RAG');

  const statusRes = await checkAiStatus(liveService, {
    fetcher: async (url) => {
      assert.equal(url, 'https://three-maps-ai.example.workers.dev/status');
      return new Response(JSON.stringify({ enabled: true, model: 'deepseek-chat' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  assert.deepEqual(statusRes, { enabled: true, model: 'deepseek-chat' });

  const answer = await askMapAi(
    liveService,
    [{ role: 'user', content: '什么是 RAG？' }],
    context,
    {
      fetcher: async (url, init) => {
        assert.equal(url, 'https://three-maps-ai.example.workers.dev/ask');
        assert.equal(init?.method, 'POST');
        return new Response(JSON.stringify({ answer: '先检索再生成，见 [[node:rag]]。', model: 'deepseek-chat' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  );
  assert.equal(answer, '先检索再生成，见 [[node:rag]]。');

  await assert.rejects(
    () =>
      askMapAi(liveService, [{ role: 'user', content: '什么是 RAG？' }], context, {
        fetcher: async () =>
          new Response(JSON.stringify({ error: { code: 'AI_DISABLED', message: 'AI 问答当前未开放。' } }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }),
      }),
    (err) => err instanceof AiClientError && err.code === 'AI_DISABLED',
  );
});

test('Cloudflare Worker enforces toggle switch, CORS allowlist, server-side DeepSeek auth, and rate limit', async () => {
  resetRateLimiterForTests();
  const origin = 'https://2008ccy.github.io';
  const baseEnv = {
    DEEPSEEK_API_KEY: 'sk-test-secret-never-leak',
    AI_ENABLED: 'true',
    ALLOWED_ORIGINS: origin,
    RATE_LIMIT_PER_MIN: '2',
  };

  // Disallowed origin rejected with 403.
  const badOrigin = await handleRequest(
    new Request('https://worker.test/status', { headers: { Origin: 'https://evil.example' } }),
    baseEnv,
  );
  assert.equal(badOrigin.status, 403);

  // OPTIONS preflight succeeds for allowed origin.
  const preflight = await handleRequest(
    new Request('https://worker.test/ask', { method: 'OPTIONS', headers: { Origin: origin } }),
    baseEnv,
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);

  // Toggle OFF -> /status reports disabled and /ask fails closed with 503 without touching upstream.
  let upstreamCalls = 0;
  const offEnv = { ...baseEnv, AI_ENABLED: 'false' };
  const statusOff = await handleRequest(
    new Request('https://worker.test/status', { headers: { Origin: origin } }),
    offEnv,
  );
  assert.equal(statusOff.status, 200);
  assert.deepEqual(await statusOff.json(), { enabled: false, model: null, feedback: false });

  const askOff = await handleRequest(
    new Request('https://worker.test/ask', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: '什么是 RAG？' }] }),
    }),
    offEnv,
    {
      fetch: async () => {
        upstreamCalls++;
        throw new Error('should not call upstream when disabled');
      },
    },
  );
  assert.equal(askOff.status, 503);
  assert.equal(upstreamCalls, 0);

  // Missing key -> disabled even if AI_ENABLED=true.
  const noKey = await handleRequest(
    new Request('https://worker.test/status', { headers: { Origin: origin } }),
    { ...baseEnv, DEEPSEEK_API_KEY: '' },
  );
  assert.deepEqual(await noKey.json(), { enabled: false, model: null, feedback: false });

  // Enabled -> calls DeepSeek with server-side Bearer key and returns clean answer without leaking secret.
  let capturedInit;
  const mockFetch = async (url, init) => {
    upstreamCalls++;
    assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
    capturedInit = init;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'RAG 先检索再生成 [[node:rag]]。' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const makeAsk = (ip = '1.2.3.4') =>
    new Request('https://worker.test/ask', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({
        messages: [{ role: 'user', content: '什么是 RAG？' }],
        contextNodes: [{ id: 'rag', mapTitle: '领域地图', title: 'RAG', path: ['系统'], text: '检索增强生成。' }],
        currentLocation: '领域地图 · RAG',
      }),
    });

  const ok1 = await handleRequest(makeAsk(), baseEnv, { fetch: mockFetch, now: () => 10_000 });
  assert.equal(ok1.status, 200);
  const ok1Text = await ok1.text();
  assert.ok(!ok1Text.includes('sk-test-secret-never-leak'));
  assert.deepEqual(JSON.parse(ok1Text), { answer: 'RAG 先检索再生成 [[node:rag]]。', model: 'deepseek-chat' });
  assert.equal(capturedInit.headers.Authorization, 'Bearer sk-test-secret-never-leak');
  const sentBody = JSON.parse(capturedInit.body);
  assert.equal(sentBody.messages[0].role, 'system');
  assert.ok(sentBody.messages[0].content.includes('[节点 rag]'));

  // Rate limit: 2nd request within window allowed, 3rd returns 429 with Retry-After.
  const ok2 = await handleRequest(makeAsk(), baseEnv, { fetch: mockFetch, now: () => 15_000 });
  assert.equal(ok2.status, 200);
  const limited = await handleRequest(makeAsk(), baseEnv, { fetch: mockFetch, now: () => 20_000 });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) >= 1);
  assert.equal(upstreamCalls, 2);
});

test('Cloudflare Worker + D1 feedback backend enforces whitelist, idempotency, privacy, pagination, and rate limit', async () => {
  resetRateLimiterForTests();
  const origin = 'https://2008ccy.github.io';
  const db = createMemoryD1();
  const env = { ALLOWED_ORIGINS: origin, FEEDBACK_DB: db };

  // Status reports feedback: true when D1 is bound.
  const statusRes = await handleRequest(new Request('https://worker.test/status', { headers: { Origin: origin } }), env);
  assert.deepEqual(await statusRes.json(), { enabled: false, model: null, feedback: true });

  // OPTIONS preflight allows Idempotency-Key & exposes Retry-After.
  const preflight = await handleRequest(
    new Request('https://worker.test/feedback', { method: 'OPTIONS', headers: { Origin: origin } }),
    env,
  );
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /Idempotency-Key/);
  assert.equal(preflight.headers.get('Access-Control-Expose-Headers'), 'Retry-After');

  // Wire website's real createFeedbackClient directly to the Worker!
  let nowMs = Date.parse('2026-12-23T10:00:00.000Z');
  const client = createFeedbackClient(
    { configured: true, baseUrl: 'https://worker.test', message: '' },
    async (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set('Origin', origin);
      headers.set('CF-Connecting-IP', '9.8.7.6');
      return handleRequest(new Request(url, { ...init, headers }), env, { now: () => nowMs });
    },
  );

  // Submit valid feedback -> 201 and readable via list + detail.
  const key1 = '11111111-1111-4111-8111-111111111111';
  const input1 = { target: { mapId: 'domain', nodeId: 'rag' }, type: '内容错误', content: 'Cloudflare D1 集成测试反馈内容。', nickname: '测试同学' };
  const created = await client.submitFeedback(input1, key1);
  assert.match(created.id, /^FB-/);
  assert.equal(created.status, '待核实');
  assert.equal((await client.getFeedback(created.id)).content, input1.content);

  // Idempotent replay returns same record without creating duplicate.
  const replayed = await client.submitFeedback(input1, key1);
  assert.equal(replayed.id, created.id);
  assert.equal((await client.listFeedback()).items.length, 1);

  // Same key with different payload -> 409 conflict.
  await assert.rejects(
    client.submitFeedback({ ...input1, content: '同幂等键不同内容应当冲突返回409。' }, key1),
    { status: 409 },
  );

  // Admin edits status/reply/internal_notes in D1: public fields appear, internal_notes stays private.
  db.sqlite
    .prepare("UPDATE feedback SET status = '已完成', reply = '已修正', release_version = 'v2.2', internal_notes = 'secret note' WHERE id = ?")
    .run(created.id);
  const updated = await client.getFeedback(created.id);
  assert.equal(updated.status, '已完成');
  assert.equal(updated.reply, '已修正');
  assert.equal(updated.releaseVersion, 'v2.2');
  assert.equal('internal_notes' in updated, false);

  // Hiding record (is_public = 0) removes it from list & detail.
  db.sqlite.prepare('UPDATE feedback SET is_public = 0 WHERE id = ?').run(created.id);
  await assert.rejects(client.getFeedback(created.id), { status: 404 });
  assert.equal((await client.listFeedback()).items.length, 0);

  // Visitor cannot DELETE or inject admin fields or retired nodes.
  const delRes = await handleRequest(
    new Request(`https://worker.test/feedback/${created.id}`, { method: 'DELETE', headers: { Origin: origin } }),
    env,
  );
  assert.equal(delRes.status, 405);

  const badTarget = await handleRequest(
    new Request('https://worker.test/feedback', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Idempotency-Key': '22222222-2222-4222-8222-222222222222' },
      body: JSON.stringify({ target: { mapId: 'domain', nodeId: 'nonexistent-node' }, type: '内容错误', content: '无效节点应被服务端拒绝。' }),
    }),
    env,
  );
  assert.equal(badTarget.status, 400);

  // Rate limit: 5 new submissions per minute allowed (key1 already used 1 slot), 6th hits 429.
  for (let i = 2; i <= 5; i++) {
    nowMs += 1000;
    await client.submitFeedback(
      { target: { mapId: 'cognition' }, type: '使用体验', content: `第 ${i} 条有效测试反馈记录。` },
      `${String(i).repeat(8)}-1111-4111-8111-111111111111`,
    );
  }
  await assert.rejects(
    client.submitFeedback(
      { target: { mapId: 'cognition' }, type: '使用体验', content: '第六条在同一分钟内应被限流。' },
      '66666666-1111-4111-8111-111111111111',
    ),
    (err) => err.status === 429 && err.retryAfter >= 1,
  );

  // Keyset pagination works across 21+ records.
  for (let i = 1; i <= 21; i++) {
    nowMs += 1000;
    const id = `FB-${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
    db.sqlite
      .prepare(
        "INSERT INTO feedback (id, map_id, node_id, type, content, created_at, status, is_public) VALUES (?, 'ecosystem', NULL, '其他建议', ?, ?, '待核实', 1)",
      )
      .run(id, `分页测试反馈第 ${i} 条内容。`, new Date(nowMs).toISOString());
  }
  const page1 = await client.listFeedback({ map: 'ecosystem' });
  assert.equal(page1.items.length, 20);
  assert.ok(page1.nextCursor);
  const page2 = await client.listFeedback({ map: 'ecosystem', cursor: page1.nextCursor });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.nextCursor, null);
});

test('exported pages include the desktop pet AI triggers outside the hero section without API key inputs', () => {
  for (const file of ['out/index.html', 'out/docs/domain/index.html', 'out/feedback/index.html']) {
    const html = readFileSync(file, 'utf8');
    const $ = load(html);
    assert.equal($('button[data-ai-trigger]').length, 1, file);
    assert.equal($('button[data-pet]').length, 2, file);
    assert.equal($('[data-home-hero] button[data-ai-trigger]').length, 0, file);
    assert.equal($('input[type="password"]').length, 0, file);
  }
});

test('desktop pets fall under gravity and land flush on stable horizontal ledges', () => {
  const viewport = { width: 1280, height: 800 };
  const fakeCard = /** @type {Element} */ ({});
  const ledges = [
    { id: 'card-1', x1: 40, x2: 420, y: 460, priority: 100, el: fakeCard },
    { id: 'viewport-floor', x1: 0, x2: 1280, y: 800, priority: 1, el: null },
  ];
  let pets = createInitialPets(ledges, viewport);
  assert.equal(pets.length, 2);
  assert.equal(pets[0].mode, 'fall');

  for (let i = 0; i < 60; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
  }
  for (const pet of pets) {
    assert.equal(pet.ledgeId, 'card-1');
    assert.equal(pet.y, 460 - pet.height);
  }

  const floorOnly = [{ id: 'viewport-floor', x1: 0, x2: 1280, y: 800, priority: 1, el: null }];
  for (let i = 0; i < 90; i++) {
    pets = stepPets(pets, floorOnly, viewport, 1 / 60, { random: () => 0.5 });
  }
  for (const pet of pets) {
    assert.equal(pet.ledgeId, 'viewport-floor');
    assert.equal(pet.y, 800 - pet.height);
  }
});

test('pet collision prevents overlap, supports stacking when placed together, and triggers panic in mid-air', () => {
  const viewport = { width: 1280, height: 800 };
  const fakeCard = /** @type {Element} */ ({});
  const ledges = [
    { id: 'card-1', x1: 40, x2: 460, y: 460, priority: 100, el: fakeCard },
    { id: 'viewport-floor', x1: 0, x2: 1280, y: 800, priority: 1, el: null },
  ];
  let pets = createInitialPets(ledges, viewport);
  for (let i = 0; i < 60; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
  }

  pets[0].x = 200;
  pets[1].x = 210;
  pets[0].mode = 'walk';
  pets[1].mode = 'walk';
  pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
  const [left, right] = pets[0].x <= pets[1].x ? [pets[0], pets[1]] : [pets[1], pets[0]];
  assert.ok(left.x + left.width <= right.x, 'grounded pets must not overlap');

  pets[0] = { ...pets[0], mode: 'drag', x: pets[1].x, y: pets[1].y - 10, panic: true, ledgeId: null, ledgeEl: null };
  pets = resolveDropStack(pets, pets[0].id, 0, 20, () => 0.5);
  assert.equal(pets[0].stackedOnId, pets[1].id);
  assert.equal(pets[1].carryingId, pets[0].id);
  assert.equal(pets[0].y, stackHeadY(pets[1]) - pets[0].height);
  assert.equal(pets[0].panic, false);

  const baseStartX = pets[1].x;
  pets[1].mode = 'walk';
  pets[1].facing = 1;
  pets[1].modeTimer = 3;
  pets[0].modeTimer = 5;
  pets = stepPets(pets, ledges, viewport, 1 / 30, { random: () => 0.9 });
  assert.ok(pets[1].x > baseStartX);
  assert.equal(pets[0].stackedOnId, pets[1].id);
  assert.equal(pets[0].y, stackHeadY(pets[1]) - pets[0].height);

  pets[0] = { ...pets[0], mode: 'drag', stackedOnId: null, x: 600, y: 180, panic: true, emote: 'panic' };
  pets[1] = { ...pets[1], carryingId: null };
  pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
  assert.equal(pets[0].panic, true);
  pets = resolveDropStack(pets, pets[0].id, 0, 0, () => 0.5);
  assert.equal(pets[0].panic, true);
  let sawSplat = false;
  for (let i = 0; i < 140; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
    if (pets[0].splatTimer > 0 && pets[0].squashX > 1.35 && pets[0].squashY < 0.65) {
      sawSplat = true;
    }
  }
  assert.equal(sawSplat, true, 'pet should visibly squash flat upon landing');
  assert.equal(pets[0].panic, false);
  assert.ok(Math.abs(pets[0].squashX - 1) < 0.05 && Math.abs(pets[0].squashY - 1) < 0.05, 'pet should rebound back to normal proportions');
});

test('node request formatter builds valid feedback payloads and round-trips through parser and D1', async () => {
  const input = buildNodeRequestInput({
    title: 'GraphRAG',
    summary: '结合知识图谱与检索增强生成，处理跨文档多跳问答与全局摘要任务。',
    mapId: 'domain',
    prevNodeId: 'rag',
    nextNodeId: 'evaluation-set',
    classifySource: 'ai',
    aiReason: 'GraphRAG 是 RAG 的结构化检索扩展，衔接后续评测集验证。',
    nickname: '测试同学',
    referenceUrl: 'https://microsoft.github.io/graphrag/',
  });

  assert.equal(feedbackInputSchema.safeParse(input).success, true);
  assert.equal(input.target.mapId, 'domain');
  assert.equal(input.type, '其他建议');

  const parsed = parseNodeRequestContent(input.content);
  assert.ok(parsed);
  assert.equal(parsed.title, 'GraphRAG');
  assert.equal(parsed.mapLabel, '领域地图');
  assert.equal(parsed.prevLabel, 'RAG (rag)');
  assert.equal(parsed.nextLabel, '评测集 (evaluation-set)');
  assert.ok(parsed.classifyNote?.includes('AI 自动归类'));
  assert.ok(parsed.summary.includes('知识图谱'));
  assert.equal(parseNodeRequestContent('普通内容错误反馈'), null);

  // Long summaries still stay within the 1000-character feedback schema limit.
  const longContent = formatNodeRequestContent({
    title: '超长说明测试',
    summary: '测'.repeat(980),
    mapId: 'ecosystem',
    classifySource: 'manual',
  });
  assert.ok(Array.from(longContent).length <= 1000);

  // Full end-to-end submission into D1 and reading back via FeedbackClient.
  resetRateLimiterForTests();
  const db = createMemoryD1();
  const origin = 'https://2008ccy.github.io';
  const env = { FEEDBACK_DB: db, ALLOWED_ORIGINS: origin };
  const client = createFeedbackClient(
    { configured: true, baseUrl: 'https://worker.test', message: '' },
    (url, init) => handleRequest(new Request(url, { ...init, headers: { Origin: origin, ...(init?.headers ?? {}) } }), env),
  );
  const created = await client.submitFeedback(input, '33333333-3333-4333-8333-333333333333');
  const page = await client.listFeedback({ map: 'domain' });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].id, created.id);
  const parsedFromDb = parseNodeRequestContent(page.items[0].content);
  assert.equal(parsedFromDb?.title, 'GraphRAG');
  assert.equal(parsedFromDb?.prevLabel, 'RAG (rag)');
});

test('Cloudflare Worker /classify-node and classifyNodeWithAi classify missing map/links and sanitize outputs', async () => {
  resetRateLimiterForTests();
  const origin = 'https://2008ccy.github.io';
  const env = {
    DEEPSEEK_API_KEY: 'sk-test-classify-key',
    AI_ENABLED: 'true',
    ALLOWED_ORIGINS: origin,
    RATE_LIMIT_PER_MIN: '10',
  };

  // Disabled AI returns 503 AI_DISABLED.
  const disabledRes = await handleRequest(
    new Request('https://worker.test/classify-node', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'GraphRAG', summary: '把知识图谱引入 RAG 做多跳检索增强。' }),
    }),
    { ...env, AI_ENABLED: 'false' },
  );
  assert.equal(disabledRes.status, 503);
  assert.equal((await disabledRes.json()).error.code, 'AI_DISABLED');

  // Auto-classifies map + links and filters out hallucinated node IDs.
  let seenUpstreamBody = null;
  const liveService = aiServiceConfig('https://worker.test');
  const classified = await classifyNodeWithAi(
    liveService,
    {
      title: 'GraphRAG',
      summary: '结合知识图谱与检索增强生成，解决跨文档多跳问答。',
      catalog: feedbackCatalogNodes,
    },
    {
      fetcher: (url, init) =>
        handleRequest(
          new Request(url, { ...init, headers: { Origin: origin, ...(init?.headers ?? {}) } }),
          env,
          {
            fetch: async (_upstreamUrl, upstreamInit) => {
              seenUpstreamBody = JSON.parse(upstreamInit.body);
              return new Response(
                JSON.stringify({
                  choices: [
                    {
                      message: {
                        content: JSON.stringify({
                          mapId: 'domain',
                          prevNodeId: 'rag',
                          nextNodeId: 'nonexistent-hallucinated-id',
                          reason: 'GraphRAG 扩展了检索增强生成，承接 RAG 节点。',
                        }),
                      },
                    },
                  ],
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              );
            },
          },
        ),
    },
  );
  assert.equal(seenUpstreamBody?.response_format?.type, 'json_object');
  assert.equal(classified.mapId, 'domain');
  assert.equal(classified.prevNodeId, 'rag');
  assert.equal(classified.nextNodeId, null);
  assert.ok(classified.reason.includes('RAG'));

  // Preserves user-supplied mapId and prevNodeId while filling missing nextNodeId.
  const mixed = await classifyNodeWithAi(
    liveService,
    {
      title: 'vLLM',
      summary: '高吞吐量开源大模型推理服务框架，支持 PagedAttention。',
      mapId: 'ecosystem',
      prevNodeId: 'huggingface',
      catalog: feedbackCatalogNodes,
    },
    {
      fetcher: (url, init) =>
        handleRequest(
          new Request(url, { ...init, headers: { Origin: origin, ...(init?.headers ?? {}) } }),
          env,
          {
            fetch: async () =>
              new Response(
                JSON.stringify({
                  choices: [
                    {
                      message: {
                        content: JSON.stringify({
                          mapId: 'domain',
                          prevNodeId: 'inference',
                          nextNodeId: 'inference-tools',
                          reason: 'vLLM 承接模型获取并落地推理工具层。',
                        }),
                      },
                    },
                  ],
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              ),
          },
        ),
    },
  );
  assert.equal(mixed.mapId, 'ecosystem');
  assert.equal(mixed.prevNodeId, 'huggingface');
  assert.equal(mixed.nextNodeId, 'inference-tools');
});

test('approved node requests flow from Cloudflare D1 /community-nodes into merged atlas and expanded graph', async () => {
  resetRateLimiterForTests();
  const db = createMemoryD1();
  const origin = 'https://2008ccy.github.io';
  const env = { FEEDBACK_DB: db, ALLOWED_ORIGINS: origin };
  const service = { configured: true, baseUrl: 'https://worker.test', message: '' };
  const workerFetch = (url, init) =>
    handleRequest(new Request(url, { ...init, headers: { Origin: origin, ...(init?.headers ?? {}) } }), env);

  const feedbackClient = createFeedbackClient(service, workerFetch);
  const input = buildNodeRequestInput({
    title: '重排序 Rerank',
    summary: '在初步检索召回候选片段后，使用交叉编码器重新打分排序，把最相关的依据排在前面。',
    mapId: 'domain',
    prevNodeId: 'retrieval',
    nextNodeId: 'rag',
    classifySource: 'ai',
    aiReason: '位于初步检索与 RAG 生成之间，提升命中片段质量。',
    nickname: '演示同学',
    referenceUrl: 'https://www.sbert.net/examples/cross_encoder/applications/README.html',
  });
  const created = await feedbackClient.submitFeedback(input, '44444444-4444-4444-8444-444444444444');

  // Pending ('待核实') requests do NOT appear on the live map yet.
  const beforeApproval = await fetchCommunityNodes(service, { fetcher: workerFetch });
  assert.equal(beforeApproval.length, 0);

  // Maintainer approves in Cloudflare D1 by setting status = '已完成'.
  db.sqlite.prepare("UPDATE feedback SET status = '已完成' WHERE id = ?").run(created.id);

  const approved = await fetchCommunityNodes(service, { fetcher: workerFetch });
  assert.equal(approved.length, 1);
  assert.equal(approved[0].title, '重排序 Rerank');
  assert.equal(approved[0].mapId, 'domain');
  assert.equal(approved[0].prevNodeId, 'retrieval');
  assert.equal(approved[0].nextNodeId, 'rag');
  assert.equal(approved[0].nickname, '演示同学');

  // Map-filtered query only returns matching map.
  const ecoOnly = await fetchCommunityNodes(service, { mapId: 'ecosystem', fetcher: workerFetch });
  assert.equal(ecoOnly.length, 0);

  // Merge into static maps without mutating originals.
  const staticDomainCount = maps[0].branches.flatMap((b) => b.children ?? []).length;
  const mergedMaps = mergeCommunityNodes(maps, approved);
  assert.equal(maps[0].branches.flatMap((b) => b.children ?? []).length, staticDomainCount);

  const mergedDomain = mergedMaps.find((m) => m.id === 'domain');
  assert.ok(mergedDomain);
  assert.equal(mergedDomain.branches.flatMap((b) => b.children ?? []).length, staticDomainCount + 1);

  const systemBranch = mergedDomain.branches.find((b) => b.id === 'system');
  const dynamicNode = systemBranch?.children?.find((c) => c.id === approved[0].id);
  assert.ok(dynamicNode, 'new node should attach under system branch (owner of retrieval & rag)');
  assert.equal(dynamicNode.title, '重排序 Rerank');
  assert.equal(dynamicNode.community?.feedbackId, created.id);

  // Learning path inserts the node right between retrieval and rag.
  const retrievalIdx = mergedDomain.learningPath.indexOf('retrieval');
  assert.equal(mergedDomain.learningPath[retrievalIdx + 1], approved[0].id);

  // Expanded graph includes the dynamic node and both directed core edges.
  const atlas = buildAtlas(mergedMaps);
  const catalog = atlas.catalogs.get('domain');
  const graph = buildExpandedGraph(atlas, mergedDomain, catalog, ['system'], 'core', { mapId: 'domain', nodeId: approved[0].id });
  const nodeKey = `domain:${approved[0].id}`;
  assert.ok(graph.nodes.some((n) => n.key === nodeKey));
  assert.ok(graph.relations.some((e) => e.from === 'domain:retrieval' && e.to === nodeKey));
  assert.ok(graph.relations.some((e) => e.from === nodeKey && e.to === 'domain:rag'));
});

test('when AI is working, clicked active pet enters work mode while the other pet sleeps with Z', () => {
  const viewport = { width: 1280, height: 800 };
  const fakeCard = /** @type {Element} */ ({});
  const ledges = [
    { id: 'card-1', x1: 40, x2: 520, y: 460, priority: 100, el: fakeCard },
    { id: 'viewport-floor', x1: 0, x2: 1280, y: 800, priority: 1, el: null },
  ];
  let pets = createInitialPets(ledges, viewport);
  for (let i = 0; i < 60; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
  }

  // Click purple cat -> cat works, coral sleeps.
  const phaseBefore = pets.find((p) => p.id === 'pet-cat').walkPhase;
  for (let i = 0; i < 15; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { thinking: true, activePetId: 'pet-cat', random: () => 0.5 });
  }
  const catWorking = pets.find((p) => p.id === 'pet-cat');
  const coralSleeping = pets.find((p) => p.id === 'pet-coral');
  assert.equal(catWorking.mode, 'work');
  assert.equal(catWorking.emote, 'none');
  assert.ok(catWorking.walkPhase > phaseBefore, 'working pet should advance typing/spark animation phase');
  assert.equal(coralSleeping.mode, 'sleep');
  assert.equal(coralSleeping.emote, 'zzz');

  // Switch active pet to coral -> coral works, cat sleeps.
  pets = stepPets(pets, ledges, viewport, 1 / 60, { thinking: true, activePetId: 'pet-coral', random: () => 0.5 });
  assert.equal(pets.find((p) => p.id === 'pet-coral').mode, 'work');
  assert.equal(pets.find((p) => p.id === 'pet-cat').mode, 'sleep');
  assert.equal(pets.find((p) => p.id === 'pet-cat').emote, 'zzz');

  // When AI finishes working, working pet celebrates with sparkles before returning to idle/coffee!
  pets = stepPets(pets, ledges, viewport, 1 / 60, { thinking: false, activePetId: 'pet-coral', random: () => 0.5 });
  assert.equal(pets.find((p) => p.id === 'pet-coral').mode, 'celebrate');
  assert.equal(pets.find((p) => p.id === 'pet-coral').emote, 'sparkle');

  // After celebration finishes, typing a question puts active pet into curious mode with '?'.
  for (let i = 0; i < 160; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { thinking: false, activePetId: 'pet-coral', random: () => 0.9 });
  }
  pets = stepPets(pets, ledges, viewport, 1 / 60, { thinking: false, typing: true, activePetId: 'pet-coral', random: () => 0.9 });
  assert.equal(pets.find((p) => p.id === 'pet-coral').mode, 'curious');
  assert.equal(pets.find((p) => p.id === 'pet-coral').emote, 'question');

  // Hard drop from high up triggers dizzy expression upon landing.
  const catIdx = pets.findIndex((p) => p.id === 'pet-cat');
  pets[catIdx] = { ...pets[catIdx], mode: 'fall', y: 100, vy: 620, ledgeId: null, ledgeEl: null, panic: true };
  for (let i = 0; i < 60; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.9 });
    if (pets[catIdx].mode === 'dizzy') break;
  }
  assert.equal(pets[catIdx].mode, 'dizzy');
  assert.equal(pets[catIdx].emote, 'dizzy');
});
