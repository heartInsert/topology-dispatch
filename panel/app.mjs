import {
  dispatchCards, graphLayers, hostState, impactedCards, kindLabels, observation,
  providerLabels, readSnapshot, reasonLabels, stateLabels, taskGraph, validUrl,
} from './model.mjs';
import { followBotFeed } from './bot-feed.mjs';

const content = document.querySelector('#content');
const source = document.querySelector('#source');
const file = document.querySelector('#file');
const status = document.querySelector('#status');
const timestamp = document.querySelector('#timestamp');
const quality = document.querySelector('#quality');
const botButton = document.querySelector('#bot');
const botSetup = document.querySelector('#bot-setup');
const feedChoice = document.querySelector('#feed-choice');
const feedSelect = document.querySelector('#feed-select');
const plugin = globalThis.orca?.plugin;
const tabs = [...document.querySelectorAll('[role=tab]')];
const format = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
let snapshot;
let view = 'board';
let selectedCardId;
let phaseCardId;
let showAll = false;
let focusBoardControl;
let resizeObserver;
let freshnessTimer;
let loadSequence = 0;
let stopFeed;
let feedProblem = false;
let activeFeed = 'default';

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child instanceof Node || typeof child === 'string'));
  return node;
}

function notice(text) {
  status.hidden = !text;
  if (status.textContent !== (text ?? '')) status.textContent = text ?? '';
}

function observedTime(value) {
  const node = element('time', 'observed', value ? format.format(new Date(value)) + ' UTC+8' : '更新时间缺失');
  if (value) node.dateTime = value;
  return node;
}

function pill(state, label = stateLabels[state] ?? stateLabels.unknown) {
  const badge = element('span', 'pill ' + (state ?? 'unknown'), label);
  if (state === 'ready') badge.dataset.currentLabel = label;
  return badge;
}

const blockerLabels = { card: '等上游', slot: '等槽位', evidence: '等证据', authorization: '等授权' };

function cardPill(card) {
  const label = card.state === 'blocked' ? blockerLabels[card.blockers?.[0]?.kind] : undefined;
  return pill(card.state, label);
}

function refreshObservation() {
  clearTimeout(freshnessTimer);
  if (!snapshot) return;
  const current = feedProblem ? { label: 'Bot 数据读取异常 · 上次观测', lastSeen: true } : observation(snapshot);
  const context = [snapshot.source.scope ?? '覆盖范围未提供', current.label];
  if (snapshot.source.status === 'partial' && current.label !== '部分数据') context.push('部分数据');
  const label = context.join(' · ');
  if (quality.textContent !== label) quality.textContent = label;
  quality.classList.toggle('last-seen', current.lastSeen);
  for (const heading of content.querySelectorAll('[data-activity-heading]')) {
    heading.textContent = current.lastSeen ? '上次观测在跑' : '执行中';
  }
  for (const badge of content.querySelectorAll('.pill.running')) {
    badge.textContent = current.lastSeen ? '上次观测在跑' : stateLabels.running;
  }
  for (const badge of content.querySelectorAll('.pill.ready')) {
    badge.textContent = (current.lastSeen ? '上次' : '') + badge.dataset.currentLabel;
  }
  if (current.staleAt) freshnessTimer = setTimeout(refreshObservation, Math.max(0, current.staleAt - Date.now()));
}

function externalLink(description, url) {
  const destination = validUrl(url);
  if (!destination) return element('span', 'reference', description + '（无链接）');
  const anchor = element('a', 'external', description + ' ↗');
  anchor.href = destination;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.addEventListener('click', async event => {
    if (!globalThis.orca?.shell?.openExternal) return;
    event.preventDefault();
    try {
      const result = await globalThis.orca.shell.openExternal(destination);
      notice(result?.opened === false ? '链接未打开。' : '');
    } catch {
      notice('Orca 无法打开这个链接。');
    }
  });
  return anchor;
}

