import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { graphLayers, hostState, readSnapshot, validUrl } from '../panel/model.mjs';

const sample = name => JSON.parse(readFileSync(new URL('../panel/data/' + name + '.json', import.meta.url)));
const synthetic = readSnapshot(sample('synthetic'));

test('slot occupancy is independent from machine and provider status', () => {
  assert.equal(hostState(synthetic.hosts[0]), '占用');
  assert.equal(hostState(synthetic.hosts.find(host => host.id === 'linux-runner-01')), '空闲');
  assert.deepEqual(synthetic.cloud.tasks.filter(task => task.providerState === 'running').map(task => task.state),
    ['accepted', 'accepted']);
});

test('machine idle does not clear a missing receipt or create a free slot', () => {
  const windows = synthetic.hosts.find(host => host.id === 'windows');
  assert.equal(windows.machineIdle, true);
  assert.equal(hostState(windows), '待对账');
  assert.equal(hostState(), '缺少数据');
});

test('graph preserves parallel branches, cross-card Blocks and join', () => {
  const [card] = synthetic.cards;
  const layout = graphLayers(card.nodes);
  assert.deepEqual(layout.layers.map(layer => layer.map(node => node.id)), [
    ['blocks', 'implementation'], ['mac', 'win', 'review'], ['merge'],
  ]);
  assert.deepEqual(card.nodes.find(node => node.id === 'win').dependsOn, ['implementation', 'blocks']);
  assert.deepEqual(card.nodes.at(-1).dependsOn, ['mac', 'win', 'review']);
});

test('graph reports missing dependencies and the unresolved portion of a cycle', () => {
  const layout = graphLayers(synthetic.cards[1].nodes);
  assert.deepEqual(layout.missing.get('implementation'), ['SIM-89']);
  assert.deepEqual(layout.unresolved.map(node => node.id), ['review', 'merge']);
});

test('candidate ordering and post-candidate capacity blockers are preserved', () => {
  assert.deepEqual(synthetic.queue.ordered.map(item => [item.id, item.state]), [
    ['SIM-40', 'candidate'], ['SIM-02', 'candidate'], ['SIM-05', 'blocked'],
  ]);
  assert.equal(synthetic.queue.ordered[2].blockers[0].kind, 'slot');
});

test('partial data is accepted while unsafe links, malformed fields and duplicate IDs fail closed', () => {
  const partial = { version: 1, source: { kind: 'projection', label: '未完整读回' } };
  assert.equal(readSnapshot(partial), partial);
  assert.throws(() => readSnapshot({ ...partial, updatedAt: 'tomorrow' }));
  assert.throws(() => readSnapshot({ ...partial, hosts: [synthetic.hosts[0], synthetic.hosts[0]] }));
  assert.throws(() => readSnapshot({ ...partial, cards: [{ id: 'a', title: 'A', nodes: [],
    links: [{ kind: 'run', label: 'run', url: 'javascript:alert(1)' }] }] }));
  assert.equal(validUrl('https://username:password@example.test/'), null);
  assert.equal(validUrl('https://example.test/run/123'), 'https://example.test/run/123');
});
