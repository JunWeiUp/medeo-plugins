# Offline Pages

[简体中文](README.zh-CN.md)

Built-in Medeo plugin (`app.medeo.offline-pages`) that receives complete web page archives (`.medeoweb`) from the Medeo Chrome Extension into your Medeo Drive folder and replays them completely offline with zero disk unpacking.

## Features

- **File association (`.medeoweb`)**: Registers `.medeoweb` with Medeo so double-clicking in Finder opens a standalone offline replay window and clicking inside Createspace / Drive previews inline.
- **Zero-unpack streaming replay**: Decrypts encrypted `PPBN` v1 archives on the fly (ChaCha20-Poly1305) with cross-chunk HTTP Range `206` support for audio/video playback.
- **Per-session isolated origin**: Mounts each archive at `http://<sessionId>.localhost:<port><originalPathname>` so SPA routers, relative imports, and multiple open archives never collide.
- **Strict offline sandbox**: Enforces an offline-only CSP, stubs missing third-party analytics/telemetry requests, and blocks external `<a href>` navigation with a non-intrusive toast.
- **Extension receiver**: Accepts `.medeoweb` uploads over localhost with Chrome Private Network Access (PNA) & extension-origin CORS protection, syncing saved archives to Medeo Drive.