function links(items = []) {
  if (!items?.length) return null;
  return element('div', 'links', ...items.map(({ label, kind, url }) => externalLink(kindLabels[kind] + ' · ' + label, url)));
}

function blockers(items) {
  if (!items?.length) return null;
  return element('ul', 'blockers', ...items.map(({ kind, target, text }) =>
    element('li', null, element('span', 'reason-kind', reasonLabels[kind]),
      element('div', null, target && element('strong', null, target), element('span', null, text)))));
}

function detail(item) {
  return [
    item.note && element('p', 'note', item.note),
    blockers(item.blockers),
    links(item.links),
    item.updatedAt && observedTime(item.updatedAt),
  ];
}

function section(title, aside, ...children) {
  return element('section', 'section', element('div', 'section-head', element('h2', null, title), aside), ...children);
}

function line(item, titleTag = 'h3') {
  return element('div', 'row-head', element(titleTag, null, item.title), pill(item.state));
}

function showRunning() {
  const names = new Map([['mac', 'Mac'], ['windows', 'Windows']]);
  const hosts = element('div', 'hosts', ...(snapshot.hosts ?? []).map(host => {
    const machine = host.machineIdle == null ? '实机状态缺失' : host.machineIdle ? '实机空闲' : '实机运行中';
    return element('article', 'host surface', element('div', 'row-head', element('h3', null, host.name ?? names.get(host.id) ?? host.id),
      pill(host.state, hostState(host))), element('p', 'machine', machine + ' · 单槽'),
    host.title && element('p', 'owner', host.title), ...detail(host),
    element('div', 'release', element('strong', null, '释放条件'),
      element('span', null, host.releaseCondition ?? '调度快照未提供')));
  }));
  const cloud = snapshot.cloud;
  const capacity = cloud?.available == null ? '可用槽位缺失' : '可用 ' + cloud.available + (cloud.limit == null ? ' 槽' : ' / ' + cloud.limit + ' 槽');
  return [executionSection(dispatchCards(snapshot)), section('主机槽位', null, snapshot.hosts?.length ? hosts :
    element('p', 'empty', snapshot.hosts ? '快照未列出主机槽位。' : '主机槽位数据缺失。')),
    section('Cloud 并行任务', element('span', 'count', capacity),
    cloud?.updatedAt && observedTime(cloud.updatedAt),
    cloud?.complete !== true && element('p', 'note', cloud?.tasks ? '任务清单为部分投影，完整运行状态未知。' : '任务清单缺失。'),
    cloud?.tasks?.length === 0 && cloud.complete === true && element('p', 'empty', '快照未列出 Cloud 任务。'),
    ...(cloud?.tasks ?? []).map(task => element('article', 'surface entry', line(task),
      element('p', 'machine', '提供方状态：' + providerLabels[task.providerState ?? 'unknown']), ...detail(task))))];
}

