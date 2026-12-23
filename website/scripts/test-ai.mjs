import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { load } from 'cheerio';
import { buildAiCorpus, parseCitations, retrieveNodes } from '../src/lib/ai/corpus.ts';
import { aiServiceConfig } from '../src/lib/ai/config.ts';
import { AiClientError, askMapAi, buildProxyPayload, checkAiStatus } from '../src/lib/ai/client.ts';
import { createInitialPets, resolveDropStack, stackHeadY, stepPets } from '../src/lib/ai/pet-physics.ts';
import { handleRequest, resetRateLimiterForTests } from '../../ai-proxy/cloudflare-worker.js';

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
  assert.deepEqual(await statusOff.json(), { enabled: false, model: null });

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
  assert.deepEqual(await noKey.json(), { enabled: false, model: null });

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
