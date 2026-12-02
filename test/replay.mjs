import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PANEL_PLAYWRIGHT_MODULE ?? 'playwright-core');
const out = process.argv[2];
const root = new URL('../panel/', import.meta.url);
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', json: 'application/json' };
const server = createServer(async (request, response) => {
  const name = request.url === '/' ? 'index.html' : request.url.slice(1);
  if (!/^(?:data\/)?[\w.-]+\.(?:html|css|mjs|json)$/.test(name)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const content = await readFile(new URL(name, root));
    response.writeHead(200, { 'Content-Type': mime[name.split('.').at(-1)] + '; charset=utf-8' }).end(content);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PANEL_CHROME_PATH });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const errors = [];
  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  page.on('pageerror', error => errors.push(error));
  await page.addInitScript(() => {
    globalThis.openedLinks = [];
    globalThis.orca = { shell: { openExternal: async url => {
      globalThis.openedLinks.push(url);
      return { opened: true };
    } } };
  });
  const fakeNow = new Date('2026-01-01T08:24:00Z');
  await page.clock.install({ time: fakeNow });
  await page.goto(origin);
  const tab = name => page.getByRole('tab', { name, exact: true });
  const graph = page.getByRole('region', { name: '横向跨卡执行图' });
  const card = key => graph.getByRole('button', { name: new RegExp('^' + key) });
  const inspector = page.getByRole('region', { name: '任务卡详情' });
  const execution = page.locator('main > .section').first();
  const shot = async name => {
    if (!out) return;
    await mkdir(out, { recursive: true });
    await page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' });
  };
  const importFile = async (name, value) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '打开本地快照…', exact: true }).click(),
    ]);
    await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(value) });
  };

  await page.getByRole('heading', { name: '跨卡执行图', exact: true }).waitFor();
  assert.equal(await tab('任务拓扑').getAttribute('aria-selected'), 'true');
  assert.match(await execution.innerText(), /T-102 · 实现服务[\s\S]*Linux 01/);
  assert.notEqual(await page.locator('#quality').innerText(), '');
  assert.match(await card('T-101').innerText(), /完成/);
  assert.match(await card('T-102').innerText(), /执行中/);
  assert.match(await card('T-103').innerText(), /等槽位/);
  assert.match(await card('T-104').innerText(), /等上游/);
  assert.equal(await card('T-090').count(), 0);
  assert.match(await page.locator('.board-grid > .section').last().innerText(), /1[\s\S]*T-105[\s\S]*可派发[\s\S]*2[\s\S]*T-103[\s\S]*等槽位/);
  await page.waitForFunction(() => document.querySelectorAll('.edges path').length === 4);
  const arrowPairs = await graph.locator('.edge').evaluateAll(paths => paths.map(path => ({
    from: path.dataset.from, to: path.dataset.to,
    forward: path.getPointAtLength(0).x < path.getPointAtLength(path.getTotalLength()).x,
  })));
  assert.deepEqual(arrowPairs, [
    { from: 'T-101', to: 'T-102', forward: true }, { from: 'T-101', to: 'T-103', forward: true },
    { from: 'T-102', to: 'T-104', forward: true }, { from: 'T-103', to: 'T-104', forward: true },
  ]);
  assert.equal((await card('T-102').boundingBox()).x, (await card('T-103').boundingBox()).x);
  assert.ok((await card('T-104').boundingBox()).x > (await card('T-103').boundingBox()).x);
  await shot('board');

  await execution.getByRole('button', { name: 'T-102 · 实现服务' }).click();
  assert.match(await inspector.innerText(), /attempt-02/);
  assert.equal(await card('T-102').evaluate(button => document.activeElement === button), true);
  await card('T-103').click();
  assert.match(await inspector.innerText(), /集成槽[\s\S]*直接上游 · 1 张[\s\S]*T-101[\s\S]*已知下游 · 1 张[\s\S]*T-104/);
  assert.equal(await graph.locator('.edge.active').count(), 2);
  await shot('dag');
  await card('T-102').press('Enter');
  assert.match(await inspector.innerText(), /当前尝试[\s\S]*attempt-02[\s\S]*Linux 01/);
  assert.equal(await inspector.getByText(/attempt-01/).isVisible(), false);
  await inspector.getByText('历史尝试 · 1 次', { exact: true }).click();
  await inspector.getByText(/attempt-01/).waitFor();
  await inspector.getByRole('button', { name: '查看卡内阶段 →' }).click();
  const phases = page.getByRole('region', { name: '横向阶段图' });
  await phases.getByRole('button', { name: /^准备/ }).waitFor();
  await page.getByRole('button', { name: '← 返回任务拓扑' }).click();
  assert.match(await inspector.innerText(), /T-102/);

  await page.getByRole('button', { name: '查看全部 6 张' }).click();
  await card('T-090').waitFor();
  await page.getByRole('button', { name: '聚焦执行链' }).click();
  assert.equal(await card('T-090').count(), 0);
  await tab('候选队列').click();
  assert.deepEqual(await page.locator('ol.queue h3').allTextContents(), ['T-105 · 更新开发文档', 'T-103 · 搭建集成环境']);
  await page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'T-103 · 搭建集成环境' }) })
    .getByRole('button', { name: '查看执行图 →' }).click();
  assert.match(await inspector.innerText(), /T-103/);

  await page.setViewportSize({ width: 340, height: 820 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => document.documentElement.scrollWidth === document.documentElement.clientWidth);
  assert.match(await page.locator('.narrow-next').innerText(), /首个可派发[\s\S]*T-105/);
  const graphBox = await graph.boundingBox();
  const joinBox = await card('T-104').boundingBox();
  assert.ok(joinBox.x + joinBox.width <= graphBox.x + graphBox.width);
  assert.ok(joinBox.y + joinBox.height < 820);
  await shot('sidebar');
  await inspector.getByRole('button', { name: '关闭详情' }).click();
  assert.equal(await card('T-103').evaluate(button => button === document.activeElement), true);
  await page.setViewportSize({ width: 280, height: 820 });
  await card('T-104').click();
  assert.ok(await graph.evaluate(frame => frame.scrollLeft > 0));
  assert.equal(await inspector.evaluate(detail => detail.scrollWidth === detail.clientWidth), true);
  await tab('任务拓扑').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await tab('执行与槽位').getAttribute('aria-selected'), 'true');
  const integrated = page.locator('.host').filter({ has: page.getByRole('heading', { name: '集成槽', exact: true }) });
  assert.match(await integrated.innerText(), /待对账[\s\S]*实机空闲/);

  await tab('任务拓扑').click();
  await importFile('invalid.json', '{broken');
  await page.getByText('快照 JSON 无法解析。', { exact: true }).waitFor();
  await card('T-102').waitFor();

  const legacy = { version: 1, source: { kind: 'historical', label: '旧版快照' },
    updatedAt: '2026-01-01T00:00:00Z',
    cards: [{ id: 'OLD-1', title: '旧版卡', nodes: [{ id: 'p1', title: '旧版阶段',
      links: [{ kind: 'run', label: '运行记录', url: 'https://example.test/run' }] }] }] };
  await importFile('legacy.json', JSON.stringify(legacy));
  await page.getByText('快照未提供跨卡依赖', { exact: true }).waitFor();
  await card('OLD-1').click();
  await inspector.getByRole('button', { name: '查看卡内阶段 →' }).click();
  await phases.getByRole('button', { name: /^旧版阶段/ }).click();
  await page.getByRole('link', { name: 'Orca Run · 运行记录 ↗' }).click();
  assert.deepEqual(await page.evaluate(() => globalThis.openedLinks), ['https://example.test/run']);

  const projection = {
    version: 1,
    source: { kind: 'projection', label: '测试投影', scope: '单一项目', status: 'partial', staleAfterSeconds: 20 },
    updatedAt: new Date(await page.evaluate(() => Date.now())).toISOString(),
    topologyComplete: false,
    cards: [
      { id: 'RUN', title: '运行卡', state: 'running', dependsOn: ['MISSING'] },
      { id: 'ACK', title: '已受理卡', state: 'accepted', dependsOn: [] },
      { id: 'UNK', title: '未知回执卡', state: 'receipt_unknown', dependsOn: [] },
      { id: 'RDY', title: '可派发卡', state: 'ready', dependsOn: [] },
      { id: 'X', title: '成环卡一', dependsOn: ['Y'] },
      { id: 'Y', title: '成环卡二', dependsOn: ['X'] },
    ],
  };
  await importFile('projection.json', JSON.stringify(projection));
  await page.getByText('依赖数据不完整', { exact: true }).waitFor();
  assert.match(await page.locator('#quality').innerText(), /单一项目 · 部分数据/);
  assert.equal(await execution.locator('.activity-list').first().locator('li').count(), 1);
  await execution.getByText('尚未确认执行 · 2 张', { exact: true }).click();
  assert.match(await execution.innerText(), /已受理[\s\S]*回执未知/);
  await card('RUN').click();
  await inspector.getByText('上游记录缺失：MISSING', { exact: true }).waitFor();
  await page.getByRole('button', { name: '查看全部 6 张' }).click();
  await page.getByText('存在成环依赖，以下任务卡无法排序。', { exact: true }).waitFor();
  await page.clock.fastForward(21_000);
  await page.getByRole('heading', { name: '上次观测在跑', exact: true }).waitFor();
  assert.match(await page.locator('#quality').innerText(), /数据已过期 · 上次观测 · 部分数据/);
  assert.match(await card('RUN').innerText(), /上次观测在跑/);
  assert.match(await card('RDY').innerText(), /上次可派发/);
  const failed = { ...projection, source: { ...projection.source, status: 'failed' } };
  await importFile('failed.json', JSON.stringify(failed));
  await page.getByText(/采集失败 · 上次观测/).waitFor();
  assert.match(await page.locator('#quality').innerText(), /采集失败 · 上次观测/);
  await page.getByRole('button', { name: '合成示例', exact: true }).click();
  await card('T-102').waitFor();
  assert.deepEqual(errors, []);
  console.log('Chromium replay passed: card-first workflow, live-versus-observed statuses, 340/280 px sidebars, focus, links, import and old snapshots.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