function graph(nodes, options = {}) {
  const allNodes = options.allNodes ?? nodes;
  const visible = new Set(nodes.map(node => node.id));
  const layout = graphLayers(allNodes);
  const layers = layout.layers.map(layer => layer.filter(node => visible.has(node.id))).filter(layer => layer.length);
  const unresolved = layout.unresolved.filter(node => visible.has(node.id));
  const svgElement = (tag, attributes) => {
    const result = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) result.setAttribute(name, value);
    return result;
  };
  const svg = svgElement('svg', { class: 'edges', 'aria-hidden': 'true' });
  const defs = svgElement('defs', {});
  const arrow = svgElement('marker', { id: 'stage-arrow', viewBox: '0 0 7 8', markerWidth: '7',
    markerHeight: '8', markerUnits: 'userSpaceOnUse', refX: '6', refY: '4', orient: 'auto' });
  arrow.append(svgElement('polygon', { points: '0,0 7,4 0,8' }));
  defs.append(arrow);
  const frame = element('div', 'graph', svg);
  const scroll = element('div', 'graph-scroll', frame);
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', options.label ?? '横向阶段图');
  scroll.tabIndex = 0;
  const scrollHint = element('span', 'count', '可左右滚动');
  const inspector = element('section', 'stage-detail surface');
  inspector.id = 'stage-detail';
  inspector.setAttribute('aria-label', options.inspect ? '任务卡详情' : '阶段详情');
  const entries = new Map();
  const positions = new Map();
  const buttons = new Map();
  const titles = new Map(allNodes.map(node => [node.id, node.title]));
  let selected = nodes.find(node => node.id === options.initial);

  function showSelection() {
    options.onSelect?.(selected?.id);
    const parents = new Set(selected?.dependsOn ?? []);
    for (const node of nodes) {
      const button = buttons.get(node.id);
      button.setAttribute('aria-pressed', String(node.id === selected?.id));
      button.classList.toggle('related', Boolean(selected &&
        (parents.has(node.id) || node.dependsOn?.includes(selected.id))));
    }
    for (const path of svg.querySelectorAll('.edge')) {
      path.classList.toggle('active', selected?.id === path.dataset.from || selected?.id === path.dataset.to);
    }
    if (!selected) {
      inspector.replaceChildren(element('p', 'note', options.inspect ? '点选卡片查看阻塞、受影响的下游和来源链接' : '选择一个阶段查看详情'));
      return;
    }
    const upstream = [...new Set(selected.dependsOn ?? [])];
    const absent = upstream.filter(id => !titles.has(id));
    const information = options.inspect ? options.inspect(selected, upstream, absent) : [
      ...detail(selected),
      upstream.length ? element('p', 'depends', '上游：' + upstream.map(id => titles.get(id) ?? id).join('、')) : null,
      absent.length ? element('p', 'graph-warning', '缺少上游：' + absent.join('、')) : null,
    ].filter(Boolean);
    const close = element('button', 'text-button', '关闭详情');
    close.type = 'button';
    close.addEventListener('click', () => {
      buttons.get(selected.id).focus();
      selected = undefined;
      showSelection();
    });
    inspector.replaceChildren(options.inspect ? element('div', 'row-head',
      element('h2', null, selected.id + ' · ' + selected.title), cardPill(selected)) : line(selected, 'h2'), ...information,
      information.length ? element('div', 'inspector-action', close) :
        element('div', 'inspector-action', element('p', 'note', '快照仅提供阶段和状态。'), close));
  }

  function stageButton(node) {
    const entry = element('button', 'surface stage ' + (node.state ?? 'unknown'),
      options.inspect ? element('span', 'card-key', node.id) : null,
      element('span', 'stage-name', node.title), options.inspect ? cardPill(node) : pill(node.state));
    entry.type = 'button';
    entry.dataset.nodeId = node.id;
    entry.setAttribute('aria-controls', inspector.id);
    entry.addEventListener('click', () => {
      selected = selected?.id === node.id ? undefined : node;
      showSelection();
      refreshObservation();
    });
    buttons.set(node.id, entry);
    return entry;
  }

  for (const [rank, layer] of layers.entries()) {
    const column = element('div', 'layer');
    for (const node of layer) {
      const entry = stageButton(node);
      entries.set(node.id, entry);
      positions.set(node.id, rank);
      column.append(entry);
    }
    frame.append(column);
  }
  const cyclic = unresolved.length ? element('section', 'unresolved',
    element('p', 'graph-warning', options.inspect ? '存在成环依赖，以下任务卡无法排序。' : '存在成环依赖，以下阶段无法排列。'),
    element('div', 'unresolved-nodes', ...unresolved.map(stageButton))) : null;
  const draw = () => {
    const base = frame.getBoundingClientRect();
    const boxes = new Map([...entries].map(([id, entry]) => [id, entry.getBoundingClientRect()]));
    const edges = [];
    for (const node of nodes) {
      const child = boxes.get(node.id);
      if (!child) continue;
      for (const id of new Set(node.dependsOn ?? [])) {
        const parent = boxes.get(id);
        if (!parent) continue;
        const x1 = parent.right - base.left;
        const x2 = child.left - base.left - 3;
        const y1 = parent.top - base.top + parent.height / 2;
        const y2 = child.top - base.top + child.height / 2;
        const long = positions.get(node.id) - positions.get(id) > 1;
        let route;
        if (long) {
          const track = y1 <= base.height / 2 ? 9 : base.height - 9;
          route = `M ${x1} ${y1} C ${x1 + 13} ${y1}, ${x1 + 5} ${track}, ${x1 + 15} ${track}
            H ${x2 - 13} C ${x2 - 3} ${track}, ${x2 - 11} ${y2}, ${x2} ${y2}`;
        } else {
          const bend = (x1 + x2) / 2;
          route = `M ${x1} ${y1} C ${bend} ${y1}, ${bend} ${y2}, ${x2} ${y2}`;
        }
        const active = selected?.id === id || selected?.id === node.id;
        edges.push(svgElement('path', { d: route, 'marker-end': 'url(#stage-arrow)', 'data-from': id,
          'data-to': node.id, class: ['edge', long ? 'long-edge' : '', active ? 'active' : ''].join(' ') }));
      }
    }
    svg.replaceChildren(defs, ...edges);
    scrollHint.hidden = scroll.scrollWidth <= scroll.clientWidth;
  };
  resizeObserver = new ResizeObserver(draw);
  resizeObserver.observe(frame);
  resizeObserver.observe(scroll);
  for (const entry of entries.values()) resizeObserver.observe(entry);
  showSelection();
  return {
    element: element('div', 'dag',
      element('div', 'dag-caption', element('span', 'count', '上游 → 下游'), scrollHint),
      layers.length ? scroll : null, cyclic, inspector),
    focus(id) {
      const button = buttons.get(id);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
  };
}

