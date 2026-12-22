import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'cheerio';
import { maps, flattenNodes, documentKey } from '../src/lib/maps/content.ts';
import { findPath, nodeSide, stateForNode, stateFromHash, stateHash, toggleBranch } from '../src/lib/maps/state.ts';
import { buildCognitionDiagram, cognitionNodeSide } from '../src/lib/maps/cognition-diagram.ts';
import { readPages } from './content-utils.mjs';

const pages = readPages();
const cognitionArchive = JSON.parse(readFileSync('../future-updates/cognition-2026-11-02/map-before.json', 'utf8'));
const { basePath } = JSON.parse(readFileSync('out/.site-build.json', 'utf8'));
const pageById = new Map(pages.map((page) => [page.data.id, page]));
const source = load(readFileSync('out/docs/sources/index.html', 'utf8'));
const html = (url) => load(readFileSync(`out${url}/index.html`, 'utf8'));

test('domain expands the five teaching groups without renaming legacy node addresses', () => {
  assert.deepEqual(maps[0].branches.map((node) => [node.title, node.children.map((child) => child.title)]), [
    ['任务', ['预测', '生成', '对齐']], ['数据与评测', ['采集', '清洗', '评测集']],
    ['模型', ['Token', '注意力', 'Transformer']], ['训练与适配', ['预训练', '损失', '监督微调 SFT', 'LoRA']],
    ['系统', ['检索与证据片段', 'RAG', '推理', '部署', '监控']],
  ]);
});

