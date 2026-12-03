import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { snapshotFrom } from '../skills/topology-dispatch/scripts/adapters.mjs';
import { MAX_FEED_BYTES, listFeeds, publishSnapshot, readFeed } from '../skills/topology-dispatch/scripts/feed.mjs';

const v1 = { version: 1, source: { kind: 'projection', label: 'Demo' }, cards: [] };

async function temporaryProfile(t) {
  const path = await mkdtemp(join(tmpdir(), 'topology-feed-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('publisher and reader agree on profile scope and content revision', async t => {
  const profile = await temporaryProfile(t);
  const other = await temporaryProfile(t);
  assert.deepEqual(await readFeed(profile), { status: 'empty' });
  await publishSnapshot(profile, v1);
  const first = await readFeed(profile);
  assert.deepEqual(first.snapshot, v1);
  assert.deepEqual(await readFeed(profile, { revision: first.revision }), { status: 'unchanged' });
  assert.deepEqual(await readFeed(other), { status: 'empty' });
  const next = { ...v1, cards: [{ id: 'A', title: 'Task A' }] };
  await publishSnapshot(profile, next);
  const second = await readFeed(profile, { revision: first.revision });
  assert.notEqual(second.revision, first.revision);
  assert.deepEqual(second.snapshot, next);
});

test('invalid or oversize publication leaves the previous snapshot intact', async t => {
  const profile = await temporaryProfile(t);
  await publishSnapshot(profile, v1);
  const previous = await readFeed(profile);
  await assert.rejects(publishSnapshot(profile, { ...v1, cards: [{}] }), /v1/);
  await assert.rejects(publishSnapshot(profile, { ...v1, cards: [{ id: 'A', title: 'X'.repeat(MAX_FEED_BYTES) }] }), /512/);
  assert.deepEqual(await readFeed(profile, { revision: previous.revision }), { status: 'unchanged' });
});

test('named workflow publications stay independent of each other and the legacy default', async t => {
  const profile = await temporaryProfile(t);
  assert.deepEqual(await listFeeds(profile), []);
  await publishSnapshot(profile, v1);
  const flow = id => ({ ...v1, cards: [{ id, title: id }] });
  const [alpha, beta] = await Promise.all([
    publishSnapshot(profile, flow('A'), 'build-a'),
    publishSnapshot(profile, flow('B'), 'build-b'),
  ]);
  assert.deepEqual(await listFeeds(profile), ['build-a', 'build-b', 'default']);
  assert.deepEqual((await readFeed(profile)).snapshot, v1);
  assert.equal((await readFeed(profile, { feed: 'build-a' })).revision, alpha.revision);
  assert.deepEqual((await readFeed(profile, { feed: 'build-b' })).snapshot, flow('B'));
  assert.notEqual(alpha.revision, beta.revision);
  assert.deepEqual(await readFeed(profile, { feed: 'missing' }), { status: 'empty' });
  for (const invalid of ['../outside', 'Build A', '']) {
    await assert.rejects(readFeed(profile, { feed: invalid }), /流程名/);
    await assert.rejects(publishSnapshot(profile, v1, invalid), /流程名/);
  }
});

test('Bot CLI lists, reads and checks the published revision without requiring a panel', async t => {
  const profile = await temporaryProfile(t);
  const read = (...args) => JSON.parse(execFileSync(process.execPath, [
    fileURLToPath(new URL('../tools/read-snapshot.mjs', import.meta.url)),
    '--profile', profile, ...args,
  ], { encoding: 'utf8' }));
  const publish = fileURLToPath(new URL('../tools/publish-snapshot.mjs', import.meta.url));
  assert.deepEqual(read('--list'), { ok: true, feeds: [] });
  assert.equal(read('--feed', 'deploy').status, 'empty');
  const snapshot = { ...v1, updatedAt: '2026-01-01T00:00:00Z', source: { ...v1.source, kind: 'historical' } };
  const written = JSON.parse(execFileSync(process.execPath, [
    publish, '--profile', profile, '--feed', 'deploy', '-',
  ], { input: JSON.stringify(snapshot), encoding: 'utf8' }));
  assert.deepEqual(read('--list').feeds, ['deploy']);
  assert.equal(read().status, 'empty');
  assert.deepEqual(read('--feed', 'deploy').snapshot, snapshot);
  const repeat = read('--feed', 'deploy', '--since', written.revision);
  assert.equal(repeat.status, 'unchanged');
  assert.equal(repeat.revision, written.revision);
  assert.equal(repeat.freshness.lastSeen, true);
  assert.equal(repeat.snapshot, undefined);
});

test('reader refuses oversized and redirected inputs', async t => {
  const profile = await temporaryProfile(t);
  const spare = await temporaryProfile(t);
  const feed = join(profile, 'topology-dispatch-feed');
  await mkdir(feed);
  await writeFile(join(feed, 'snapshot.json'), Buffer.alloc(MAX_FEED_BYTES + 1));
  await assert.rejects(readFeed(profile), /512/);
  await symlink(feed, join(spare, 'topology-dispatch-feed'), 'junction');
  await assert.rejects(readFeed(spare), /真实目录/);
  await assert.rejects(publishSnapshot(spare, v1), /真实目录/);
});

test('Orca items preserve real identifiers and workflow state without inferring execution', () => {
  const now = new Date('2026-01-01T08:00:00Z');
  const fromItems = snapshotFrom('orca-items', { ok: true, result: {
    botName: 'Demo', nextCursor: 'next',
    items: [
      { number: 1, title: 'Current', status: 'in_progress', updatedAt: now.getTime(),
        links: [{ kind: 'url', ref: 'https://example.atlassian.net/browse/ENG-1' }] },
      { number: 2, title: 'Blocked', status: 'needs_you', links: [] },
    ],
  } }, { now });
  assert.equal(fromItems.source.scope, 'Demo · 当前页');
  assert.equal(fromItems.cards[0].id, 'ITEM-1');
  assert.equal(fromItems.cards[0].state, 'in_progress');
  assert.equal(fromItems.cards[0].links[1].kind, 'jira');
  assert.equal(fromItems.cards[1].blockers[0].kind, 'authorization');
  assert.equal(fromItems.topologyComplete, false);
  assert.equal(fromItems.queue, undefined);
});

test('Jira search or issue responses keep source URLs and missing dependencies explicit', () => {
  const issue = {
    key: 'ENG-21', title: 'Issue from Jira', status: { categoryKey: 'indeterminate' },
    url: 'https://example.atlassian.net/browse/ENG-21',
  };
  for (const result of [issue, [issue]]) {
    const snapshot = snapshotFrom('orca-jira', { ok: true, result });
    assert.equal(snapshot.cards[0].state, 'in_progress');
    assert.equal(snapshot.cards[0].links[0].url, issue.url);
    assert.equal(snapshot.cards[0].dependsOn, undefined);
    assert.equal(snapshot.topologyComplete, false);
  }
  assert.throws(() => snapshotFrom('orca-jira', { ok: false }), /未返回成功/);
});