function openCard(id) {
  selectedCardId = id;
  phaseCardId = undefined;
  if (view === 'board') render();
  else setView('board');
  focusBoardControl?.(id);
}

function cardLink(card) {
  const button = element('button', 'text-button card-link', card.id + ' · ' + card.title);
  button.type = 'button';
  button.addEventListener('click', () => openCard(card.id));
  return button;
}

function executionSection(cards) {
  const running = cards.filter(card => card.state === 'running');
  const pending = cards.filter(card => ['claimed', 'accepted', 'receipt_unknown', 'in_progress'].includes(card.state));
  const rows = running.map(card => element('li', 'activity-row',
    element('div', 'row-head', cardLink(card), cardPill(card)),
    element('div', 'activity-meta',
      element('span', null, card.attempt?.executor ?? '执行位置未提供'),
      observedTime(card.attempt?.updatedAt ?? card.updatedAt))));
  const result = section('执行中', running.length ? element('span', 'count', running.length + ' 张') : null,
    rows.length ? element('ul', 'activity-list', ...rows) :
      element('p', 'empty', snapshot.cards ? '快照中暂无确认执行的卡。' : '快照未提供执行卡。'),
    pending.length ? element('details', 'card-info',
      element('summary', null, '尚未确认执行 · ' + pending.length + ' 张'),
      element('ul', 'activity-list', ...pending.map(card =>
        element('li', 'activity-row row-head', cardLink(card), cardPill(card))))) : null);
  result.querySelector('h2').dataset.activityHeading = '';
  return result;
}

function showPhases(card) {
  const back = element('button', 'text-button', '← 返回任务拓扑');
  back.addEventListener('click', () => openCard(card.id));
  return [back, section(card.id + ' · ' + card.title, null, graph(card.nodes).element)];
}

