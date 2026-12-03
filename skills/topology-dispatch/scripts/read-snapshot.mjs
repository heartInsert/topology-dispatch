import { parseArgs } from 'node:util';
import { DEFAULT_FEED, listFeeds, readFeed } from './feed.mjs';
import { observation } from './snapshot.mjs';

const usage = 'Usage: node <path-to-read-snapshot.mjs> [--profile absolute-path] [--list | [--feed workflow] [--since revision]]';

try {
  const { values } = parseArgs({
    options: {
      profile: { type: 'string' },
      feed: { type: 'string' },
      since: { type: 'string' },
      list: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(usage);
  } else {
    const profile = values.profile ?? process.env.ORCA_USER_DATA_PATH;
    if (values.list) {
      if (values.feed !== undefined || values.since !== undefined) throw new Error(usage);
      console.log(JSON.stringify({ ok: true, feeds: await listFeeds(profile) }));
    } else {
      if (values.since !== undefined && !/^[a-f0-9]{64}$/.test(values.since)) throw new Error('修订号须为 64 位小写 SHA-256。');
      const feed = values.feed ?? DEFAULT_FEED;
      const result = await readFeed(profile, { feed });
      const freshness = result.status === 'ready' ? observation(result.snapshot) : undefined;
      const response = result.status === 'ready' && result.revision === values.since ?
        { status: 'unchanged', revision: result.revision } : result;
      console.log(JSON.stringify({ ok: true, feed, ...response, freshness }));
    }
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? '已发布的快照 JSON 损坏。' : error.message);
  process.exitCode = 1;
}
