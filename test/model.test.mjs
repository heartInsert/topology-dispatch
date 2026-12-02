import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dispatchCards, graphLayers, hostState, impactedCards, observation, readSnapshot, taskGraph, validUrl } from '../panel/model.mjs';

const demo = readSnapshot(JSON.parse(readFileSync(new URL('../panel/data/synthetic.json', import.meta.url))));
const cards = dispatchCards(demo);

test('cross-card dependencies form a parallel branch and a join', () => {
  const { layers } = graphLayers(cards);
  assert.deepEqual(layers.map(layer => layer.map(card => card.id)),
    [['T-101', 'T-105', 'T-090'], ['T-102', 'T-103'], ['T-104']]);
  assert.equal(cards.find(card => card.id === 'T-103').blockers[0].kind, 'slot');
  assert.deepEqual(cards.find(card => card.id === 'T-104').dependsOn, ['T-102', 'T-103']);
});

test('execution focus retains neighboring cards and allows a specific out-of-focus card', () => {
  const { focus, downstream } = taskGraph(cards, demo.queue.ordered);
  assert.deepEqual(focus.map(card => card.id), ['T-101', 'T-102', 'T-103', 'T-104', 'T-105']);
  assert.deepEqual(impactedCards('T-101', downstream), ['T-102', 'T-103', 'T-104']);
  assert.deepEqual(impactedCards('T-103', downstream), ['T-104']);
  assert.equal(taskGraph(cards, [], 'T-090').focus.some(card => card.id === 'T-090'), true);
});

test('actual running state follows the explicit current attempt, not historical attempts or acceptance', () => {
  const active = cards.filter(card => card.state === 'running');
  assert.deepEqual(active.map(card => card.id), ['T-102']);
  assert.equal(active[0].attempt.id, 'attempt-02');
  assert.equal(active[0].attempt.executor, 'Linux 01');
  const accepted = { id: 'A', title: 'Accepted', state: 'accepted', attempts: [{ id: 'old', state: 'running' }] };
  assert.equal(dispatchCards({ cards: [accepted] })[0].state, 'accepted');
  assert.equal(dispatchCards({ cards: [{ ...accepted, currentAttemptId: 'missing' }] })[0].state, 'unknown');
});

test('machine idle cannot clear an unknown submission or create a free slot', () => {
  const host = demo.hosts.find(host => host.id === 'integrated');
  assert.equal(host.machineIdle, true);
  assert.equal(hostState(host), '待对账');
  assert.equal(hostState(), '缺少数据');
});

test('stale, failed and historical observations cannot be shown as current', () => {
  const updatedAt = '2026-01-01T00:00:00Z';
  const at = Date.parse(updatedAt);
  const snapshot = { updatedAt, source: { kind: 'projection', status: 'partial', staleAfterSeconds: 10 } };
  assert.deepEqual(observation(snapshot, at + 8000), { label: '部分数据', lastSeen: false, staleAt: at + 10000 });
  assert.equal(observation(snapshot, at + 10000).lastSeen, true);
  assert.match(observation({ source: { kind: 'projection', status: 'failed' } }, at).label, /采集失败/);
  assert.equal(observation({ updatedAt, source: { kind: 'historical' } }, at).lastSeen, true);
  assert.equal(observation({ source: { kind: 'projection' } }, at).lastSeen, true);
  assert.match(observation(snapshot, at - 60001).label, /异常/);
});

test('missing dependencies, duplicates within a join and cycles do not create circular impact reporting', () => {
  const broken = [
    { id: 'A', dependsOn: ['UNKNOWN'] }, { id: 'B', dependsOn: ['C'] },
    { id: 'C', dependsOn: ['B', 'B'] }, { id: 'D', dependsOn: ['C'] },
  ];
  const { layers, missing, unresolved } = graphLayers(broken);
  assert.deepEqual(layers.map(layer => layer.map(card => card.id)), [['A']]);
  assert.deepEqual(missing.get('A'), ['UNKNOWN']);
  assert.deepEqual(unresolved.map(card => card.id), ['B', 'C', 'D']);
  assert.deepEqual(impactedCards('B', taskGraph(broken).downstream), ['C', 'D']);
});

test('legacy and partial snapshots import, while invalid links and duplicate attempt IDs fail closed', () => {
  const legacy = { version: 1, source: { kind: 'projection', label: '旧版' },
    cards: [{ id: 'A', title: '旧卡', nodes: [{ id: 'phase', title: '旧阶段' }] }] };
  assert.equal(readSnapshot(legacy), legacy);
  const patch = fields => ({ ...legacy, cards: [{ ...legacy.cards[0], ...fields }] });
  assert.throws(() => readSnapshot(patch({ links: [{ kind: 'run', label: 'run', url: 'javascript:alert(1)' }] })));
  assert.throws(() => readSnapshot(patch({ attempts: [{ id: 'A1' }, { id: 'A1' }] })));
  assert.throws(() => readSnapshot({ ...legacy, source: { ...legacy.source, staleAfterSeconds: -1 } }));
  assert.equal(validUrl('https://username:password@example.test/'), null);
});