function showBoard() {
  const cards = dispatchCards(snapshot);
  const byId = new Map(cards.map(card => [card.id, card]));
  const phaseCard = byId.get(phaseCardId);
  if (phaseCard?.nodes?.length) return showPhases(phaseCard);
  const ordered = snapshot.queue?.ordered ?? [];
  const { focus, downstream } = taskGraph(cards, ordered, selectedCardId);
  const shown = showAll ? cards : focus;
  const toggle = cards.length > focus.length ? element('button', 'text-button',
    showAll ? '聚焦执行链' : '查看全部 ' + cards.length + ' 张') : null;
  toggle?.setAttribute('aria-pressed', String(showAll));
  toggle?.addEventListener('click', () => {
    showAll = !showAll;
    render();
    content.querySelector('.topology-controls button')?.focus();
  });
  const hasKnownEdges = cards.some(card => Array.isArray(card.dependsOn));
  const missingUpstream = cards.some(card => card.dependsOn?.some(id => !byId.has(id)));
  const coverage = snapshot.topologyComplete === true ? (missingUpstream ? '快照缺少部分上游卡' : null) :
    !hasKnownEdges ? '快照未提供跨卡依赖' :
    snapshot.topologyComplete === false ? '依赖数据不完整' : '依赖覆盖范围未知';
  const graphView = shown.length ? graph(shown, {
    allNodes: cards,
    label: '横向跨卡执行图',
    initial: selectedCardId,
    onSelect: id => { selectedCardId = id; },
    inspect(card, upstream, absent) {
      const affected = impactedCards(card.id, downstream);
      const related = (label, ids) => element('div', 'related-cards',
        element('strong', null, label),
        ...ids.slice(0, 6).map(id => byId.has(id) ? cardLink(byId.get(id)) : element('span', 'reference', id)),
        ids.length > 6 ? element('span', 'reference', '另有 ' + (ids.length - 6) + ' 张') : null);
      const phases = card.nodes?.length ? element('button', 'text-button', '查看卡内阶段 →') : null;
      phases?.addEventListener('click', () => {
        phaseCardId = card.id;
        render();
        content.querySelector('button')?.focus();
      });
      const history = (card.attempts ?? []).filter(attempt => attempt.id !== card.currentAttemptId);
      const attempt = card.attempt;
      return [
        ...detail(card).filter(Boolean),
        absent.length ? element('p', 'graph-warning', '上游记录缺失：' + absent.join('、')) : null,
        related('直接上游 · ' + upstream.length + ' 张', upstream),
        related('已知下游 · ' + affected.length + ' 张', affected),
        attempt ? element('div', 'attempt-info',
          element('strong', null, '当前尝试'),
          element('span', null, attempt.id + ' · ' + (attempt.executor ?? '执行位置未提供')),
          attempt.startedAt ? element('span', null, '开始 ', observedTime(attempt.startedAt)) : null,
          attempt.updatedAt ? element('span', null, '更新 ', observedTime(attempt.updatedAt)) : null,
          links(attempt.links)) :
          card.currentAttemptId ? element('p', 'graph-warning', '当前尝试记录缺失') : null,
        history.length ? element('details', 'card-info attempt-history',
          element('summary', null, '历史尝试 · ' + history.length + ' 次'),
          ...history.map(entry => element('div', 'attempt-info',
            element('span', null, entry.id + ' · ' + (entry.executor ?? '执行位置未提供')),
            pill(entry.state), entry.updatedAt ? observedTime(entry.updatedAt) : null, links(entry.links)))) : null,
        phases,
      ].filter(Boolean);
    },
  }) : null;
  focusBoardControl = graphView?.focus;
  const preview = ordered.slice(0, 5).map((entry, index) => {
    const card = byId.get(entry.cardId ?? entry.id);
    return element('li', 'activity-row',
      element('div', 'row-head',
        element('span', 'queue-preview-name', element('span', 'rank', String(index + 1)),
          card ? cardLink(card) : element('strong', null, entry.title)),
        cardPill(entry)),
      entry.blockers?.[0] ? element('p', 'note', entry.blockers[0].target ?? entry.blockers[0].text) : null);
  });
  const openQueue = element('button', 'text-button', '查看队列 →');
  openQueue.addEventListener('click', () => setView('queue', true));
  const previewSection = section('调度顺序', openQueue,
    preview.length ? element('ol', 'activity-list', ...preview) :
      element('p', 'empty', snapshot.queue?.ordered ? '快照没有队列条目。' : '快照未提供调度顺序。'));
  const firstReady = ordered.find(item => item.state === 'ready');
  const nextCard = firstReady && byId.get(firstReady.cardId ?? firstReady.id);
  const narrowNext = firstReady ? element('div', 'narrow-next',
    pill('ready', '首个可派发'), nextCard ? cardLink(nextCard) : element('span', null, firstReady.title)) : null;
  return [executionSection(cards), narrowNext, element('div', 'board-grid',
    section('跨卡执行图', element('span', 'topology-controls', element('span', 'count', shown.length + ' / ' + cards.length + ' 张'), toggle),
      coverage ? element('p', 'graph-warning coverage', coverage) : null,
      graphView?.element ?? element('p', 'empty', snapshot.cards ? '快照没有任务卡。' : '快照未提供任务卡。')),
    previewSection)];
}

