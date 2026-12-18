# Agent Monitor

Live control-plane dashboard, menu-bar status indicator, and floating Dynamic Island pill for your AI Agents on macOS — built to work seamlessly with the entire Medeo Desktop official plugin ecosystem.

## What It Monitors

1. **Multi-AAA Live Sessions**: Aggregates recent sessions across **Claude Code / Desktop**, **Codex**, **DeepSeek Harness**, **Antigravity**, **Cursor**, **Gemini CLI**, and **OpenCode** (strictly read-only), prioritized by `Waiting for Input → Stalled → Running → Recently Done`.
2. **Process Trees & Stall Detection**: Groups every running AI Agent together with its spawned shells, compilers, MCP servers, and subagents; flags zombie/hung/runaway children and offers confirmation-gated `SIGTERM` / `SIGKILL`.
3. **Outbound Network & IPv6 Anti-Ban Guard**: Inspects system proxy, VPN/TUN interfaces, public exit IPv4/IPv6 + country/ASN, and per-Agent external sockets — alerting immediately when direct IPv6 exposure or region drift risks account bans.
4. **Disk, Git Worktrees & Build Caches**: Audits `~/.claude`, `~/.codex`, `~/.dsh`, `~/.gemini`, linked `git worktree` checkouts (marking `Active Agent`, `Stale >7d`, `Dirty`), and large rebuildable build artifacts (`target/`, `node_modules`, `build/`, `dist/`).
5. **Cron & LaunchAgents Governance**: Lists user `crontab` jobs and `~/Library/LaunchAgents/*.plist` entries, highlights Agent-related jobs, and lets you safely enable/disable user LaunchAgents.
6. **Remote SSH & Tailscale Nodes**: Combines `~/.ssh/config`, active SSH sessions, and `tailscale status --json`, with on-demand read-only SSH probing (`uptime` + remote Agent count).

## Medeo Ecosystem Integrations

Agent Monitor acts as the observability hub connecting the official plugins:

- **Mac Cleaner (`app.medeo.mac-cleaner`)**: Jump directly from high Agent disk/worktree alerts into Mac Cleaner's Claude/Codex/Projects views or Disk Analysis.
- **Window Ring (`app.medeo.window-ring`)**: Focus a waiting Agent session and snap it left/right in one click.
- **Clipboard (`app.medeo.clipboard`)**: Copy redacted diagnostic snapshots, SSH commands, or prune commands into your Clipboard history.
- **Netdisk (`app.medeo.netdisk`)**: Archive redacted Markdown diagnostic reports directly into Medeo Drive.
- **Screenshot & Recorder (`app.medeo.screenshot`)**: Trigger 120Hz Issue Recording immediately when an Agent stalls or misbehaves.
- **Launcher (`app.medeo.launcher`)**: Type `mon` to search live alerts, sessions, process groups, worktrees, and remotes, or use **Send to › Inspect in Agent Monitor** with any PID, path, or IP.

## Shortcuts & Commands

- `⌥⇧M` (`monitor.open`): Open Agent Monitor dashboard
- `⌥⇧I` (`monitor.island`): Toggle the top floating Dynamic Island status pill
- `monitor.refresh`: Rescan all telemetry
- `monitor.snapshot`: Copy redacted diagnostic report
- `monitor.inspect`: Jump directly to a matching PID, path, IP, or session
