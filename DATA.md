# Topology Dispatch 快照接口 v1

面板消费调度器提供的 JSON。内置合成示例在 `panel/data/`，顶部「打开本地快照…」可选择另一份大小不超过 2 MiB 的 v1 JSON。导入的数据保存在当前面板内存，重载时回到默认合成示例。面板只用相对路径读取随包 JSON，并将用户选取的本地 JSON 在沙箱内解析。

## 顶层字段

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `version` | 固定为 `1` | 数据格式版本 |
| `source` | `{kind, label}` | `kind` 为 `historical`、`projection`、`synthetic`，`label` 为来源名称 |
| `updatedAt` | 带时区的 ISO 8601 时间或空值 | 快照观测时间。界面统一用 UTC+8 显示 |
| `hosts` | 主机条目数组或空值 | 每条对应一个槽位，`id` 为任意唯一标识 |
| `cloud` | `{available?, limit?, complete?, tasks?, updatedAt?}` 或空值 | 可用并行位、总限额、任务清单的完整性与各任务 |
| `cards` | 工单条目数组或空值 | 每张卡包含 `nodes`，阶段间以 `dependsOn` 引用同卡节点 |
| `queue` | `{ordered?, blocked?, updatedAt?}` 或空值 | `ordered` 保留调度器顺序，含候选和按序等待槽位的条目。其他阻塞沿用 `blocked` 顺序 |

仅 `version` 和 `source` 必填。缺失或空值表示未提供，空数组表示生产方明确给出了空清单。已提供的局部时间优先显示在对应条目上。

## 条目

每个条目使用非空字符串 `id` 与 `title`。同一列表中的标识唯一。可选通用字段为 `state`、`note`、`updatedAt`、`blockers`、`links`。

| 字段 | 格式与语义 |
| --- | --- |
| `state` | `candidate` 候选、`claimed` 已认领、`accepted` 实际受理、`completed` 完成、`receipt_unknown` 回执未知。辅助值为 `blocked`、`unknown`、`available`、`occupied`、`historical`。缺失状态显示为「缺少数据」 |
| 主机 `name` | 可选显示名称。省略时显示槽位标识，既有 `mac` 和 `windows` 标识继续显示为 Mac 和 Windows |
| 主机 `machineIdle` | 布尔值或空值，独立于槽位状态。回执未知显示「待对账」，即使实机探测为空闲 |
| 主机 `releaseCondition` | 调度器提供的释放依据或条件 |
| Cloud 任务 `providerState` | `queued`、`running`、`finished`、`failed` 或 `unknown`，与调度认领或受理状态独立 |
| 阶段 `dependsOn` | 上游节点 ID 数组。上游 Jira Blocks 可用带卡号的节点承载。缺失上游与存在环的未解析部分均提示 |
| 队列 `routes`、`cardId` | 路径数组与可跳转的工单 ID。跳转需要该工单随快照提供 |
| `blockers[]` | `{kind, target?, text}`。类别为 `card`、`slot`、`evidence`、`authorization` 或 `unknown`。`target` 给卡号、槽、凭证或授权主体，`text` 给具体阻塞 |
| `links[]` | `{kind, label, url?}`。类别为 `jira`、`pr`、`run`、`receipt` 或 `evidence`。提供当时拿到的无凭据 HTTPS URL。只有标识时省略 URL |

阶段的排序由依赖边决定。队列顺序、阶段状态、槽位状态与放行条件由调度数据提供。底层执行的原始回执、GitHub SHA 和证据可按需要附注。

完整合成样本见 [synthetic.json](panel/data/synthetic.json)。公开版本随包提供此样本。