function queueEntry(item, rank) {
  const graphCard = snapshot.cards?.find(card => card.id === item.id || card.id === item.cardId);
  const jump = graphCard && element('button', 'text-button', '查看执行图 →');
  jump?.addEventListener('click', () => openCard(graphCard.id));
  return element('li', 'surface entry', element('div', 'ranked',
    rank == null ? null : element('span', 'rank', String(rank).padStart(2, '0')),
    element('div', 'queue-body', line(item),
      item.routes?.length && element('p', 'machine', '调度路径：' + item.routes.join('、')) || null,
      ...detail(item), jump)));
}

function showQueue() {
  const queue = snapshot.queue;
  if (!queue) return [element('p', 'empty', '调度候选数据缺失。')];
  const listed = new Set(queue.ordered?.map(item => item.id));
  const other = queue.blocked?.filter(item => !listed.has(item.id));
  return [queue.updatedAt && observedTime(queue.updatedAt),
    section('调度器候选顺序', queue.ordered && element('span', 'count', queue.ordered.length + ' 项'),
      queue.ordered?.length ? element('ol', 'queue', ...queue.ordered.map((item, index) => queueEntry(item, index + 1))) :
        element('p', 'empty', queue.ordered ? '快照没有就绪候选。' : '候选顺序缺失。')),
    section('其他阻塞', other && element('span', 'count', other.length + ' 项'),
      other?.length ? element('ul', 'queue', ...other.map(item => queueEntry(item))) :
        element('p', 'empty', other ? '快照没有其他阻塞。' : '阻塞清单缺失。'))];
}

function render() {
  resizeObserver?.disconnect();
  focusBoardControl = undefined;
  const botSource = activeFeed === 'default' ? 'Bot 数据 · ' : 'Bot 数据 · ' + activeFeed + ' · ';
  source.textContent = snapshot ? (stopFeed ? botSource : '') + snapshot.source.label : '';
  if (!snapshot) {
    quality.textContent = '';
    quality.classList.remove('last-seen');
  }
  timestamp.replaceChildren(...(snapshot ? [observedTime(snapshot.updatedAt)] : []));
  content.replaceChildren(...(snapshot ? { running: showRunning, board: showBoard, queue: showQueue }[view]() :
    [element('p', 'empty', '当前没有可显示的快照。')]).filter(Boolean));
  refreshObservation();
}

function setView(next, focus = false) {
  view = next;
  if (next === 'board') phaseCardId = undefined;
  for (const tab of tabs) {
    const selected = tab.dataset.view === view;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected) {
      content.setAttribute('aria-labelledby', tab.id);
      if (focus) tab.focus();
    }
  }
  render();
}

function stopBot() {
  stopFeed?.();
  stopFeed = undefined;
  feedProblem = false;
  botButton.setAttribute('aria-pressed', 'false');
  feedChoice.hidden = true;
}

