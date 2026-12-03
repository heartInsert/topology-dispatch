import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { readSnapshot } from './snapshot.mjs';

export const MAX_FEED_BYTES = 512 * 1024;
export const DEFAULT_FEED = 'default';
const feedPattern = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const revisionOf = bytes => createHash('sha256').update(bytes).digest('hex');

function filename(feed) {
  if (typeof feed !== 'string' || !feedPattern.test(feed)) throw new Error('流程名须由 1–64 个小写字母、数字或连字符组成，首尾须为字母或数字。');
  return feed === DEFAULT_FEED ? 'snapshot.json' : 'feed-' + feed + '.json';
}

async function feedDirectory(profile, create = false) {
  if (!profile || !isAbsolute(profile)) throw new Error('需要 Orca 宿主上的绝对 profile 路径。');
  const dir = join(await realpath(profile), 'topology-dispatch-feed');
  if (create) {
    try {
      await mkdir(dir, { mode: 0o700 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  if (!(await lstat(dir)).isDirectory()) throw new Error('Bot 快照目录必须是真实目录。');
  return dir;
}

export async function listFeeds(profile) {
  try {
    const entries = await readdir(await feedDirectory(profile), { withFileTypes: true });
    const names = entries.filter(entry => entry.isFile()).flatMap(entry => {
      if (entry.name === 'snapshot.json') return [DEFAULT_FEED];
      if (!entry.name.startsWith('feed-') || !entry.name.endsWith('.json')) return [];
      const name = entry.name.slice(5, -5);
      return name !== DEFAULT_FEED && feedPattern.test(name) ? [name] : [];
    });
    return names.sort();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export async function publishSnapshot(profile, snapshot, feed = DEFAULT_FEED) {
  const target = filename(feed);
  const json = Buffer.from(JSON.stringify(readSnapshot(snapshot)));
  if (json.length > MAX_FEED_BYTES) throw new Error('Bot 快照超过 512 KiB。');
  const dir = await feedDirectory(profile, true);
  const temp = join(dir, '.' + randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(json);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, join(dir, target));
  } catch (error) {
    try {
      await unlink(temp);
    } catch {
      // The current snapshot is independent of this temporary file.
    }
    throw error;
  }
  return { bytes: json.length, cards: snapshot.cards?.length ?? 0, feed, revision: revisionOf(json) };
}

export async function readFeed(profile, { feed = DEFAULT_FEED, revision: knownRevision, signal } = {}) {
  const target = filename(feed);
  let handle;
  try {
    signal?.throwIfAborted();
    const file = join(await feedDirectory(profile), target);
    const expected = await lstat(file);
    if (!expected.isFile() || expected.nlink !== 1) throw new Error('Bot 快照必须是独立普通文件。');
    const noFollow = constants.O_NOFOLLOW ?? 0;
    const flags = constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0);
    handle = await open(file, flags);
    const actual = await handle.stat();
    const different = !noFollow && (expected.ino !== actual.ino || expected.dev !== actual.dev);
    if (!actual.isFile() || different || actual.nlink > 1) {
      throw new Error('Bot 快照在打开时已替换，请重读。');
    }
    if (actual.size > MAX_FEED_BYTES) throw new Error('Bot 快照超过 512 KiB。');
    const buffer = Buffer.alloc(MAX_FEED_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > MAX_FEED_BYTES) throw new Error('Bot 快照超过 512 KiB。');
    const bytes = buffer.subarray(0, size);
    const revision = revisionOf(bytes);
    if (revision === knownRevision) return { status: 'unchanged' };
    return { status: 'ready', revision, snapshot: readSnapshot(JSON.parse(bytes.toString('utf8'))) };
  } catch (error) {
    if (error.code === 'ENOENT') return { status: 'empty' };
    throw error;
  } finally {
    await handle?.close();
  }
}
