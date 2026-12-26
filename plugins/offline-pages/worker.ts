import { appWindows, channel, definePlugin, drive, files, i18n, notifications } from '@one2x/medeo-plugin-sdk';
import { existsSync } from 'node:fs';
import { copyFile, rename, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { ArchiveStore, type SavedArchiveRecord } from './src/archive-store';
import { OfflinePagesServer, type AssetsSyncResult, type ReplaySession } from './src/replay-server';

interface PendingReplay {
  id: string;
  title: string;
  url: string;
  replayUrl: string;
}

interface DriveRootInfo {
  rootPath: string;
  label: string;
  folderId?: string;
}

let store: ArchiveStore | null = null;
let server: OfflinePagesServer | null = null;
let serverReady: Promise<{ port: number; origin: string }> | null = null;
const pendingReplays: PendingReplay[] = [];
let uiReady = false;
let deactivated = false;
const pendingDriveRequests = new Map<string, (res: { ok: boolean; error?: string }) => void>();
let pendingDrivePrompt: { requestId: string; folderId?: string } | null = null;

async function resolveGrantedDriveRoot(): Promise<DriveRootInfo | null> {
  try {
    const listed = await files.result(await files.roots());
    const granted = listed.find((r) => r.available && r.name && existsSync(r.name));
    if (!granted) return null;
    const label = path.basename(granted.name) || granted.name;
    let folderId: string | undefined;
    try {
      const folders = await drive.folders();
      const matched =
        folders.find((f) => f.name === label) ??
        folders.find((f) => granted.name.endsWith(`/${f.name}`) || granted.name.endsWith(`\\${f.name}`)) ??
        (folders.length === 1 ? folders[0] : undefined);
      folderId = matched?.id;
    } catch {
      /* offline or unavailable */
    }
    return { rootPath: granted.name, label, folderId };
  } catch {
    return null;
  }
}

async function tr(key: string, fallback: string, params?: Record<string, string | number>): Promise<string> {
  try {
    return await i18n.t(key, params ?? {});
  } catch {
    return fallback;
  }
}

async function openPreviewHostWindow(visible: boolean): Promise<void> {
  const title = await tr('window.preview_host', 'Offline Pages');
  if (visible) {
    await appWindows.open({
      id: 'preview-host',
      entry: 'ui/index.html',
      title,
      width: 420,
      height: 160,
    });
    return;
  }
  await appWindows.open({
    id: 'preview-host',
    entry: 'ui/index.html',
    title,
    width: 48,
    height: 24,
    panel: true,
  });
  await appWindows.hide('preview-host').catch(() => {});
}

async function ensureDriveRootAccess(): Promise<DriveRootInfo | null> {
  const existing = await resolveGrantedDriveRoot();
  if (existing) return existing;

  const folders = await drive.folders().catch(() => []);
  if (!folders.length) return null;

  const requestId = randomBytes(6).toString('hex');
  const folderId = folders.length === 1 ? folders[0].id : undefined;

  const granted = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const timer = setTimeout(() => {
      pendingDriveRequests.delete(requestId);
      resolve({ ok: false, error: 'timeout' });
    }, 60_000);
    pendingDriveRequests.set(requestId, (res) => {
      clearTimeout(timer);
      pendingDriveRequests.delete(requestId);
      resolve(res);
    });
    if (uiReady) {
      void openPreviewHostWindow(true)
        .then(() => channel.post({ type: 'request-drive-folder', requestId, folderId }))
        .catch(() => resolve({ ok: false, error: 'ui_open_failed' }));
    } else {
      pendingDrivePrompt = { requestId, folderId };
      void openPreviewHostWindow(true).catch(() => resolve({ ok: false, error: 'ui_open_failed' }));
    }
  });

  await appWindows.close('preview-host').catch(() => {});
  uiReady = false;
  if (!granted.ok) return null;
  return await resolveGrantedDriveRoot();
}