function replaceBotSnapshot(value) {
  const next = readSnapshot(value);
  const left = content.querySelector('.graph-scroll')?.scrollLeft;
  const active = document.activeElement;
  const key = active?.dataset.nodeId;
  const historyOpen = content.querySelector('.attempt-history')?.open;
  snapshot = next;
  feedProblem = false;
  render();
  const refreshedHistory = content.querySelector('.attempt-history');
  if (refreshedHistory && historyOpen) refreshedHistory.open = true;
  const scroll = content.querySelector('.graph-scroll');
  if (scroll && left != null) scroll.scrollLeft = left;
  if (key) {
    const node = [...content.querySelectorAll('[data-node-id]')].find(node => node.dataset.nodeId === key);
    (node ?? content).focus({ preventScroll: true });
  }
}

function showFeeds(feeds) {
  const names = [...new Set(['default', ...feeds, activeFeed])];
  const existing = Array.from(feedSelect.options, option => option.value);
  if (names.length !== existing.length || names.some((name, index) => name !== existing[index])) {
    feedSelect.replaceChildren(...names.map(name => new Option(name === 'default' ? '默认流程' : name, name)));
  }
  feedSelect.value = activeFeed;
  feedChoice.hidden = names.length < 2;
}

function startBot() {
  if (!plugin?.request || stopFeed) return;
  ++loadSequence;
  snapshot = undefined;
  selectedCardId = undefined;
  phaseCardId = undefined;
  showAll = false;
  botButton.setAttribute('aria-pressed', 'true');
  notice('正在读取 Bot 数据…');
  render();
  stopFeed = followBotFeed(plugin, {
    feed: activeFeed,
    onSnapshot: replaceBotSnapshot,
    onFeeds: showFeeds,
    onStatus(state) {
      feedProblem = state !== 'ready' && Boolean(snapshot);
      if (state === 'empty') {
        if (!snapshot) botSetup.open = true;
        notice(snapshot ? 'Bot 快照不再可用，保留上次接收的数据。' : '尚未收到 Bot 快照。');
      } else if (state === 'error') notice(snapshot ? 'Bot 快照读取失败，保留上次接收的数据。' : 'Bot 数据连接失败。');
      else notice('');
      refreshObservation();
    },
  });
}

async function load(selectedFile) {
  const sequence = ++loadSequence;
  try {
    let value;
    if (selectedFile) {
      if (selectedFile.size > 2 * 1024 * 1024) throw new Error('快照文件超过 2 MiB。');
      value = JSON.parse(await selectedFile.text());
    } else {
      const response = await fetch('./data/synthetic.json');
      if (!response.ok) throw new Error('内置快照读取失败。');
      value = await response.json();
    }
    const data = readSnapshot(value);
    if (sequence !== loadSequence) return;
    stopBot();
    snapshot = data;
    selectedCardId = undefined;
    phaseCardId = undefined;
    showAll = false;
    notice('');
    render();
  } catch (error) {
    if (sequence !== loadSequence) return;
    notice(error instanceof SyntaxError ? '快照 JSON 无法解析。' : error.message);
  }
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => setView(tab.dataset.view));
  tab.addEventListener('keydown', event => {
    const positions = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    setView(tabs[(positions[event.key] + tabs.length) % tabs.length].dataset.view, true);
  });
}
document.querySelector('#demo').addEventListener('click', () => load());
document.querySelector('#bot-setup-link').append(externalLink(
  '打开安装与调用指南', 'https://github.com/heartInsert/topology-dispatch#bot-setup'));
botButton.hidden = typeof plugin?.request !== 'function';
botButton.addEventListener('click', startBot);
feedSelect.addEventListener('change', () => {
  activeFeed = feedSelect.value;
  stopBot();
  startBot();
});
document.querySelector('#import').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  if (file.files[0]) load(file.files[0]);
  file.value = '';
});
if (botButton.hidden) {
  render();
  load();
} else startBot();
