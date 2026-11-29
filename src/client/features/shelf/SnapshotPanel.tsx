/**
 * features/shelf/SnapshotPanel.tsx —— 左侧统计列的「数据备份与离线快照」模块。
 *
 * 位置：宽屏在「阅读状态」与「服务器」之间；窄屏服务器面板会移到底部，
 * 本模块仍留在统计列内（即阅读状态下方）。
 *
 * 功能：
 *   1. 结构化备份导出（方案 B）：导出包含整库数据（书籍/分类/标签/书评）+ 原始高清封面 Base64 + SHA-256 校验的
 *      自包含 JSON 备份包；导出前自动执行 SQLite WAL 刷盘与孤儿文件 GC。
 *   2. 备份导入恢复：支持选择 `.json` 备份包，提供「增量合并」（按豆瓣ID/ASIN/OL Key/ISBN自动去重合并）与
 *      「全量覆盖还原」两种模式，并自动校验封面 SHA-256 完整性。
 *   3. 离线快照 HTML：把当前书库导出成单个自包含只读 HTML 文件，传到手机浏览器直接离线查阅。
 */
import { Archive, FileDown, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import type { BackupBundle, BackupImportMode } from '../../../shared/types';
import type { ExportProgress, ExportResult } from '../../app/snapshotExport';
import { buildSnapshotFile, downloadBlob } from '../../app/snapshotExport';
import { useRefresh } from '../../app/refresh';
import { exportBackup, importBackup } from '../../api/meta';
import { errorMessage } from '../../api/http';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { fmtBytes } from '../../lib/format';

/** 进度文案：区分「取数据 / 缩封面 / 读资源 / 拼装」四个阶段 */
function progressText(p: ExportProgress): string {
  switch (p.phase) {
    case 'data':
      return '正在读取书库…';
    case 'covers':
      return `正在压缩封面 ${p.done}/${p.total}`;
    case 'assets':
      return '正在内联页面资源…';
    default:
      return '正在生成文件…';
  }
}

function progressPercent(p: ExportProgress): number {
  if (p.total <= 0) return 0;
  return Math.round((p.done / p.total) * 100);
}

function fmtDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

export function SnapshotPanel() {
  const toast = useToast();
  const refresh = useRefresh();

  // HTML 离线快照状态
  const [busyHtml, setBusyHtml] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [lastHtml, setLastHtml] = useState<ExportResult | null>(null);

  // JSON 结构化备份导出状态
  const [busyBackup, setBusyBackup] = useState(false);
  const [lastBackup, setLastBackup] = useState<{ bookCount: number; coverCount: number; size: number } | null>(null);

  // JSON 结构化备份导入状态
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingBundle, setPendingBundle] = useState<{
    fileName: string;
    fileSize: number;
    bundle: Partial<BackupBundle>;
  } | null>(null);
  const [importMode, setImportMode] = useState<BackupImportMode>('merge');
  const [importing, setImporting] = useState(false);

  const busy = busyHtml || busyBackup || importing;

  /** 导出自包含 HTML 离线快照 */
  const runHtmlSnapshot = async () => {
    setBusyHtml(true);
    setProgress({ phase: 'data', done: 0, total: 1 });
    try {
      const { blob, result } = await buildSnapshotFile(setProgress);
      downloadBlob(blob, result.fileName);
      setLastHtml(result);
      toast(`已导出快照 ${result.bookCount} 本 · ${fmtBytes(result.size)}`, 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusyHtml(false);
      setProgress(null);
    }
  };

  /** 导出结构化自包含 JSON 备份包（含原始封面 + SHA-256 校验 + 自动 GC & WAL 刷盘） */
  const runExportBackup = async () => {
    setBusyBackup(true);
    try {
      const bundle = await exportBackup();
      const json = JSON.stringify(bundle, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const fileName = `papyrus-backup-${fmtDate(new Date())}.json`;
      downloadBlob(blob, fileName);

      const bookCount = bundle.books.length;
      const coverCount = bundle.covers.length;
      setLastBackup({ bookCount, coverCount, size: blob.size });

      const gcRemoved =
        (bundle.maintenance?.removedOrphanCovers ?? 0) +
        (bundle.maintenance?.removedOrphanEbooks ?? 0);
      const gcNote = gcRemoved > 0 ? `（已自动清理 ${gcRemoved} 个孤儿文件）` : '';
      toast(
        `已导出备份：${bookCount} 本书、${coverCount} 张封面 · ${fmtBytes(blob.size)}${gcNote}`,
        'success'
      );
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusyBackup(false);
    }
  };

  /** 选择本地 JSON 备份文件并解析预览 */
  const handleSelectFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<BackupBundle>;
      if (!parsed || !Array.isArray(parsed.books)) {
        throw new Error('文件不是有效的 Papyrus 备份包（缺少 books 数组）');
      }
      setImportMode('merge');
      setPendingBundle({
        fileName: file.name,
        fileSize: file.size,
        bundle: parsed,
      });
    } catch (err) {
      toast(`解析备份文件失败：${errorMessage(err)}`, 'error');
    }
  };

  /** 确认执行备份导入 */
  const confirmImport = async () => {
    if (!pendingBundle) return;
    setImporting(true);
    try {
      const res = await importBackup(pendingBundle.bundle, importMode);
      setPendingBundle(null);
      refresh();
      const actionLabel = res.mode === 'overwrite' ? '全量还原完成' : '增量合并完成';
      toast(
        `${actionLabel}：新增 ${res.insertedBooks} 本、更新 ${res.updatedBooks} 本、恢复封面 ${res.restoredCovers} 张（校验 ${res.verifiedCoverHashes} 项 SHA-256）`,
        'success'
      );
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  const bundleBookCount = pendingBundle?.bundle.books?.length ?? 0;
  const bundleCoverCount = pendingBundle?.bundle.covers?.length ?? 0;
  const bundleCatCount = pendingBundle?.bundle.categories?.length ?? 0;
  const bundleTagCount = pendingBundle?.bundle.tags?.length ?? 0;

  return (
    <section className="stats-group snapshot-panel" aria-label="数据备份与快照">
      <h3 className="stats-group-title">备份与快照</h3>
      <p className="snapshot-hint">
        支持导出全量备份包（含原始封面与 SHA-256 校验）或单文件手机离线 HTML。
      </p>

      {/* 结构化备份导出 & 导入 */}
      <div className="backup-actions">
        <button
          type="button"
          className="btn btn-with-icon snapshot-btn"
          onClick={runExportBackup}
          disabled={busy}
          title="导出结构化 JSON 备份包（含全部数据、原始高清封面与 SHA-256 校验，并自动清理孤儿文件）"
        >
          <Archive size={15} />
          {busyBackup ? '正在打包备份…' : '导出完整备份'}
        </button>

        <button
          type="button"
          className="btn btn-with-icon snapshot-btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy}
          title="从本地备份文件（.json）恢复或增量合并书库"
        >
          <Upload size={15} />
          {importing ? '正在导入…' : '导入恢复备份'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={handleSelectFile}
        />
      </div>

      {/* 手机版离线只读 HTML 快照 */}
      <button
        type="button"
        className="btn btn-with-icon snapshot-btn"
        onClick={runHtmlSnapshot}
        disabled={busy}
        title="导出当前书库为自包含的只读 HTML 文件，传到手机即可离线浏览"
      >
        <FileDown size={15} />
        {busyHtml ? '导出快照中…' : '导出手机版 HTML'}
      </button>

      {progress ? (
        <div className="snapshot-progress" role="status">
          <div className="snapshot-progress-track">
            <span className="snapshot-progress-bar" style={{ width: `${progressPercent(progress)}%` }} />
          </div>
          <span className="snapshot-progress-text">{progressText(progress)}</span>
        </div>
      ) : null}

      {lastBackup && !busy ? (
        <p className="snapshot-result">
          上次备份：{lastBackup.bookCount} 本 / {lastBackup.coverCount} 封面 · {fmtBytes(lastBackup.size)}
        </p>
      ) : null}

      {lastHtml && !busy ? (
        <p className="snapshot-result">
          上次快照：{lastHtml.bookCount} 本 · {fmtBytes(lastHtml.size)}
        </p>
      ) : null}

      {/* 导入确认与模式选择弹窗 */}
      <Modal
        open={pendingBundle != null}
        title="导入数据备份"
        size="small"
        onClose={() => !importing && setPendingBundle(null)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setPendingBundle(null)}
              disabled={importing}
            >
              取消
            </button>
            <button
              type="button"
              className={`btn ${importMode === 'overwrite' ? 'btn-danger' : 'btn-primary'}`}
              onClick={confirmImport}
              disabled={importing}
            >
              {importing
                ? '正在导入…'
                : importMode === 'overwrite'
                  ? '确认全量覆盖'
                  : '开始增量合并'}
            </button>
          </>
        }
      >
        {pendingBundle ? (
          <div className="backup-import-dialog">
            <div className="backup-summary-box">
              <div className="backup-summary-row">
                <span className="k">备份文件</span>
                <span className="v">{pendingBundle.fileName}（{fmtBytes(pendingBundle.fileSize)}）</span>
              </div>
              {pendingBundle.bundle.exportedAt ? (
                <div className="backup-summary-row">
                  <span className="k">导出时间</span>
                  <span className="v">{new Date(pendingBundle.bundle.exportedAt).toLocaleString()}</span>
                </div>
              ) : null}
              <div className="backup-summary-row">
                <span className="k">包含内容</span>
                <span className="v">
                  {bundleBookCount} 本书 · {bundleCoverCount} 张高清封面 · {bundleCatCount} 个分类 · {bundleTagCount} 个标签
                </span>
              </div>
            </div>

            <div className="backup-mode-group">
              <label className={`backup-mode-option ${importMode === 'merge' ? 'active' : ''}`}>
                <input
                  type="radio"
                  name="backupImportMode"
                  value="merge"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                />
                <div className="backup-mode-body">
                  <div className="backup-mode-title">增量合并（推荐）</div>
                  <div className="backup-mode-desc">
                    保留现有书库，按豆瓣 ID / Amazon ASIN / Open Library Key / ISBN 自动去重合并，补齐缺失字段、标签与书评，并校验恢复封面。
                  </div>
                </div>
              </label>

              <label className={`backup-mode-option ${importMode === 'overwrite' ? 'active danger' : ''}`}>
                <input
                  type="radio"
                  name="backupImportMode"
                  value="overwrite"
                  checked={importMode === 'overwrite'}
                  onChange={() => setImportMode('overwrite')}
                />
                <div className="backup-mode-body">
                  <div className="backup-mode-title">全量覆盖还原</div>
                  <div className="backup-mode-desc">
                    清空当前所有书籍、分类、标签与书评，完全还原为该备份包的状态，并自动清理未引用的多余封面文件。
                  </div>
                </div>
              </label>
            </div>
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
