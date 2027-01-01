# Medeo 插件

[English](README.md)

Medeo 桌面端插件源码。每个插件位于 `plugins/<名称>/`，依赖公开的
[`@one2x/medeo-plugin-sdk`](https://www.npmjs.com/package/@one2x/medeo-plugin-sdk) 与
[`@one2x/medeo-plugin-cli`](https://www.npmjs.com/package/@one2x/medeo-plugin-cli) 构建。

| 插件 | ID | 运行时 | 功能 |
|---|---|---|---|
| [Agent 监控](plugins/agent-monitor) | `app.medeo.agent-monitor` | node | AI Agent 实时监控仪表盘与顶部悬浮状态岛：多端 AAA 会话、进程树与卡死告警、IP/IPv6 防封卫士、Worktree、定时任务、SSH/Tailscale 节点，并串联官方插件生态 |
| [剪贴板](plugins/clipboard) | `app.medeo.clipboard` | node | 文本、富文本、图片与文件的剪贴板历史 |
| [启动器](plugins/launcher) | `app.medeo.launcher` | sandbox | ⌥Space 搜索框：应用、计算、换算、插件命令 |
| [Mac 清理](plugins/mac-cleaner) | `app.medeo.mac-cleaner` | node | 找出缓存、日志与残留，只把你选中的移到废纸篓 |
| [截图](plugins/screenshot) | `app.medeo.screenshot` | node | 截取屏幕任意区域并就地标注 |
| [窗口环](plugins/window-ring) | `app.medeo.window-ring` | sandbox | 用环形菜单或快捷键移动、缩放窗口 |
| [窗口管理](plugins/window-switcher) | `app.medeo.window-switcher` | sandbox | 在屏幕左边缘的侧栏、⌘Tab（Windows 上是 Alt+Tab）和搜索里列出所有应用的窗口，准确切到选中的那一个；还能把一组窗口存成工作区（macOS、Windows，需 Medeo 0.1.94 或更新版本） |
| [网盘](plugins/netdisk) | `app.medeo.netdisk` | sandbox | Medeo 网盘文件夹的文件管理：存入、取出、拖出、改名、删除、同步状态（macOS，需 Medeo 0.1.44+） |
| [离线保存网页](plugins/offline-pages) | `app.medeo.offline-pages` | node | 接收 Chrome 完整网页归档写入同步盘，并零解包离线回放 `.medeoweb` 文件 |
| [测试实验室](plugins/test-lab) | `app.medeo.test-lab` | sandbox | 每个权限一个页签，体验插件的全部能力 |

## 开发

需要 Node.js 22.18+（测试直接 import TypeScript）。

```bash
npm install
npm run typecheck
npm test
npm run pack                       # 全部插件 → dist/，用临时密钥签名
npm run pack -- launcher           # 只打一个
npm run pack -- --key /仓库外/key.pem
npx medeo-plugin dev plugins/launcher   # 改动即重建并加载进运行中的 Medeo
```

### 改一个已经装着的插件

不用卸载，也不用重装（需要 Medeo 0.1.89+）：

1. 打开 Medeo 的插件中心 →「开发者」，打开「开发者模式」。
2. 在本仓库运行 `npx medeo-plugin dev plugins/<名称>`。
3. 第一次 Medeo 会问「覆盖安装当前插件？」，确认一次。之后每次保存，一两秒就生效，不再询问。

开发版用这台电脑自己的密钥签名，数据和正式版分开放。想换回正式版：按 `Ctrl-C` 结束 `dev`，在「发现」页点这个插件的
「替换为原版」，它原来的数据还在。看日志、执行命令：`npx medeo-plugin logs <插件 ID>`、`npx medeo-plugin run <插件 ID> <命令>`。

### 插件算谁的

Medeo 按 `about.json` 里 `repository` 所属的 GitHub 账号显示开发者
（`https://github.com/JunWeiUp/medeo-plugins/…` 显示 `JunWeiUp`）。Medeo 自己的插件在 `about.json` 里加
`"official": true`，改为显示「Medeo 官方」；只有用官方密钥签名的包才认这个标记。两种插件都发布在
同一个 npm 组织 `@medeo-plugin`。

签名密钥不要提交进仓库。与已安装版本签名密钥不同的包会被视为另一个发布者。

官方签名发布由本仓库（`JunWeiUp/medeo-plugins`）通过
[`.github/workflows/release-plugins.yml`](.github/workflows/release-plugins.yml) 直接构建并发布到 npm
（`@medeo-plugin/plugin-<slug>`）。升级对应插件 `manifest.json` 的 `version` 后合入 `main`
（或手动触发该 workflow）即可发布。改了内容却没升版本的插件会在运行结果里提醒，npm 上保持原样。

## 许可证

MIT