for (const map of maps) {
  test(`${map.id}: stable unique node IDs, document anchors, sources and cross-map destinations`, () => {
    const nodes = flattenNodes(map.branches);
    assert.equal(new Set(nodes.map((node) => node.id)).size, nodes.length);
    for (const node of nodes) {
      assert.match(node.id, /^[a-z0-9-]+$/);
      assert.ok(node.detail && node.documents.length && node.sources.length, node.id);
      for (const ref of node.documents) {
        assert.ok(pageById.has(ref.id), documentKey(ref));
        if (ref.anchor) assert.equal(html(pageById.get(ref.id).url)(`[id="${ref.anchor}"]`).length, 1, documentKey(ref));
      }
      for (const ref of node.sources) assert.equal(source(`[id="${ref.toLowerCase()}"]`).length, 1, ref);
      for (const relation of node.relations ?? []) {
        assert.ok(relation.label, node.id);
        const target = maps.find((item) => item.id === relation.map);
        assert.ok(target && findPath(target.branches, relation.node), `${relation.map}/${relation.node}`);
        assert.equal(stateHash(stateForNode(target.branches, relation.node)), `#node-${relation.node}`);
      }
    }
  });

  test(`${map.id}: static full-width route and usable no-JavaScript outline`, () => {
    const $ = html(`/docs/${map.id}`);
    assert.equal($('h1').text(), map.title);
    assert.equal($('#nd-sidebar').length, 0);
    for (const node of flattenNodes(map.branches)) {
      const item = $(`details[id="node-${node.id}"]`);
      assert.equal(item.length, 1, node.id);
      assert.ok(item.children('summary').text().includes(node.title));
      assert.ok(item.text().includes(node.detail), node.id);
      for (const ref of node.sources) assert.ok(item.find(`a[href="${basePath}/docs/sources/#${ref.toLowerCase()}"]`).length, ref);
    }
    // 地图保留首页、节点关系、来源和当前对象反馈，不提供旧完整文章入口。
    assert.equal($('[aria-label="完整正文"], [aria-label="辅助阅读入口"]').length, 0);
    const officialLinks = new Set(flattenNodes(map.branches).flatMap((node) => node.teamProfile?.official.map((item) => item.href) ?? []));
    for (const anchor of $('[data-map] a[href]').toArray()) {
      const href = $(anchor).attr('href');
      if (officialLinks.has(href)) continue;
      const path = href.slice(basePath.length);
      if (path.startsWith('/feedback/?')) {
        const query = new URL(href, 'https://example.test').searchParams;
        assert.equal(query.get('map'), map.id);
        if (query.has('node')) assert.ok(flattenNodes(map.branches).some((node) => node.id === query.get('node')), href);
        else assert.equal($(anchor).closest('nav').attr('aria-label'), '整图反馈', href);
        assert.ok([...query.keys()].every((key) => ['map', 'node'].includes(key)), href);
        continue;
      }
      assert.ok(path === '/' || /^\/docs\/(?:domain|ecosystem|cognition)\/#node-[a-z0-9-]+$/.test(path) || /^\/docs\/sources\/#/.test(path), href);
    }
  });

  test(`${map.id}: hash restores every branch and leaf without opening siblings`, () => {
    for (const node of flattenNodes(map.branches)) {
      const state = stateFromHash(map.branches, `#node-${node.id}`);
      const path = findPath(map.branches, node.id);
      assert.deepEqual(state.expanded, path.filter((item) => item.children?.length).map((item) => item.id));
      assert.equal(state.selected, node.children ? null : node.id);
      assert.equal(stateHash(state), `#node-${node.id}`);
    }
    assert.deepEqual(stateFromHash(map.branches, '#node-unknown'), { expanded: [], selected: null });
    assert.deepEqual(stateFromHash(map.branches, '#%E0%A4%A'), { expanded: [], selected: null });
  });
}

test('cognition hierarchy and feedback directions match the supplied HTML relationship graph', () => {
  const original = readFileSync('../map__text/认知地图关系图.html', 'utf8');
  const definitions = new Map([...original.matchAll(/(\w+)\["([^"\]]+)"\]/g)].map((match) => [match[1], match[2].split('<br/>')[0]]));
  const map = cognitionArchive;
  const roots = [...original.matchAll(/root --> (\w+)/g)].map((match) => definitions.get(match[1]));
  assert.deepEqual(map.branches.map((node) => node.title), roots);
  assert.deepEqual(map.branches[0].children.map((node) => node.title), ['g1', 'g2', 'g3'].map((id) => definitions.get(id)));
  assert.deepEqual(map.branches[1].children.map((node) => node.title), ['f1', 'f2', 'f3'].map((id) => definitions.get(id)));
  assert.deepEqual(map.branches[1].children.map((node) => node.children[0].title), ['c1', 'c2', 'c3'].map((id) => definitions.get(id)));
  assert.equal(map.branches[2].children.length, 6);
  assert.equal(map.branches[3].children.length, 4);
  const ids = { root: 'root', g1: 'system-view', g2: 'development-view', g3: 'third-view', f1: 'system-analysis', f2: 'comparison', f3: 'tradeoff-method', guan: 'perspectives', fangfa: 'analysis-methods', xiguan: 'habits', xiuzheng: 'revision', c1: 'loss-test', c2: 'ranking-task', c3: 'cost-api' };
  const feedback = [...original.matchAll(/(\w+) -\.->\|([^|]+)\| (\w+)/g)].map((match) => ({ from: ids[match[1]], to: ids[match[3]], label: match[2] }));
  assert.deepEqual(new Set(map.connections.map(({ from, to, label }) => JSON.stringify({ from, to, label }))), new Set(feedback.map((edge) => JSON.stringify(edge))));
  const diagram = buildCognitionDiagram(map);
  assert.equal(map.layout, 'directed');
  assert.equal(diagram.nodes.length, 14);
  assert.equal(new Set(diagram.nodes.map((node) => node.id)).size, 14);
  for (const [originalId, title] of definitions) {
    assert.equal(diagram.nodes.find((node) => node.id === ids[originalId])?.title, title);
  }
  const hierarchy = [...original.matchAll(/(\w+) --> (\w+)/g)].map((match) => ({ from: ids[match[1]], to: ids[match[2]], kind: 'hierarchy' }));
  assert.equal(hierarchy.length, 13);
  assert.deepEqual(new Set(diagram.edges.filter((edge) => edge.kind === 'hierarchy').map((edge) => JSON.stringify(edge))), new Set(hierarchy.map((edge) => JSON.stringify(edge))));
  assert.deepEqual(new Set(diagram.edges.filter((edge) => edge.kind === 'feedback').map(({kind, ...edge}) => JSON.stringify(edge))), new Set(feedback.map((edge) => JSON.stringify(edge))));
  // 无 JS 的目录中仍有节点解释、关系与引用。
  const $ = html('/docs/cognition');
  for (const connection of map.connections) {
    const node = $(`details[id="node-${connection.from}"]`);
    assert.ok(node.text().includes(connection.label));
    assert.ok(node.find(`a[href="${basePath}/docs/cognition/#node-${connection.to}"]`).length);
  }
});

test('domain static export includes all lessons, native answer disclosures and source evidence without article entrances', () => {
  const $ = html('/docs/domain');
  assert.equal($('article[aria-label="知识点教学内容"]').length, 18);
  assert.equal($('summary').filter((_, el) => $(el).text() === '展开答案与理由').length, 18);
  assert.equal($('article[aria-label="知识点教学内容"]').filter((_, el) => $(el).text().includes('教学示例，非真实课程原文，非模型实测结果。')).length, 18);
  const sources = html('/docs/sources');
  for (const edge of maps[0].conceptRelations) for (const id of edge.sources) assert.equal(sources(`[id="${id.toLowerCase()}"]`).length, 1, id);
  assert.ok($('#node-lora a[href$="#node-finetuning"]').length);
  assert.ok($('#node-finetuning a[href$="#node-lora"]').length);
  assert.ok(html('/docs/domain/entries/k-lora')('a[href$="#node-lora"]').length, 'LoRA article returns to the split LoRA node');
});

test('nested branches switch, collapse and reset without keeping stale leaf selection', () => {
  const nodes = cognitionArchive.branches;
  const selected = stateForNode(nodes, 'loss-test');
  assert.deepEqual(selected, { expanded: ['analysis-methods', 'system-analysis'], selected: 'loss-test' });
  assert.deepEqual(toggleBranch(nodes, selected, 'comparison'), { expanded: ['analysis-methods', 'comparison'], selected: null });
  assert.deepEqual(toggleBranch(nodes, selected, 'system-analysis'), { expanded: ['analysis-methods'], selected: null });
  assert.deepEqual(toggleBranch(nodes, selected, 'analysis-methods'), { expanded: [], selected: null });
  assert.deepEqual(toggleBranch(nodes, selected, 'habits'), { expanded: ['habits'], selected: null });
  assert.equal(stateHash({ ...selected, selected: null }), '#node-system-analysis');
});
test('reading panels follow the root branch side, including nested nodes and restored hashes', () => {
  for (const map of maps) {
    map.branches.forEach((root, index) => {
      const expected = index < Math.ceil(map.branches.length / 2) ? 'left' : 'right';
      for (const node of flattenNodes([root])) {
        assert.equal(nodeSide(map.branches, node.id), expected, `${map.id}/${node.id}`);
        const restored = stateFromHash(map.branches, `#node-${node.id}`);
        if (restored.selected) assert.equal(nodeSide(map.branches, restored.selected), expected);
      }
    });
    assert.equal(nodeSide(map.branches, 'unknown'), undefined);
  }
});

test('updated curriculum and its derivative-source boundary reach the site', () => {
  const $ = html('/docs/domain/learning');
  assert.ok($('article').text().includes('浙江大学 2026 级人工智能专业'));
  assert.ok($('article').text().includes('科研实践 III-VI'));
  assert.ok($('article').text().includes('正式培养方案原件'));
  assert.ok($(`a[href="${basePath}/docs/sources/#l6"]`).length);
  assert.ok(source(`a[href="${basePath}/sources/ai-model-building-zju.pdf"]`).length);
});


test('directed graph selection and hash recovery open both branch explanations and extra detail nodes', () => {
  const map = maps.find((item) => item.id === 'cognition');
  for (const node of flattenNodes(map.branches)) {
    const state = stateForNode(map.branches, node.id, true);
    assert.equal(state.selected, node.id);
    assert.deepEqual(stateFromHash(map.branches, stateHash(state), true), state);
  }
  assert.deepEqual(stateFromHash(map.branches, '#node-missing', true), { expanded: [], selected: null });
});

test('directed diagram panels follow the visible column, including cases in the right column', () => {
  const map = cognitionArchive;
  for (const node of buildCognitionDiagram(map).nodes.filter((node) => node.id !== 'root')) {
    assert.equal(cognitionNodeSide(map, node.id), node.column <= 2 ? 'left' : 'right');
  }
  assert.equal(cognitionNodeSide(map, 'loss-test'), 'right');
  assert.equal(cognitionNodeSide(map, 'unknown'), undefined);
});

test('ecosystem static export preserves 15 core lessons and all historical address migrations', () => {
  const $ = html('/docs/ecosystem'), map = maps[1];
  assert.equal($('article[aria-label="知识点教学内容"]').length, 15);
  assert.equal($('[aria-label="团队资料卡"]').length, 0);
  assert.equal($('summary').filter((_, element) => $(element).text() === '展开答案与理由').length, 15);
  assert.equal($('article[aria-label="知识点教学内容"]').filter((_, element) => $(element).text().includes('非真实课程原文、实际部署记录或模型对比结果')).length, 15);
  for (const collection of map.legacyCollections) {
    assert.equal($(`details[id="node-${collection.id}"]`).length, 1);
    for (const id of collection.members) assert.ok($(`details[id="node-${collection.id}"] a[href="${basePath}/docs/ecosystem/#node-${id}"]`).length);
  }
  assert.ok($('[aria-label="旧分类专题"]').text().includes('不计入统计'));
  assert.ok(!$.text().includes('2026-10-25（素材声称）'));
  for (const [oldId, target] of Object.entries(map.nodeAliases)) assert.ok($(`[id="node-${oldId}"] a[href="${basePath}/docs/ecosystem/#node-${target}"]`).length);
  assert.ok(!$.text().includes('7390'));
  assert.ok(!$.html().includes('3260106237'));
  assert.ok(!$('[data-map] a[href]').toArray().some((element) => /\.pdf(?:$|\?)/i.test($(element).attr('href'))));
});

test('cognition static export exposes all lessons, checks, feedback meanings and evidence boundaries without scripts', () => {
  const $ = html('/docs/cognition'), map = maps[2];
  assert.equal($('article[aria-label="知识点教学内容"]').length, 12);
  assert.equal($('summary').filter((_, element) => $(element).text() === '展开答案与理由').length, 12);
  assert.equal($('article[aria-label="知识点教学内容"]').filter((_, element) => $(element).text().includes('自编教学推演，非真实课程原文、模型运行结果或成员已完成的经历')).length, 12);
  assert.ok($('#node-loss-test').text().includes('系统拆解＋反例检查'));
  assert.equal($('[aria-label="配套分析案例"]').length, 0);
  for (const [oldId, targetId] of Object.entries(map.nodeAliases)) assert.ok($(`[id="node-${oldId}"] a[href="${basePath}/docs/cognition/#node-${targetId}"]`).length);
  assert.ok($('#node-third-view').text().includes('课堂正式名称与原文页码仍待课件核验'));
  assert.ok($('#node-revision').text().includes('素材经历与日期待确认'));
  for (const edge of [...map.conceptRelations, ...map.connections]) {
    assert.ok($(`#node-${edge.from}`).text().includes(edge.description), `${edge.from} / ${edge.to}`);
    assert.ok($(`#node-${edge.from} a[href="${basePath}/docs/cognition/#node-${edge.to}"]`).length);
  }
  assert.equal($('[aria-label="完整正文"]').length, 0);
});

test('exported map cards and details publish the status recorded for each active node', () => {
  const manifest = JSON.parse(readFileSync('card-editor/manifest.json', 'utf8'));
  const overrides = JSON.parse(readFileSync('card-editor/overrides.json', 'utf8'));
  for (const map of maps) {
    const $ = html('/docs/' + map.id);
    for (const card of manifest.cards.filter((item) => item.map === map.id)) {
      const expected = overrides[map.id + ':' + card.node] ?? card.original;
      const detail = $('#node-' + card.node);
      assert.equal(detail.find('[data-status="learning"]').first().text(), '学习状态：' + expected, card.node);
      assert.equal(detail.find('[data-status="verification"]').first().text(), '核实状态：已核实', card.node);
      assert.equal(detail.find('[data-status="verification"]').first().attr('data-verified'), 'true', card.node);
      const buttons = $('button').filter((_, button) => $(button).attr('aria-label') === '打开知识点：' + card.title);
      if (buttons.length) {
        assert.equal(buttons.find('[data-status="learning"]').first().text(), '学习状态：' + expected);
        assert.equal(buttons.find('[data-status="verification"]').first().text(), '核实状态：已核实');
        assert.equal(buttons.find('[data-status="verification"]').first().attr('data-verified'), 'true');
      }
    }
  }
});
