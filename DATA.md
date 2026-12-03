# Topology Dispatch 快照接口 v1

面板消费调度器提供的 JSON。内置合成示例在 `panel/data/`，顶部「打开本地快照…」可选择另一份大小不超过 2 MiB 的 v1 JSON。手工导入的数据只保存在当前面板内存。在 Orca 中，面板重载后恢复 Bot 数据模式。

## Bot 发布接口

`node tools/publish-snapshot.mjs [--format snapshot|orca-items|orca-jira] [--profile <绝对路径>] [--feed <名称>] [--scope <范围>] <文件或 ->` 接受 JSON。`-` 从标准输入读取。`--profile` 默认从 `ORCA_USER_DATA_PATH` 取得。请向运行此插件的同一个 Orca profile 投递。

- `snapshot` 接受下表的 v1 对象，保留调度器给出的观测时间、依赖边和队列顺序。
- `orca-items` 接受 `orca bot item list --json` 的成功结果。Orca 事项号映射为 `ITEM-<编号>`，保留可用的 HTTPS 来源链接。输入有下一页时，范围会注明当前页。
- `orca-jira` 接受 `orca jira issue --json` 或 `orca jira search --json` 的成功结果。保留 Jira Key、URL 和状态类别。`--scope` 可为查询范围设置显示名称。

两种直接适配器只根据读取结果展示工作流状态。`处理中` 表示源系统工作流，`执行中` 需要调度器提供实际运行证据。适配器将完整性标为部分数据，因为原命令没有返回完整的跨卡边、调度顺序和执行记录。用于适配的 CLI JSON 应从现场直接管道送入；历史重放请提供标明原观测时间的 v1 快照。

发布成功时输出 `{ok: true, bytes, cards, feed, revision}` 并以退出码 0 结束。`revision` 是写入内容的 SHA-256。失败时退出码非零，之前的有效文件仍可读取。每份快照压缩为 JSON 后上限 512 KiB。CLI 原子替换该流程的快照。同名流程的并发投递以最后一次成功替换为准。

## Bot 读取接口

`node tools/read-snapshot.mjs [--profile <绝对路径>] [--list | [--feed <名称>] [--since <修订号>]]` 可以直接由 Bot 调用。读取使用和发布相同的 Orca profile，面板关闭时也可调用。

- `--list` 返回 `{ok: true, feeds: [...]}`。
- `status: "ready"` 返回当前 `snapshot`、`feed`、`revision` 和 `freshness`。
- `status: "empty"` 表示该流程目前没有快照。
- 提供 `--since` 且修订号一致时返回 `status: "unchanged"`、当前修订号和新鲜度。读取方继续使用手头的 JSON。
- 文件损坏或参数无效时以非零退出码结束。可从标准错误读取原因。

流程名由 1–64 个小写字母、数字或连字符组成，首尾为字母或数字。默认流程沿用 `<profile>/topology-dispatch-feed/snapshot.json`，其他名称各有一个独立文件。流程名用于区分数据，同一 OS 用户下有权访问此 profile 的 Bot 均可读取。面板通过 Worker 的内部 `dispatch.feed.read` 请求读取同一份数据。

## 顶层字段

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `version` | 固定为 `1` | 数据格式版本 |
| `source` | `{kind, label, scope?, status?, staleAfterSeconds?}` | `kind` 为 `historical`、`projection`、`synthetic`，`label` 为来源名称。`scope` 表示收集范围，`status` 可为 `ok`、`partial` 或 `failed` |
| `updatedAt` | 带时区的 ISO 8601 时间或空值 | 快照观测时间。界面统一用 UTC+8 显示 |
| `hosts` | 主机条目数组或空值 | 每条对应一个槽位，`id` 为任意唯一标识 |
| `cloud` | `{available?, limit?, complete?, tasks?, updatedAt?}` 或空值 | 可用并行位、总限额、任务清单的完整性与各任务 |
| `cards` | 工单条目数组或空值 | 每张任务卡包含全局唯一 `id`，可通过 `dependsOn` 引用其他任务卡 |
| `topologyComplete` | 布尔值或空值 | `true` 表示覆盖范围内的跨卡依赖已完整导出，`false` 表示部分导出 |
| `queue` | `{ordered?, blocked?, updatedAt?}` 或空值 | `ordered` 保留调度器顺序，含候选和按序等待槽位的条目。其他阻塞沿用 `blocked` 顺序 |

仅 `version` 和 `source` 必填。缺失或空值表示未提供，空数组表示生产方明确给出了空清单。已提供的局部时间优先显示在对应条目上。

## 条目

每个条目使用非空字符串 `id` 与 `title`。同一列表中的标识唯一。可选通用字段为 `state`、`note`、`updatedAt`、`blockers`、`links`。

| 字段 | 格式与语义 |
| --- | --- |
| `state` | `planned` 计划中、`in_progress` 处理中、`candidate` 候选、`ready` 可派发、`claimed` 已认领、`accepted` 已受理、`running` 执行中、`completed` 完成、`failed` 失败、`canceled` 已取消、`receipt_unknown` 回执未知。辅助值为 `blocked`、`unknown`、`available`、`occupied`、`historical`。缺失状态显示为「缺少数据」 |
| 主机 `name` | 可选显示名称。省略时显示槽位标识，既有 `mac` 和 `windows` 标识继续显示为 Mac 和 Windows |
| 主机 `machineIdle` | 布尔值或空值，独立于槽位状态。回执未知显示「待对账」，即使实机探测为空闲 |
| 主机 `releaseCondition` | 调度器提供的释放依据或条件 |
| Cloud 任务 `providerState` | `queued`、`running`、`finished`、`failed` 或 `unknown`，与调度认领或受理状态独立 |
| 任务卡 `dependsOn` | 上游卡 ID 数组。明确没有上游时用空数组，未导出依赖时省略。缺失上游与成环时界面会提示 |
| 任务卡 `attempts`、`currentAttemptId` | 尝试为 `{id, state?, executor?, startedAt?, updatedAt?, links?}`。当前尝试由 `currentAttemptId` 明确指向，历史尝试不计作在跑。对应尝试缺失时显示缺少数据 |
| 任务卡 `nodes` | 可选的旧版卡内阶段数组。阶段的 `dependsOn` 引用同卡内阶段 ID，卡内阶段按需打开 |
| 队列 `routes`、`cardId` | 路径数组与可跳转的工单 ID。跳转需要该工单随快照提供 |
| `blockers[]` | `{kind, target?, text}`。类别为 `card`、`slot`、`evidence`、`authorization` 或 `unknown`。首项用于卡面摘要，详情保留全部原因。 |
| `links[]` | `{kind, label, url?}`。类别为 `jira`、`item`、`pr`、`run`、`receipt` 或 `evidence`。提供当时拿到的无凭据 HTTPS URL。只有标识时省略 URL |

跨卡图按依赖边排序。派发顺序、卡片状态、槽位与放行条件由调度器提供。执行中列表要求卡的有效状态为 `running`，调度器可在卡级直接提供该状态，或以当前尝试提供更具体的执行状态。`ready` 由调度器确认，面板从依赖图推不出资源或授权已经满足。

`projection` 的过期间隔默认为 300 秒，可用 `source.staleAfterSeconds` 指定 1 到 86400 秒。过期、历史、采集失败或观测时间异常时，面板将执行状态标为上次观测。覆盖范围内有部分采集时可标记 `partial`，并提供范围。旧快照可继续使用 `nodes`，界面会指出跨卡依赖缺失。

完整合成样本见 [synthetic.json](panel/data/synthetic.json)。公开版本随包提供此样本。
