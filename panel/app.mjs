import { graphLayers, hostState, kindLabels, providerLabels, readSnapshot, reasonLabels, stateLabels, validUrl } from './model.mjs';

const content = document.querySelector('#content');
const source = document.querySelector('#source');
const file = document.querySelector('#file');
const status = document.querySelector('#status');
const timestamp = document.querySelector('#timestamp');
const tabs = [...document.querySelectorAll('[role=tab]')];
const format = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
let snapshot;
let view = 'running';
let cardId;
let resizeObserver;
let loadSequence = 0;

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child instanceof Node || typeof child === 'string'));
  return node;
}

function notice(text) {
  status.hidden = !text;
  status.textContent = text ?? '';
}

function observedTime(value) {
  const node = element('time', 'observed', value ? format.format(new Date(value)) + ' UTC+8' : '更新时间缺失');
  if (value) node.dateTime = value;
  return node;
}

function pill(state, label = stateLabels[state] ?? stateLabels.unknown) {
  return element('span', 'pill ' + (state ?? 'unknown'), label);
}

function links(items = []) {
  if (!items?.length) return null;
  return element('div', 'links', ...items.map(({ label, kind, url }) => {
    const description = kindLabels[kind] + ' · ' + label;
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
  }));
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
  return [section('主机槽位', null, snapshot.hosts?.length ? hosts :
    element('p', 'empty', snapshot.hosts ? '快照未列出主机槽位。' : '主机槽位数据缺失。')),
    section('Cloud 并行任务', element('span', 'count', capacity),
    cloud?.updatedAt && observedTime(cloud.updatedAt),
    cloud?.complete !== true && element('p', 'note', cloud?.tasks ? '任务清单为部分投影，完整运行状态未知。' : '任务清单缺失。'),
    cloud?.tasks?.length === 0 && cloud.complete === true && element('p', 'empty', '快照未列出 Cloud 任务。'),
    ...(cloud?.tasks ?? []).map(task => element('article', 'surface entry', line(task),
      element('p', 'machine', '提供方状态：' + providerLabels[task.providerState ?? 'unknown']), ...detail(task))))];
}

function graph(nodes) {
  const { layers, missing, unresolved } = graphLayers(nodes);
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
  scroll.setAttribute('aria-label', '横向执行图');
  scroll.tabIndex = 0;
  const scrollHint = element('span', 'count', '可左右滚动');
  const inspector = element('section', 'stage-detail surface');
  inspector.id = 'stage-detail';
  inspector.setAttribute('aria-label', '节点详情');
  const entries = new Map();
  const positions = new Map();
  const buttons = new Map();
  const titles = new Map(nodes.map(node => [node.id, node.title]));
  let selected;

  function showSelection() {
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === selected?.id));
    for (const path of svg.querySelectorAll('.edge')) {
      path.classList.toggle('active', selected?.id === path.dataset.from || selected?.id === path.dataset.to);
    }
    if (!selected) {
      inspector.replaceChildren(element('p', 'note', '选择一个节点查看详情'));
      return;
    }
    const upstream = [...new Set(selected.dependsOn ?? [])];
    const absent = missing.get(selected.id) ?? upstream.filter(id => !titles.has(id));
    const information = [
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
    inspector.replaceChildren(line(selected, 'h2'), ...information,
      information.length ? element('div', 'inspector-action', close) :
        element('div', 'inspector-action', element('p', 'note', '快照仅提供阶段和状态。'), close));
  }

  function stageButton(node) {
    const entry = element('button', 'surface stage ' + (node.state ?? 'unknown'),
      element('span', 'stage-name', node.title), pill(node.state));
    entry.type = 'button';
    entry.setAttribute('aria-controls', inspector.id);
    entry.addEventListener('click', () => {
      selected = selected?.id === node.id ? undefined : node;
      showSelection();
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
    element('p', 'graph-warning', '存在成环依赖，以下阶段无法排列。'),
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
  return element('div', 'dag',
    element('div', 'dag-caption', element('span', 'count', '上游 → 下游'), scrollHint),
    layers.length ? scroll : null, cyclic, inspector);
}

function showGraph() {
  if (!snapshot.cards?.length) return [element('p', 'empty', snapshot.cards ? '快照没有工单执行图。' : '工单执行图缺失。')];
  const card = snapshot.cards.find(entry => entry.id === cardId) ?? snapshot.cards[0];
  cardId = card.id;
  const select = element('select', 'card-select', ...snapshot.cards.map(entry => new Option(entry.title, entry.id)));
  select.setAttribute('aria-label', '选择工单');
  select.value = card.id;
  select.addEventListener('change', () => {
    cardId = select.value;
    render();
    content.querySelector('.card-select').focus();
  });
  const cardInfo = detail(card).filter(Boolean);
  return [element('div', 'graph-controls', select, cardInfo.length &&
    element('details', 'card-info', element('summary', null, '工单资料'), ...cardInfo)),
    card.nodes.length ? graph(card.nodes) : element('p', 'empty', '快照没有阶段记录。')];
}

function queueEntry(item, rank) {
  const graphCard = snapshot.cards?.find(card => card.id === item.id || card.id === item.cardId);
  const jump = graphCard && element('button', 'text-button', '查看执行图 →');
  jump?.addEventListener('click', () => {
    cardId = graphCard.id;
    setView('graph', true);
  });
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
  source.textContent = snapshot?.source.label ?? '';
  timestamp.replaceChildren(...(snapshot ? [observedTime(snapshot.updatedAt)] : []));
  content.replaceChildren(...(snapshot ? { running: showRunning, graph: showGraph, queue: showQueue }[view]() :
    [element('p', 'empty', '当前没有可显示的快照。')]).filter(Boolean));
}

function setView(next, focus = false) {
  view = next;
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
    snapshot = data;
    cardId = undefined;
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
document.querySelector('#import').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  if (file.files[0]) load(file.files[0]);
  file.value = '';
});
render();
load();
