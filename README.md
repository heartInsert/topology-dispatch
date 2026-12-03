# Topology Dispatch · 拓扑派发台

面向通用任务卡工作流的 Orca 侧栏插件。用本地调度快照查看任务间的依赖、派发顺序和执行资源。

A read-only Orca sidebar for task-card dependencies, dispatch queues, and execution capacity. Bots can publish local snapshots from Jira, Orca Items, or any scheduler that implements the v1 format. The bundled demo uses synthetic data. The interface is currently in Simplified Chinese.

![跨卡执行图，已选中等待集成槽的任务卡](media/dag.png)

## 安装与使用

需要 Orca 1.4.246 或更新版本。可在 Orca 的插件设置从 GitHub 仓库 `heartInsert/topology-dispatch` 安装，或在 Orca 社区目录搜索「Topology Dispatch」。支持 Bot 数据的版本需要同意启用 Orca 的 `trusted-worker` 执行级别。

- **任务拓扑**是首页。显示当前尝试、跨卡依赖与调度顺序。点选卡片可查看阻塞原因、直接上游、已知下游及来源链接。卡内阶段可从详情打开。
- **执行与槽位**列出执行卡、尚未确认执行的卡，以及调度器提供的资源状态和释放条件。
- **候选队列**按调度快照提供的顺序显示队列和阻塞。图上的拓扑层展示依赖，队列顺序由调度器决定。

首页默认聚焦正在执行、待确认和可派发卡及其相邻卡。可切换查看全部。窄侧栏会把队列中的首个明确可派发条目提到图上方，较长的执行图可在图内横向滚动。

在 Orca 内打开面板时，默认等待 Bot 投递，面板可见期间每五秒检查一次。可切换到合成示例或手工导入 [v1 快照](DATA.md)，再点「Bot 数据」返回接收。过期或读取失败时会标明上次观测。外部链接由用户点击后经 Orca 打开。

## Bot Setup

市场安装提供显示面板。给负责读写流程的 Bot 一次性添加 [Topology Dispatch 技能](skills/topology-dispatch/SKILL.md)。它能处理「读取拓扑派发台中的发布流程」或「刷新我的待办」等请求。未收到数据时，可以从面板的「Bot 接入说明」打开本指南。

- **Orca Bot**：把整个 `skills/topology-dispatch/` 放进目标 Bot 的 `skills/` 目录，并开启该 Bot 的新对话。技能目录包含脚本，可独立于本仓库运行。
- **兼容 Agent Skills 的其他助手**：当新版进入公开仓库后，可以运行 `npx skills add https://github.com/heartInsert/topology-dispatch --skill topology-dispatch`，再在运行 Orca 的机器上使用。

在 Orca 宿主机上使用本仓库附带的 CLI，需要 Node.js 20 或更新版本。以下命令可由 Bot 直接调用：

```sh
# 当前 Bot 的事项
orca bot item list --all --limit 100 --json |
  node tools/publish-snapshot.mjs --format orca-items -

# 已授权的 Jira 查询
orca jira search 'project = ENG' --limit 50 --json |
  node tools/publish-snapshot.mjs --format orca-jira --scope 'ENG' -

# 以独立名称发布调度流程
node tools/publish-snapshot.mjs --feed release-check snapshot.json

# 查找可读流程并读回拓扑与状态
node tools/read-snapshot.mjs --list
node tools/read-snapshot.mjs --feed release-check
```

技能已安装时，Bot 可直接运行技能内对应的 `scripts/` 文件。CLI 使用当前 `ORCA_USER_DATA_PATH`，也可用 `--profile` 指定宿主的绝对路径。同一 profile 下各命名流程独立存放，面板可切换流程。省略 `--feed` 时沿用默认快照。发布返回内容修订号，读回同一流程时可以比较该修订号。

标准 Jira 和 Orca 事项投影包含卡号、工作流状态及可用来源链接。完整拓扑依赖、实际运行记录和派发顺序由调度器通过 v1 快照提供。

Worker 只读取该 profile 的专用快照文件。数据留在本机，采集继续使用 Bot 原有的 Jira 或 Orca 权限；面板无需配置这些服务的凭据。

## 开发验证

```sh
orca plugin validate . --json
node --test test/*.test.mjs
```

浏览器回放使用系统已有的 Chromium 和 Playwright Core。脚本在测试结束时关闭本地 HTTP 服务和浏览器进程。

```sh
npm install --no-save --no-package-lock playwright-core
PANEL_CHROME_PATH='/path/to/chromium' node test/replay.mjs
```

本版本经过浏览器回放和 Orca 清单检查。隔离桌面宿主中的原生加载尚待验证。

## 许可证

[MIT](LICENSE)
