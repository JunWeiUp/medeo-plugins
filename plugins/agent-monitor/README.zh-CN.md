# Agent 监控（Agent Monitor）

专为 macOS 上的 AI Agent 打造的实时监控仪表盘、菜单栏状态指示器与顶部悬浮「灵动状态岛」，并作为可观测中枢串联起 Medeo 官方插件生态。

## 核心能力

1. **多端 AAA 实时会话聚合（Swarm 视图）**：只读聚合 **Claude Code / Desktop**、**Codex**、**DeepSeek Harness**、**Antigravity**、**Cursor**、**Gemini CLI**、**OpenCode** 会话，按「等待输入 → 疑似卡死 → 运行中 → 刚完成」自动置顶排序。
2. **进程树与卡死告警**：按 Agent 家族聚合主进程及其派生的子 Shell、编译器、MCP 服务与子 Agent，识别僵死 / 长时间 0% CPU 挂起 / 失控飙高 CPU，支持二次确认后安全发送 `SIGTERM` / `SIGKILL`。
3. **公网出口 IP 与 IPv6 防封卫士**：检测系统代理、VPN/TUN 虚拟网卡、公网 IPv4/IPv6 出口与国家/ASN，并实时列出 Agent 打开的非本地外连 Socket；开启 IPv4 代理但存在 IPv6 直连暴露或地区漂移时立即红牌告警。
4. **磁盘、Git Worktree 与构建缓存审计**：统计 `~/.claude`、`~/.codex`、`~/.dsh`、`~/.gemini` 等目录体积，审计多仓库 `git worktree`（标注「Agent 使用中」「闲置超 7 天」「有未提交改动」）以及大型可重建构建产物（`target/`、`node_modules`、`build/`、`dist/`）。
5. **定时任务治理**：统一展示用户 `crontab` 与 `~/Library/LaunchAgents/*.plist`，高亮 Agent 相关任务，支持安全启停用户级 LaunchAgent。
6. **远程 SSH 与 Tailscale 节点**：自动汇总 `~/.ssh/config`、活跃 SSH 会话与 `tailscale status --json`，支持按需发起只读健康探测（负载 + 远端 Agent 进程数）。

## 官方插件生态联动

Agent 监控发现问题后，可直接调度已安装的官方插件形成闭环（未安装时支持在界面内一键引导安装）：

- **联动 Mac 清理（`app.medeo.mac-cleaner`）**：从磁盘告警或构建产物一键跳转至 Mac 清理的 Claude / Codex / 磁盘分析视图。
- **联动窗口环（`app.medeo.window-ring`）**：对等待输入的 Agent 会话一键「聚焦 + 左半屏 / 右半屏」分屏对比。
- **联动剪贴板（`app.medeo.clipboard`）**：一键生成脱敏诊断快照（自动剔除用户名与 API Key/Token），进入剪贴板历史。
- **联动网盘（`app.medeo.netdisk`）**：一键将脱敏 Markdown 体检报告归档至 Medeo 云盘。
- **联动截图录屏（`app.medeo.screenshot`）**：Agent 卡死或异常时一键唤起 120Hz 问题录屏保留现场。
- **联动启动器（`app.medeo.launcher`）**：输入 `mon` 搜索实时告警、会话、进程组、worktree 与远程节点；也支持把任意 PID、路径或 IP「发送到 › 在 Agent 监控中定位」。

## 快捷键与命令

- `⌥⇧M`（`monitor.open`）：打开 Agent 监控主面板
- `⌥⇧I`（`monitor.island`）：显示/隐藏顶部悬浮灵动状态岛
- `monitor.refresh`：立即刷新全部监控数据
- `monitor.snapshot`：复制脱敏诊断快照
- `monitor.inspect`：按 PID、会话、路径或 IP 快速定位
