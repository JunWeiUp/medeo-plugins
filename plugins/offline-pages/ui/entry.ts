import { browserView, channel, drive, i18n } from '@one2x/medeo-plugin-sdk';

interface ReplayTarget {
  id: string;
  title: string;
  url: string;
  replayUrl: string;
}

const shellEl = document.getElementById('preview-shell')!;
const statusEl = document.getElementById('status')!;
const openingReplays = new Set<string>();

async function tr(key: string, fallback: string, params?: Record<string, string | number>): Promise<string> {
  try {
    return await i18n.t(key, params ?? {});
  } catch {
    return fallback;
  }
}

async function openReplay(target: ReplayTarget): Promise<void> {
  if (openingReplays.has(target.id)) return;
  openingReplays.add(target.id);
  try {
    await browserView.open(target.id, target.replayUrl, 1200, 800);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('invalid_argument')) {
      await browserView.close(target.id).catch(() => {});
      await browserView.open(target.id, target.replayUrl, 1200, 800);
    }
  } finally {
    openingReplays.delete(target.id);
    void channel.post({ type: 'replay-opened', id: target.id }).catch(() => {});
  }
}

channel.onMessage((raw) => {
  const msg = raw as {
    type?: string;
    replay?: ReplayTarget;
    requestId?: string;
    folderId?: string;
  } | null;

  if (msg?.type === 'open-replay' && msg.replay) {
    void openReplay(msg.replay);
  } else if (msg?.type === 'request-drive-folder' && msg.requestId) {
    shellEl.hidden = false;
    void (async () => {
      statusEl.textContent = await tr(
        'ui.allow_drive',
        'Approve access to your Medeo Drive folder in the prompt to finish saving…',
      );
      const reason = await tr(
        'drive.request_reason',
        'Save offline web pages to your Medeo Drive folder so they sync to My assets.',
      );
      try {
        await drive.requestFolder(reason, msg.folderId);
        await channel.post({ type: 'drive-folder-result', requestId: msg.requestId, ok: true });
      } catch (error) {
        await channel.post({
          type: 'drive-folder-result',
          requestId: msg.requestId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  }
});

void channel.post({ type: 'ui-ready' }).catch(() => {});
