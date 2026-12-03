import { readSnapshot, validUrl } from './snapshot.mjs';

const itemStates = {
  planned: 'planned', in_progress: 'in_progress', waiting: 'blocked',
  needs_you: 'blocked', done: 'completed', canceled: 'canceled',
};
const jiraStates = { new: 'planned', indeterminate: 'in_progress', done: 'completed' };

function timestamp(value) {
  const milliseconds = typeof value === 'number' ? value : Date.parse(value);
  const date = new Date(milliseconds);
  if (Number.isFinite(date.getTime())) return date.toISOString();
}

function httpsLink(value) {
  const url = validUrl(value);
  if (!url) return null;
  const { pathname, hostname } = new URL(url);
  const kind = /^\/browse\/[A-Z][A-Z0-9_]*-\d+$/.test(pathname) ? 'jira' :
    hostname === 'github.com' && /^\/[^/]+\/[^/]+\/pull\/\d+/.test(pathname) ? 'pr' : 'evidence';
  return { kind, label: pathname.split('/').filter(Boolean).at(-1) ?? hostname, url };
}

export function snapshotFrom(format, payload, { scope, now = new Date() } = {}) {
  if (format === 'snapshot') return readSnapshot(payload);
  if (payload?.ok !== true || !payload.result) throw new Error('Orca CLI 未返回成功的 JSON 结果。');
  const result = payload.result;
  let label, cards;
  if (format === 'orca-items') {
    if (!Array.isArray(result.items)) throw new Error('输入须来自 orca bot item list --json。');
    if (result.items.some(item => !Number.isSafeInteger(item?.number) || item.number < 1)) {
      throw new Error('事项编号缺失或无效。');
    }
    label = 'Orca Bot 事项';
    scope ??= result.botName || '当前 Bot';
    if (result.nextCursor) scope += ' · 当前页';
    cards = result.items.map(item => ({
      id: 'ITEM-' + item.number,
      title: item.title,
      state: Object.hasOwn(itemStates, item.status) ? itemStates[item.status] : 'unknown',
      updatedAt: timestamp(item.updatedAt),
      links: [{ kind: 'item', label: '#' + item.number }, ...((item.links ?? []).map(link => httpsLink(link.ref)).filter(Boolean))],
      blockers: item.status === 'needs_you' ? [{ kind: 'authorization', text: '等待负责人决定。' }] :
        item.status === 'waiting' ? [{ kind: 'unknown', text: item.wait?.text || '等待外部条件。' }] : undefined,
    }));
  } else if (format === 'orca-jira') {
    const issues = Array.isArray(result) ? result : typeof result.key === 'string' ? [result] : null;
    if (!issues) throw new Error('输入须来自 orca jira issue 或 search --json。');
    label = 'Jira 工单';
    scope ??= '本次 Jira 查询';
    cards = issues.map(issue => ({
      id: issue.key, title: issue.title,
      state: Object.hasOwn(jiraStates, issue.status?.categoryKey) ? jiraStates[issue.status.categoryKey] : 'unknown',
      updatedAt: timestamp(issue.updatedAt),
      links: [{ kind: 'jira', label: issue.key, url: validUrl(issue.url) }],
    }));
  } else {
    throw new Error('未知输入格式。');
  }
  return readSnapshot({
    version: 1, source: { kind: 'projection', label, scope, status: 'partial' },
    updatedAt: now.toISOString(), topologyComplete: false, cards,
  });
}