async function writeArchiveAtomicallyToDir(
  dirPath: string,
  sourceFilePath: string,
  baseTitle: string,
): Promise<string> {
  let fileName = `${baseTitle}.medeoweb`;
  let destPath = path.join(dirPath, fileName);
  for (let n = 2; existsSync(destPath) && n < 500; n++) {
    fileName = `${baseTitle} (${n}).medeoweb`;
    destPath = path.join(dirPath, fileName);
  }
  const tmpPath = path.join(dirPath, `.${fileName}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    await copyFile(sourceFilePath, tmpPath);
    await rename(tmpPath, destPath);
    return fileName;
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function watchDriveUpload(folderId: string, fileName: string, recordId: string): Promise<void> {
  const deadline = Date.now() + 3 * 60_000;
  while (!deactivated && Date.now() < deadline) {
    await new Promise<void>((r) => {
      const t = setTimeout(r, 2500);
      t.unref?.();
    });
    if (deactivated) return;
    try {
      const states = await drive.fileStates(folderId, [fileName]);
      const st = states[fileName];
      if (st?.state === 'synced') {
        const title = await tr('notification.uploaded_title', 'Synced to My assets');
        void notifications.show(`uploaded-${recordId}`, title, fileName).catch(() => {});
        return;
      }
      if (st?.state === 'failed') return;
    } catch {
      return;
    }
  }
}

async function syncArchiveToMedeoAssets(record: SavedArchiveRecord): Promise<AssetsSyncResult> {
  const safeName =
    record.title
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || record.id;

  const grantedDrive = await ensureDriveRootAccess();
  if (!grantedDrive) {
    return { attempted: true, synced: false, reason: 'drive_folder_not_connected' };
  }

  try {
    const fileName = await writeArchiveAtomicallyToDir(grantedDrive.rootPath, record.filePath, safeName);
    if (grantedDrive.folderId) {
      void watchDriveUpload(grantedDrive.folderId, fileName, record.id);
    }
    return { attempted: true, synced: true, fileName };
  } catch (error) {
    return {
      attempted: true,
      synced: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function ensureServices(storageDir: string): Promise<{ port: number; origin: string }> {
  if (!store) store = new ArchiveStore(storageDir);
  if (!server) {
    server = new OfflinePagesServer(store, {
      onArchiveSaved: async (record: SavedArchiveRecord, opts: { syncAssets: boolean }) => {
        const assetsSync: AssetsSyncResult = opts.syncAssets
          ? await syncArchiveToMedeoAssets(record)
          : { attempted: false, synced: false };
        if (assetsSync.synced) {
          await store!.markAssetsSynced(record.id, true, assetsSync.fileName).catch(() => {});
        }
        const savedTitle = await tr('notification.saved_title', 'Web page saved offline');
        const body = assetsSync.synced
          ? await tr(
              'notification.saved_synced_body',
              `${assetsSync.fileName || record.title} · Saved to Drive`,
              { name: assetsSync.fileName || record.title },
            )
          : record.title;
        void notifications.show(`saved-${record.id}`, savedTitle, body).catch(() => {});
        return assetsSync;
      },
    });
  }
  if (!serverReady) {
    serverReady = server.start().catch((error) => {
      serverReady = null;
      throw error;
    });
  }
  return serverReady;
}

async function openPreview(session: ReplaySession): Promise<PendingReplay> {
  const payload: PendingReplay = {
    id: `replay-${session.sessionId}`,
    title: session.title,
    url: session.url,
    replayUrl: session.replayUrl,
  };
  if (uiReady) {
    await openPreviewHostWindow(false);
    await channel.post({ type: 'open-replay', replay: payload }).catch(() => {});
  } else {
    pendingReplays.push(payload);
    await openPreviewHostWindow(false);
  }
  return payload;
}

export const { activate, deactivate } = definePlugin({
  activate(context) {
    deactivated = false;
    const storageDir = context.storagePath || process.cwd();

    // Headless background startup: ready to receive Chrome Extension archives and serve .medeoweb previews.
    void ensureServices(storageDir).catch((err) => {
      console.error('[offline-pages] failed to start local server:', err);
    });

    const unsubscribe = channel.onMessage((raw) => {
        const msg = raw as {
          type?: string;
          requestId?: string;
          ok?: boolean;
          error?: string;
        } | null;

        if (msg?.type === 'ui-ready') {
          uiReady = true;
          if (pendingDrivePrompt) {
            const prompt = pendingDrivePrompt;
            pendingDrivePrompt = null;
            void channel.post({ type: 'request-drive-folder', ...prompt }).catch(() => {});
          }
          while (pendingReplays.length > 0) {
            const next = pendingReplays.shift()!;
            void channel.post({ type: 'open-replay', replay: next }).catch(() => {});
          }
        } else if (msg?.type === 'replay-opened') {
          // The standalone BrowserView window owns its own native window lifecycle; dismiss the tiny helper host.
          if (!pendingDrivePrompt && pendingReplays.length === 0) {
            uiReady = false;
            void appWindows.close('preview-host').catch(() => {});
          }
        } else if (msg?.type === 'drive-folder-result' && msg.requestId) {
          const resolve = pendingDriveRequests.get(msg.requestId);
          if (resolve) resolve({ ok: Boolean(msg.ok), error: msg.error });
        }
      });
    context.subscriptions.push({ dispose: unsubscribe });

    context.commands.register('offline-pages.status', async () => {
      const info = await ensureServices(storageDir);
      const records = await store!.list();
      return {
        ok: true,
        port: info.port,
        origin: info.origin,
        archiveCount: records.length,
      };
    });

    // Preview provider entry point: mounts a local .medeoweb and returns an isolated loopback preview URL.
    context.commands.register('offline-pages.prepare-replay', async (args) => {
      const input = (args ?? {}) as { id?: string; path?: string };
      await ensureServices(storageDir);
      let filePath = input.path;
      let title: string | undefined;
      let archiveId: string | undefined;
      if (!filePath && input.id) {
        const rec = await store!.get(input.id);
        if (!rec) throw new Error('Archive not found');
        filePath = rec.filePath;
        title = rec.title;
        archiveId = rec.id;
      }
      if (!filePath) throw new Error('Missing archive id or path');
      const session = await server!.mountFile(filePath, { archiveId, title });
      return {
        id: `replay-${session.sessionId}`,
        title: session.title,
        url: session.url,
        replayUrl: session.replayUrl,
      };
    });

    // OS / Finder double-click entry point via contributes.file_associations.
    context.commands.register('offline-pages.open-file', async (args) => {
      const input = (args ?? {}) as { path?: string };
      if (!input.path || typeof input.path !== 'string') {
        throw new Error('Missing file path');
      }
      await ensureServices(storageDir);
      const session = await server!.mountFile(path.resolve(input.path));
      const replay = await openPreview(session);
      return { ok: true, replay };
    });

    context.commands.register('offline-pages.delete', async (args) => {
      const input = (args ?? {}) as { id?: string };
      if (!input.id) throw new Error('Missing archive id');
      await ensureServices(storageDir);
      const rec = await store!.get(input.id);
      if (rec) await server!.unmountByFilePath(rec.filePath);
      const removed = await store!.remove(input.id);
      return { ok: removed };
    });
  },

  async deactivate() {
    deactivated = true;
    pendingReplays.length = 0;
    if (server) {
      await server.stop().catch(() => {});
      server = null;
      serverReady = null;
    }
  },
});
