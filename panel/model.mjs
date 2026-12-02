export const stateLabels = {
  candidate: '候选', claimed: '已认领', accepted: '实际受理', completed: '完成',
  receipt_unknown: '回执未知', blocked: '阻塞', unknown: '缺少数据',
  available: '空闲', occupied: '占用', historical: '历史证据',
};

export const kindLabels = { jira: 'Jira', pr: 'PR', run: 'Orca Run', receipt: '派工回执', evidence: '证据' };
export const reasonLabels = { card: '工单', slot: '槽位', evidence: '证据', authorization: '授权', unknown: '未分类' };
export const providerLabels = { queued: '排队', running: '运行中', finished: '结束', failed: '失败', unknown: '缺失' };

export function validUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string' && value.trim().length > 0;
const list = (value, accepts) => Array.isArray(value) && value.every(accepts);
const optional = (value, accepts) => value == null || accepts(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const time = value => string(value) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
  Number.isFinite(Date.parse(value));
const state = value => string(value) && Object.hasOwn(stateLabels, value);
const link = value => object(value) && Object.hasOwn(kindLabels, value.kind) &&
  string(value.label) && optional(value.url, validUrl);
const reason = value => object(value) && Object.hasOwn(reasonLabels, value.kind) && string(value.text) &&
  optional(value.target, string);
const item = value => object(value) && string(value.id) && string(value.title) &&
  optional(value.state, state) && optional(value.note, string) && optional(value.updatedAt, time) &&
  optional(value.links, value => list(value, link)) && optional(value.blockers, value => list(value, reason));
const distinct = values => new Set(values.map(value => value.id)).size === values.length;
const cloudTask = value => item(value) && optional(value.providerState, value => Object.hasOwn(providerLabels, value));
const node = value => item(value) && optional(value.dependsOn, value => list(value, string));
const card = value => item(value) && list(value.nodes, node) && distinct(value.nodes);
const host = value => item(value) && optional(value.name, string) &&
  optional(value.machineIdle, value => typeof value === 'boolean') &&
  optional(value.releaseCondition, string);
const queueItem = value => item(value) && optional(value.cardId, string) &&
  optional(value.routes, values => list(values, string));
const queueItems = values => list(values, queueItem) && distinct(values);

export function readSnapshot(data) {
  if (!object(data) || data.version !== 1 || !object(data.source) ||
      !['historical', 'synthetic', 'projection'].includes(data.source.kind) ||
      !string(data.source.label) || !optional(data.updatedAt, time) ||
      !optional(data.hosts, values => list(values, host) && distinct(values)) ||
      !optional(data.cloud, value => object(value) && optional(value.available, count) &&
        optional(value.limit, count) && optional(value.updatedAt, time) &&
        optional(value.tasks, values => list(values, cloudTask) && distinct(values)) &&
        optional(value.complete, value => typeof value === 'boolean')) ||
      !optional(data.cards, values => list(values, card) && distinct(values)) ||
      !optional(data.queue, value => object(value) && optional(value.ordered, queueItems) &&
        optional(value.blocked, queueItems) && optional(value.updatedAt, time))) {
    throw new Error('数据不符合 Topology Dispatch 快照 v1 接口。请检查时间、状态、链接和重复标识。');
  }
  return data;
}

export function hostState(host) {
  if (host?.state === 'receipt_unknown') return '待对账';
  return stateLabels[host?.state ?? 'unknown'];
}

export function graphLayers(nodes) {
  const queue = [];
  const remaining = new Map();
  const downstream = new Map(nodes.map(node => [node.id, []]));
  const rank = new Map();
  const missing = new Map();
  for (const node of nodes) {
    const parents = [...new Set(node.dependsOn ?? [])];
    const absent = parents.filter(parent => !downstream.has(parent));
    if (absent.length) missing.set(node.id, absent);
    remaining.set(node.id, parents.length - absent.length);
    for (const parent of parents) downstream.get(parent)?.push(node.id);
    if (!remaining.get(node.id)) queue.push(node.id);
    rank.set(node.id, 0);
  }
  for (const id of queue) {
    for (const child of downstream.get(id)) {
      rank.set(child, Math.max(rank.get(child), rank.get(id) + 1));
      remaining.set(child, remaining.get(child) - 1);
      if (!remaining.get(child)) queue.push(child);
    }
  }
  const unresolved = nodes.filter(node => remaining.get(node.id) > 0);
  const layers = [];
  for (const node of nodes) {
    if (remaining.get(node.id)) continue;
    const depth = rank.get(node.id);
    (layers[depth] ??= []).push(node);
  }
  return { layers, unresolved, missing };
}
