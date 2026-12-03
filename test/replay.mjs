import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import activate from '../bridge/worker.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PANEL_PLAYWRIGHT_MODULE ?? 'playwright-core');
const out = process.argv[2];
const root = new URL('../', import.meta.url);
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', json: 'application/json' };
const server = createServer(async (request, response) => {
  if (request.url === '/') {
    response.writeHead(302, { Location: '/panel/index.html' }).end();
    return;
  }
  const name = request.url.slice(1);
  if (!/^panel\/(?:data\/)?[\w.-]+\.(?:html|css|mjs|json)$/.test(name) &&
      name !== 'skills/topology-dispatch/scripts/snapshot.mjs') {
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
let isolatedProfile;
const originalProfile = process.env.ORCA_USER_DATA_PATH;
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

  isolatedProfile = await mkdtemp(join(tmpdir(), 'topology-feed-browser-'));
  process.env.ORCA_USER_DATA_PATH = isolatedProfile;
  const handlers = new Map();
  activate({ panels: { handle(name, handler) { handlers.set(name, handler); } } });
  const feedPage = await browser.newPage({ viewport: { width: 676, height: 920 } });
  feedPage.on('pageerror', error => errors.push(error));
  await feedPage.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  let reads = 0;
  await feedPage.exposeFunction('workerRequest', (name, input) => {
    ++reads;
    return handlers.get(name)(input, {});
  });
  await feedPage.addInitScript(() => {
    globalThis.orca = { plugin: { request: (name, input) => globalThis.workerRequest(name, input) } };
  });
  await feedPage.clock.install({ time: new Date() });
  await feedPage.goto(origin);
  await feedPage.getByText(/尚未收到 Bot 快照/).waitFor();
  const setup = feedPage.getByRole('link', { name: /打开安装与调用指南/ });
  await setup.waitFor();
  assert.equal(await setup.getAttribute('href'), 'https://github.com/heartInsert/topology-dispatch#bot-setup');
  if (out) await feedPage.screenshot({ path: out + '/bot-setup.png', animations: 'disabled' });
  await feedPage.getByText('Bot 接入说明', { exact: true }).click();
  assert.equal(await feedPage.getByText('合成回放', { exact: true }).count(), 0);
  const publish = (format, data, feed = 'default') => {
    const script = fileURLToPath(new URL('../tools/publish-snapshot.mjs', import.meta.url));
    const reply = execFileSync(process.execPath, [script, '--format', format, '--feed', feed, '-'], {
      input: JSON.stringify(data), encoding: 'utf8',
    });
    assert.equal(JSON.parse(reply).ok, true);
  };
  const poll = () => feedPage.clock.fastForward(5200);
  const feedGraph = feedPage.getByRole('region', { name: '横向跨卡执行图' });
  const item = feedGraph.getByRole('button', { name: /^ITEM-21/ });
  publish('orca-items', { ok: true, result: { botName: '示例 Bot', items: [
    { number: 21, title: '回放事项', status: 'in_progress' },
  ] } });
  await poll();
  await item.waitFor();
  assert.match(await item.innerText(), /处理中/);
  await item.click();
  const details = feedPage.getByRole('region', { name: '任务卡详情' });
  await details.getByText(/Orca 事项 · #21/).waitFor();
  const current = () => new Date().toISOString();
  publish('snapshot', {
    version: 1, source: { kind: 'projection', label: 'Jira 调度投影', scope: '示例项目', status: 'ok' },
    updatedAt: current(), topologyComplete: true,
    cards: [
      { id: 'ENG-1', title: '确认接口', state: 'completed', dependsOn: [] },
      { id: 'ENG-2', title: '实现服务', state: 'running', dependsOn: ['ENG-1'],
        links: [{ kind: 'jira', label: 'ENG-2', url: 'https://example.test/browse/ENG-2' }] },
    ],
  });
  await poll();
  const jiraCard = feedGraph.getByRole('button', { name: /^ENG-2/ });
  await jiraCard.waitFor();
  await feedPage.waitForFunction(() => document.querySelectorAll('.edges path').length === 1);
  await jiraCard.click();
  const jiraLink = details.getByRole('link', { name: /Jira · ENG-2/ });
  assert.equal(await jiraLink.getAttribute('href'), 'https://example.test/browse/ENG-2');
  if (out) await feedPage.screenshot({ path: out + '/bot-feed.png', animations: 'disabled' });

  await writeFile(join(isolatedProfile, 'topology-dispatch-feed', 'snapshot.json'), '{bad');
  await poll();
  await feedPage.getByText('Bot 快照读取失败，保留上次接收的数据。', { exact: true }).waitFor();
  assert.match(await jiraCard.innerText(), /上次观测在跑/);
  assert.equal(await jiraCard.getAttribute('aria-pressed'), 'true');

  publish('orca-jira', { ok: true, result: [
    { key: 'ENG-2', title: '实现服务', url: 'https://example.test/browse/ENG-2', status: { categoryKey: 'indeterminate' } },
  ] });
  await poll();
  await feedPage.getByText('快照未提供跨卡依赖', { exact: true }).waitFor();
  assert.match(await jiraCard.innerText(), /处理中/);
  assert.equal(await jiraCard.getAttribute('aria-pressed'), 'true');
  await feedPage.getByRole('button', { name: '合成示例', exact: true }).click();
  await feedGraph.getByRole('button', { name: /^T-102/ }).waitFor();
  const settledReads = reads;
  await feedPage.clock.fastForward(15_000);
  assert.equal(reads, settledReads);
  await feedPage.getByRole('button', { name: 'Bot 数据', exact: true }).click();
  await jiraCard.waitFor();
  publish('snapshot', {
    version: 1, source: { kind: 'projection', label: '部署流程' }, updatedAt: current(),
    cards: [{ id: 'DEPLOY-1', title: 'Linux 验收', state: 'ready', dependsOn: [] }],
  }, 'release-check');
  await poll();
  const feedPicker = feedPage.getByRole('combobox', { name: '流程' });
  await feedPicker.waitFor();
  assert.equal(await feedPicker.inputValue(), 'default');
  await feedPicker.selectOption('release-check');
  await feedGraph.getByRole('button', { name: /^DEPLOY-1/ }).waitFor();
  assert.equal(await jiraCard.count(), 0);
  await feedPage.setViewportSize({ width: 340, height: 820 });
  await feedPage.waitForFunction(() => document.documentElement.scrollWidth === document.documentElement.clientWidth);
  if (out) await feedPage.screenshot({ path: out + '/named-feed.png', animations: 'disabled' });
  await feedPicker.selectOption('default');
  await jiraCard.waitFor();
  await writeFile(join(isolatedProfile, 'topology-dispatch-feed', 'snapshot.json'), '{bad');
  const emptyPage = await browser.newPage();
  emptyPage.on('pageerror', error => errors.push(error));
  await emptyPage.exposeFunction('workerRequest', (name, input) => handlers.get(name)(input, {}));
  await emptyPage.addInitScript(() => {
    globalThis.orca = { plugin: { request: (name, input) => globalThis.workerRequest(name, input) } };
  });
  await emptyPage.goto(origin);
  await emptyPage.getByText('Bot 数据连接失败。', { exact: true }).waitFor();
  await emptyPage.getByRole('combobox', { name: '流程' }).selectOption('release-check');
  await emptyPage.getByRole('region', { name: '横向跨卡执行图' }).getByRole('button', { name: /^DEPLOY-1/ }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Chromium Bot feed passed: real publisher and worker handler, host bridge stand-in, automatic refresh, invalid update recovery and named workflow switching.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  if (originalProfile == null) delete process.env.ORCA_USER_DATA_PATH;
  else process.env.ORCA_USER_DATA_PATH = originalProfile;
  if (isolatedProfile) await rm(isolatedProfile, { recursive: true, force: true });
}
