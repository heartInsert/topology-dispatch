import { listFeeds, readFeed } from '../skills/topology-dispatch/scripts/feed.mjs';

export default function activate(orca) {
  orca.panels.handle('dispatch.feed.read', async (input, context) => {
    const profile = process.env.ORCA_USER_DATA_PATH;
    const [result, feeds] = await Promise.all([
      readFeed(profile, { feed: input?.feed, revision: input?.revision, signal: context?.signal })
        .catch(() => ({ status: 'error' })),
      listFeeds(profile),
    ]);
    return { ...result, feeds };
  });
}
