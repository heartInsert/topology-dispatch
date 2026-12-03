---
name: topology-dispatch
description: Read or publish named Topology Dispatch workflows and their latest card snapshots. Use when asked to read a topology, check a published revision, or refresh the panel from Jira, Orca Bot items, or a scheduler. 读取拓扑派发台流程，或投递 Jira、Orca 事项和调度快照。
---

# Topology Dispatch

Use Node.js 20 or newer and resolve the scripts relative to this installed skill directory. Use the panel's Orca host and profile, selected by `ORCA_USER_DATA_PATH` or a known absolute `--profile` path. For a remote agent, use an authorized execution route on that host.

## Read a workflow

Run [scripts/read-snapshot.mjs](scripts/read-snapshot.mjs) with `--list` to find flow names and `--feed <name>` to read the requested flow. Without `--feed`, it reads `default`. The result has a `status` and, when ready, the v1 `snapshot`, `revision` and `freshness`. `empty` means the flow has no snapshot. With `--since <revision>`, `unchanged` reuses the copy you already have; freshness is still evaluated for this read. Treat `lastSeen` states as historical observations.

## Publish a workflow

Use [scripts/publish-snapshot.mjs](scripts/publish-snapshot.mjs) with the requested `--feed <name>`. Use a distinct lowercase name for a workflow that should keep its own snapshot. The source determines the input:

- **Bot items.** Pipe authorized `orca bot item list --json` output to the publisher with `--format orca-items -`. Use `--bot` only when the requested Bot is named.
- **Jira.** Pipe `orca jira issue <key> --json` or `orca jira search '<scoped JQL>' --json` to the publisher with `--format orca-jira -`. Use the caller's existing Jira access and requested scope.
- **Scheduler.** Pass the path to an existing Topology Dispatch v1 JSON snapshot, or pipe it to `--format snapshot -`. Preserve source timestamps, verified card IDs, dependency edges, running evidence and queue order.

To send the current Bot's open items:

```sh
"${ORCA_CLI_COMMAND:-orca}" bot item list --json |
  node /absolute/path/to/topology-dispatch/scripts/publish-snapshot.mjs --feed daily-triage --format orca-items -
```

Each publication replaces the snapshot for that named flow. An ordinary Jira or Orca item listing represents workflow status only. Use a scheduler snapshot when dependencies, actual runs, and dispatch order are required. For confirmation, read the same flow and compare the returned revision to the publisher's revision. Report local publication and panel verification according to what you observed.
