# Topology Dispatch · 拓扑派发台

面向通用任务卡工作流的 Orca 侧栏插件。用本地调度快照查看任务间的依赖、派发顺序和执行资源。

A read-only Orca sidebar for task-card dependencies, dispatch queues, and execution capacity. It visualizes exported snapshots from any scheduler that implements the v1 format. The bundled demo uses synthetic data. The interface is currently in Simplified Chinese.

![跨卡执行图，已选中等待集成槽的任务卡](media/dag.png)

## 安装与使用

需要 Orca 1.4.246 或更新版本。可在 Orca 的插件设置从 GitHub 仓库 `heartInsert/topology-dispatch` 安装，或在收录后从 Orca 社区目录搜索「Topology Dispatch」。安装时 Orca 会请求运行沙箱面板的同意。

- **任务拓扑**是首页。显示当前尝试、跨卡依赖与调度顺序。点选卡片可查看阻塞原因、直接上游、已知下游及来源链接。卡内阶段可从详情打开。
- **执行与槽位**列出执行卡、尚未确认执行的卡，以及调度器提供的资源状态和释放条件。
- **候选队列**按调度快照提供的顺序显示队列和阻塞。图上的拓扑层展示依赖，队列顺序由调度器决定。

首页默认聚焦正在执行、待确认和可派发卡及其相邻卡。可切换查看全部。窄侧栏会把队列中的首个明确可派发条目提到图上方，较长的执行图可在图内横向滚动。

启动时显示合成示例。选择「打开本地快照…」可导入自己的 [v1 快照](DATA.md)。旧快照仍可打开，跨卡边缺失时会提示。导入仅在当前面板内存中使用。过期、历史或采集失败的快照使用上次观测措辞。插件声明零额外 Orca 权限，外部链接由用户点击后经 Orca 打开。

## 开发验证

```sh
orca plugin validate . --json
node --test test/model.test.mjs
```

浏览器回放使用系统已有的 Chromium 和 Playwright Core。脚本在测试结束时关闭本地 HTTP 服务和浏览器进程。

```sh
npm install --no-save --no-package-lock playwright-core
PANEL_CHROME_PATH='/path/to/chromium' node test/replay.mjs
```

本版本经过浏览器回放和 Orca 清单检查。隔离桌面宿主中的原生加载尚待验证。

## 许可证

[MIT](LICENSE)
