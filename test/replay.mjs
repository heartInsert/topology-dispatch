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
  await page.goto(origin);
  const win = page.locator('.host').filter({ has: page.getByRole('heading', { name: 'Windows', exact: true }) });
  const card = page.getByRole('combobox', { name: '选择工单' });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const shot = async name => {
    if (out) await page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' });
  };
  if (out) await mkdir(out, { recursive: true });
  await win.getByText('待对账', { exact: true }).waitFor();
  assert.match(await win.innerText(), /待对账[\s\S]*实机空闲/);
  await page.getByRole('heading', { name: 'Topology Dispatch', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Linux Runner', exact: true }).waitFor();
  assert.match(await page.locator('#source').innerText(), /合成回放/);
  assert.match(await page.locator('#timestamp').innerText(), /2026\/01\/01.*08:00:00/);
  assert.equal(await page.getByText('提供方状态：运行中', { exact: true }).count(), 2);

  await tab('单卡执行图').click();
  const graph = page.locator('.graph');
  const inspector = page.getByRole('region', { name: '节点详情' });
  const stage = name => graph.getByRole('button', { name });
  const review = stage(/独立审查/);
  await review.waitFor();
  assert.doesNotMatch(await page.locator('#content').innerText(), /等待 Blocks 上游完成/);
  assert.equal(await inspector.innerText(), '选择一个节点查看详情');
  await page.waitForFunction(() => document.querySelectorAll('.edges path').length === 7);
  const edgePoints = await page.locator('.edges path').evaluateAll(paths => paths.map(path =>
    [path.getPointAtLength(0).x, path.getPointAtLength(path.getTotalLength()).x, path.getAttribute('marker-end')]));
  assert.ok(edgePoints.every(([start, end, marker]) => start < end && marker === 'url(#stage-arrow)'));
  const [implementationBox, reviewBox, mergeBox] = await Promise.all([
    stage(/^实现/).boundingBox(), review.boundingBox(), stage(/^合并/).boundingBox(),
  ]);
  assert.ok(implementationBox.x < reviewBox.x && reviewBox.x < mergeBox.x);
  await stage(/Windows 验收/).click();
  assert.match(await inspector.innerText(), /等待 Blocks 上游完成/);
  await shot('dag');
  await review.press('Enter');
  assert.match(await inspector.innerText(), /独立审查[\s\S]*上游：实现/);
  assert.doesNotMatch(await inspector.innerText(), /等待 Blocks 上游完成/);
  assert.equal(await review.getAttribute('aria-pressed'), 'true');
  assert.equal(await graph.locator('.edge.active').count(), 2);
  await review.click();
  assert.equal(await inspector.innerText(), '选择一个节点查看详情');

  await tab('接下来派什么').click();
  const order = page.locator('ol.queue h3');
  assert.deepEqual(await order.allTextContents(), ['SIM-40 · 更新测试清单', 'SIM-02 · 补充合成样本', 'SIM-05 · 扩展模板测试']);
  await page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'SIM-20 · 双端验收与合并', exact: true }) })
    .getByRole('button', { name: '查看执行图 →' }).click();
  assert.equal(await card.inputValue(), 'SIM-20');

  await graph.getByText('SIM-12 · 测试账号就绪', { exact: true }).waitFor();
  await page.setViewportSize({ width: 340, height: 780 });
  await page.waitForFunction(() => document.documentElement.scrollWidth === document.documentElement.clientWidth);
  const scrollFrame = page.getByRole('region', { name: '横向执行图' });
  assert.equal(await scrollFrame.evaluate(frame => frame.scrollWidth > frame.clientWidth), true);
  await stage(/^合并/).click();
  assert.ok(await scrollFrame.evaluate(frame => frame.scrollLeft > 0));
  assert.match(await inspector.innerText(), /两端验收与审查记录/);
  assert.equal(await inspector.evaluate(detail => detail.scrollWidth === detail.clientWidth), true);
  await inspector.getByRole('button', { name: '关闭详情' }).click();
  assert.equal(await inspector.innerText(), '选择一个节点查看详情');
  assert.equal(await stage(/^合并/).evaluate(button => button === document.activeElement), true);
  await card.selectOption('SIM-90');
  await stage(/^实现/).click();
  await inspector.getByText('缺少上游：SIM-89', { exact: true }).waitFor();
  await page.getByText('存在成环依赖，以下阶段无法排列。', { exact: true }).waitFor();
  await page.locator('.unresolved').getByRole('button', { name: /^审查/ }).click();
  assert.match(await inspector.innerText(), /上游：合并/);
  await tab('单卡执行图').focus();
  await page.keyboard.press('ArrowLeft');
  assert.match(await win.innerText(), /待对账[\s\S]*实机空闲/);
  assert.equal(await page.getByText('提供方状态：运行中', { exact: true }).count(), 2);
  assert.equal(await page.getByText('实际受理', { exact: true }).count(), 2);
  assert.equal(await page.getByText('已认领', { exact: true }).count(), 1);
  assert.equal(await page.getByText('完成', { exact: true }).count(), 1);
  await tab('接下来派什么').click();
  assert.deepEqual(await order.allTextContents(), ['SIM-40 · 更新测试清单', 'SIM-02 · 补充合成样本', 'SIM-05 · 扩展模板测试']);

  const importFile = async (name, text) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '打开本地快照…', exact: true }).click(),
    ]);
    await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  };
  await importFile('invalid.json', '{broken');
  await page.getByText('快照 JSON 无法解析。', { exact: true }).waitFor();
  assert.equal(await order.count(), 3);
  await importFile('partial.json',
    JSON.stringify({ version: 1, source: { kind: 'projection', label: '本地部分读回' },
      cards: [{ id: 'case', title: '断链', nodes: [], links: [
        { kind: 'run', label: '测试 Run', url: 'https://example.test/run' },
        { kind: 'receipt', label: '测试回执', url: 'https://example.test/receipt' },
      ] }] }));
  await page.getByText('调度候选数据缺失。', { exact: true }).waitFor();
  await page.getByText('更新时间缺失', { exact: true }).waitFor();
  await tab('单卡执行图').click();
  await page.getByText('工单资料', { exact: true }).click();
  await page.getByRole('link', { name: 'Orca Run · 测试 Run ↗', exact: true }).click();
  await page.getByRole('link', { name: '派工回执 · 测试回执 ↗', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => globalThis.openedLinks),
    ['https://example.test/run', 'https://example.test/receipt']);
  await importFile('another.json', JSON.stringify({ version: 1, source: { kind: 'historical', label: '另一份本地快照' },
    hosts: [{ id: 'lab-42', title: 'Source-defined runner', state: 'available' }] }));
  await page.getByText('另一份本地快照', { exact: true }).waitFor();
  await tab('现在在跑').click();
  await page.getByRole('heading', { name: 'lab-42', exact: true }).waitFor();
  assert.equal(await page.locator('.host').count(), 1);
  await page.getByRole('button', { name: '合成示例', exact: true }).click();
  await page.getByRole('heading', { name: 'Linux Runner', exact: true }).waitFor();
  await tab('单卡执行图').click();
  await graph.getByText('SIM-12 · 测试账号就绪', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Chromium replay passed: left-to-right DAG arrows, one selected detail, 340 px scrolling, cycle and missing nodes, keyboard, import and external-link stand-in.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
