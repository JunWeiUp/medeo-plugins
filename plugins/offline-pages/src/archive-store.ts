import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ArchiveFileReader } from './archive-reader.ts';

export interface SavedArchiveRecord {
  id: string;
  title: string;
  url: string;
  filePath: string;
  fileSize: number;
  fileCount: number;
  savedAt: number;
  source: 'chrome' | 'import' | 'external';
  assetsSynced?: boolean;
  assetsFileName?: string;
}

interface StoreIndex {
  version: 1;
  records: SavedArchiveRecord[];
}

export class ArchiveStore {
  readonly archivesDir: string;
  private readonly indexPath: string;
  private records: SavedArchiveRecord[] = [];
  private loaded = false;

  constructor(rootDir: string) {
    this.archivesDir = path.join(rootDir, 'archives');
    this.indexPath = path.join(rootDir, 'index.json');
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    await mkdir(this.archivesDir, { recursive: true });
    try {
      const raw = await readFile(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreIndex>;
      if (Array.isArray(parsed.records)) {
        const existing: SavedArchiveRecord[] = [];
        for (const rec of parsed.records) {
          if (rec && typeof rec.id === 'string' && typeof rec.filePath === 'string') {
            const exists = await stat(rec.filePath).then((s) => s.isFile(), () => false);
            if (exists) existing.push(rec);
          }
        }
        this.records = existing.sort((a, b) => b.savedAt - a.savedAt);
      }
    } catch {
      this.records = [];
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    const tmp = `${this.indexPath}.tmp-${process.pid}-${Date.now()}`;
    const payload: StoreIndex = { version: 1, records: this.records };
    await writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await rename(tmp, this.indexPath);
  }

  async list(): Promise<SavedArchiveRecord[]> {
    await this.init();
    return [...this.records];
  }

  async get(id: string): Promise<SavedArchiveRecord | null> {
    await this.init();
    return this.records.find((r) => r.id === id) ?? null;
  }

  /** Validate a .medeoweb file on disk without copying it, returning its metadata. */
  async inspectExternalFile(filePath: string): Promise<{
    title: string;
    url: string;
    fileSize: number;
    fileCount: number;
  }> {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('Archive path is not a file');
    const reader = await ArchiveFileReader.open(filePath);
    try {
      return {
        title: reader.manifest.archive.title?.trim() || path.basename(filePath, path.extname(filePath)),
        url: reader.manifest.archive.url || '',
        fileSize: info.size,
        fileCount: reader.manifest.archive.fileCount || reader.manifest.entries.length,
      };
    } finally {
      await reader.close();
    }
  }

  /** Save a temporary .medeoweb file (e.g. uploaded by Chrome Extension) into the managed store. */
  async ingestFromTempFile(
    tempPath: string,
    opts: { title?: string; url?: string; source?: 'chrome' | 'import' } = {},
  ): Promise<SavedArchiveRecord> {
    await this.init();
    const meta = await this.inspectExternalFile(tempPath);
    const id = randomUUID().slice(0, 12);
    const finalPath = path.join(this.archivesDir, `${id}.medeoweb`);
    await rename(tempPath, finalPath).catch(async () => {
      await copyFile(tempPath, finalPath);
      await rm(tempPath, { force: true });
    });

    const record: SavedArchiveRecord = {
      id,
      title: opts.title?.trim() || meta.title || 'Untitled Web Page',
      url: opts.url?.trim() || meta.url || '',
      filePath: finalPath,
      fileSize: meta.fileSize,
      fileCount: meta.fileCount,
      savedAt: Date.now(),
      source: opts.source ?? 'chrome',
    };
    this.records = [record, ...this.records];
    await this.persist();
    return record;
  }

  /** Copy an external .medeoweb file into the managed store. */
  async importFile(sourcePath: string): Promise<SavedArchiveRecord> {
    await this.init();
    const tmp = path.join(this.archivesDir, `.import-${randomUUID()}.tmp`);
    await copyFile(sourcePath, tmp);
    try {
      return await this.ingestFromTempFile(tmp, { source: 'import' });
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  }

  async markAssetsSynced(id: string, synced: boolean, fileName?: string): Promise<SavedArchiveRecord | null> {
    await this.init();
    const target = this.records.find((r) => r.id === id);
    if (!target) return null;
    target.assetsSynced = synced;
    if (fileName) target.assetsFileName = fileName;
    await this.persist();
    return target;
  }

  async remove(id: string): Promise<boolean> {
    await this.init();
    const index = this.records.findIndex((r) => r.id === id);
    if (index === -1) return false;
    const [removed] = this.records.splice(index, 1);
    await this.persist();
    if (removed.filePath.startsWith(this.archivesDir)) {
      await rm(removed.filePath, { force: true }).catch(() => {});
    }
    return true;
  }
}
