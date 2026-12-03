export function followBotFeed(plugin, { feed, onSnapshot, onStatus, onFeeds }) {
  let revision;
  let status;
  let timer;
  let request;
  let stopped = false;

  function report(next) {
    if (status === next) return;
    status = next;
    onStatus(next);
  }

  async function update() {
    if (stopped || request || document.visibilityState !== 'visible') return;
    const controller = new AbortController();
    request = controller;
    try {
      const reply = await plugin.request('dispatch.feed.read', { feed, revision }, { signal: controller.signal, timeoutMs: 3000 });
      if (controller.signal.aborted) return;
      if (Array.isArray(reply?.feeds)) onFeeds(reply.feeds);
      if (reply?.status === 'ready' && typeof reply.revision === 'string') {
        onSnapshot(reply.snapshot);
        revision = reply.revision;
        report('ready');
      } else if (reply?.status === 'unchanged' && revision) {
        report('ready');
      } else if (reply?.status === 'empty') {
        report('empty');
      } else {
        report('error');
      }
    } catch {
      if (!controller.signal.aborted) report('error');
    } finally {
      request = undefined;
      if (!stopped && document.visibilityState === 'visible') timer = setTimeout(update, 5000);
    }
  }

  function visibilityChanged() {
    clearTimeout(timer);
    if (document.visibilityState === 'visible') update();
    else request?.abort();
  }

  document.addEventListener('visibilitychange', visibilityChanged);
  update();
  return () => {
    stopped = true;
    clearTimeout(timer);
    request?.abort();
    document.removeEventListener('visibilitychange', visibilityChanged);
  };
}
