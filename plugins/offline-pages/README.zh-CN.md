# 离线保存网页

[English](README.md)

Medeo 官方内置插件（`app.medeo.offline-pages`），用于接收 Medeo Chrome 扩展归档的完整网页文件（`.medeoweb`）并写入 Medeo 同步盘，同时提供零解包的离线流式回放与预览。

## 功能

- **`.medeoweb` 文件关联**：声明 `.medeoweb` 格式解析能力；访达中双击可直接弹出独立离线回放窗口，在 Createspace / Drive 资产列表中单击可侧栏预览、双击可大图预览。
- **零解包流式回放**：按需分块解密 `PPBN` v1（ChaCha20-Poly1305）归档，无需解包落盘，完整支持跨块 HTTP Range `206` 音视频拖动播放。
- **每会话独立回环源**：每个归档挂载在独立 `http://<sessionId>.localhost:<port><原始路径>` 源下，保留 SPA 路由与相对路径，多归档同时打开零串扰。
- **纯离线安全沙箱**：强制离线 CSP、对缺失的第三方埋点脚本静默兜底，并拦截外链跳转弹出提示条。
- **Chrome 扩展接收服务**：通过本机回环接口（含扩展源 CORS 与 Chrome PNA 校验）直接接收网页归档并同步到 Medeo 同步盘。
