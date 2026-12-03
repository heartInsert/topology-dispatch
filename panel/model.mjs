import { stateLabels } from "../skills/topology-dispatch/scripts/snapshot.mjs";
export { kindLabels, observation, providerLabels, readSnapshot, reasonLabels, stateLabels, validUrl } from "../skills/topology-dispatch/scripts/snapshot.mjs";

export function hostState(host) {
  if (host?.state === 'receipt_unknown') return '待对账';
  return stateLabels[host?.state ?? 'unknown'];
}

const inFlight = new Set(['running', 'accepted', 'claimed', 'receipt_unknown']);

export function dispatchCards(snapshot) {
  return (snapshot.cards ?? []).map(card => {
    const attempt = card.attempts?.find(entry => entry.id === card.currentAttemptId);
    const state = card.currentAttemptId && !attempt ? 'unknown' :
      inFlight.has(attempt?.state) ? attempt.state : card.state ?? attempt?.state;
    return { ...card, attempt, state };
  });
}

export function taskGraph(cards, ordered = [], selectedId) {
  const byId = new Map(cards.map(card => [card.id, card]));
  const downstream = new Map(cards.map(card => [card.id, new Set()]));
  for (const card of cards) {
    for (const upstream of card.dependsOn ?? []) downstream.get(upstream)?.add(card.id);
  }
  const seeds = new Set(cards.filter(card =>
    inFlight.has(card.state) || card.state === 'ready' || card.state === 'in_progress').map(card => card.id));
  for (const entry of ordered.slice(0, 5)) {
    const id = entry.cardId ?? entry.id;
    if (byId.has(id)) seeds.add(id);
  }
  if (selectedId && byId.has(selectedId)) seeds.add(selectedId);
  if (!seeds.size) {
    for (const card of cards.slice(0, 8)) seeds.add(card.id);
  }
  const focus = new Set(seeds);
  for (const id of seeds) {
    for (const upstream of byId.get(id).dependsOn ?? []) focus.add(upstream);
    for (const child of downstream.get(id)) focus.add(child);
  }
  return { focus: cards.filter(card => focus.has(card.id)), downstream };
}

export function impactedCards(id, downstream) {
  const seen = new Set([id]);
  const result = [];
  for (const current of seen) {
    for (const child of downstream.get(current) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      result.push(child);
    }
  }
  return result;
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
