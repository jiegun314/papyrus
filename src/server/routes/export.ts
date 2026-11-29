/**
 * routes/export.ts
 * ------------------------------------------------------------------
 * 离线快照导出 & 结构化自包含备份导入/导出接口：
 *   - GET  /api/export/data   —— 返回整库数据，供前端组装单文件 HTML 离线快照
 *   - GET  /api/export/backup —— 导出方案 B 结构化自包含备份包（JSON + 原始高清封面 + SHA-256 校验，导出前自动 WAL 刷盘与孤儿文件 GC）
 *   - POST /api/export/import —— 导入备份包（支持 merge 增量合并 / overwrite 全量覆盖还原，校验封面 SHA-256）
 *   - POST /api/export/gc     —— 手动执行存储维护（SQLite WAL 刷盘 + 清理未引用的孤儿封面与电子书）
 */
import express, { Router } from 'express';
import { getStats, listAllBooks, listCategories, listTags } from '../services/bookService.js';
import { exportBackupBundle, importBackupBundle, runStorageGc } from '../services/backup.js';
import { APP_VERSION } from '../services/serverInfo.js';
import type { BackupBundle, BackupImportMode, SnapshotData } from '../../shared/types.js';

export const exportRouter = Router();

// GET /api/export/data
exportRouter.get('/data', async (_req, res) => {
  try {
    const [books, categories, tags, stats] = await Promise.all([
      listAllBooks(),
      listCategories(),
      listTags(),
      getStats(),
    ]);
    const payload: SnapshotData = {
      exportedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      books,
      categories,
      tags,
      stats,
    };
    res.json(payload);
  } catch (e: any) {
    res.status(500).json({ error: e.message || '导出数据失败' });
  }
});

// GET /api/export/backup —— 导出结构化自包含备份包（含全部原始封面 + SHA-256 校验）
exportRouter.get('/backup', async (_req, res) => {
  try {
    const bundle = await exportBackupBundle();
    res.json(bundle);
  } catch (e: any) {
    res.status(500).json({ error: e.message || '导出备份包失败' });
  }
});

// POST /api/export/import —— 导入结构化备份包（备份包内含全套封面 Base64，放宽 JSON 限制至 150MB）
exportRouter.post('/import', express.json({ limit: '150mb' }), async (req, res) => {
  try {
    const body = req.body as { bundle?: Partial<BackupBundle>; mode?: BackupImportMode };
    const bundle = (body?.bundle ?? body) as Partial<BackupBundle>;
    const mode: BackupImportMode = body?.mode === 'overwrite' ? 'overwrite' : 'merge';
    const result = importBackupBundle(bundle, mode);
    res.json(result);
  } catch (e: any) {
    res.status(400).json({ error: e.message || '导入备份包失败' });
  }
});

// POST /api/export/gc —— 执行存储维护（WAL checkpoint + 清理孤儿封面/电子书）
exportRouter.post('/gc', (_req, res) => {
  try {
    const result = runStorageGc();
    res.json(result);
  } catch (e: any) {
    res.status(500).json({ error: e.message || '存储清理失败' });
  }
});
