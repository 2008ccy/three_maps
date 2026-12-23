import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { load } from 'cheerio';
import { buildAiCorpus, parseCitations, retrieveNodes } from '../src/lib/ai/corpus.ts';
import { DEFAULT_AI_CONFIG, loadSessionAiConfig, saveSessionAiConfig, clearSessionAiConfig, presetById } from '../src/lib/ai/config.ts';
import { askMapAi, buildChatRequest, extractAnswerText } from '../src/lib/ai/client.ts';
import { createInitialPets, resolveDropStack, stackHeadY, stepPets } from '../src/lib/ai/pet-physics.ts';

test('default AI configuration leaves API key blank and persists safely in session storage', () => {
  assert.equal(DEFAULT_AI_CONFIG.apiKey, '');
  const map = new Map();
  const storage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
  assert.equal(loadSessionAiConfig(storage).apiKey, '');
  saveSessionAiConfig({ ...DEFAULT_AI_CONFIG, preset: 'gemini', protocol: 'gemini', apiKey: 'demo-key', baseUrl: presetById('gemini').baseUrl, model: 'gemini-2.5-flash' }, storage);
  const loaded = loadSessionAiConfig(storage);
  assert.equal(loaded.apiKey, 'demo-key');
  assert.equal(loaded.protocol, 'gemini');
  clearSessionAiConfig(storage);
  assert.equal(loadSessionAiConfig(storage).apiKey, '');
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

test('chat client blocks blank API keys and formats both OpenAI-compatible and Gemini requests', async () => {
  const { nodes } = buildAiCorpus();
  const context = retrieveNodes(nodes, 'RAG', { limit: 2 });

  assert.throws(() => buildChatRequest(DEFAULT_AI_CONFIG, [{ role: 'user', content: '什么是 RAG？' }], context), /API Key/);

  const openaiReq = buildChatRequest(
    { ...DEFAULT_AI_CONFIG, apiKey: 'sk-demo', baseUrl: 'https://api.deepseek.com/v1/', model: 'deepseek-chat' },
    [{ role: 'user', content: '什么是 RAG？' }],
    context,
  );
  assert.equal(openaiReq.url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(openaiReq.headers.Authorization, 'Bearer sk-demo');
  assert.equal(extractAnswerText('openai', { choices: [{ message: { content: '参考 [[node:rag]]。' } }] }), '参考 [[node:rag]]。');

  const geminiReq = buildChatRequest(
    { preset: 'gemini', protocol: 'gemini', apiKey: 'AIza-demo', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
    [{ role: 'user', content: '什么是 RAG？' }],
    context,
  );
  assert.equal(geminiReq.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(geminiReq.headers['x-goog-api-key'], 'AIza-demo');
  assert.equal(extractAnswerText('gemini', { candidates: [{ content: { parts: [{ text: '见 [[node:rag]]。' }] } }] }), '见 [[node:rag]]。');

  const mockAnswer = await askMapAi(
    { ...DEFAULT_AI_CONFIG, apiKey: 'sk-demo' },
    [{ role: 'user', content: '什么是 RAG？' }],
    context,
    {
      fetcher: async () => new Response(JSON.stringify({ choices: [{ message: { content: '先检索再生成，见 [[node:rag]]。' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    },
  );
  assert.equal(mockAnswer, '先检索再生成，见 [[node:rag]]。');
});

test('exported pages include the desktop pet AI triggers outside the hero section', () => {
  for (const file of ['out/index.html', 'out/docs/domain/index.html', 'out/feedback/index.html']) {
    const $ = load(readFileSync(file, 'utf8'));
    assert.equal($('button[data-ai-trigger]').length, 1, file);
    assert.equal($('button[data-pet]').length, 2, file);
    assert.equal($('[data-home-hero] button[data-ai-trigger]').length, 0, file);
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

  // Step 1 second of physics; both pets should land flush on card-1 (y = 460 - height).
  for (let i = 0; i < 60; i++) {
    pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
  }
  for (const pet of pets) {
    assert.equal(pet.ledgeId, 'card-1');
    assert.equal(pet.y, 460 - pet.height);
  }

  // If the card scrolls above the header, pets detach and fall safely to the viewport floor.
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

  // Force the two grounded pets to overlap horizontally and step once: collision separates them cleanly.
  pets[0].x = 200;
  pets[1].x = 210;
  pets[0].mode = 'walk';
  pets[1].mode = 'walk';
  pets = stepPets(pets, ledges, viewport, 1 / 60, { random: () => 0.5 });
  const [left, right] = pets[0].x <= pets[1].x ? [pets[0], pets[1]] : [pets[1], pets[0]];
  assert.ok(left.x + left.width <= right.x, 'grounded pets must not overlap');

  // Drop pet 0 directly onto pet 1 -> stacks cleanly on pet 1's head!
  pets[0] = { ...pets[0], mode: 'drag', x: pets[1].x, y: pets[1].y - 10, panic: true, ledgeId: null, ledgeEl: null };
  pets = resolveDropStack(pets, pets[0].id, 0, 20, () => 0.5);
  assert.equal(pets[0].stackedOnId, pets[1].id);
  assert.equal(pets[1].carryingId, pets[0].id);
  assert.equal(pets[0].y, stackHeadY(pets[1]) - pets[0].height);
  assert.equal(pets[0].panic, false);

  // Move base pet and step: rider follows on top of base pet's head.
  const baseStartX = pets[1].x;
  pets[1].mode = 'walk';
  pets[1].facing = 1;
  pets[1].modeTimer = 3;
  pets[0].modeTimer = 5;
  pets = stepPets(pets, ledges, viewport, 1 / 30, { random: () => 0.9 });
  assert.ok(pets[1].x > baseStartX);
  assert.equal(pets[0].stackedOnId, pets[1].id);
  assert.equal(pets[0].y, stackHeadY(pets[1]) - pets[0].height);

  // Pick up pet 0 in mid-air -> panic activates; release in open air -> splats flat on landing then rebounds to (1, 1).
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
