/**
 * api/meta.ts —— 元数据接口：分类 / 标签 / 统计 / 服务器状态。
 */
import type {
  BackupBundle,
  BackupImportMode,
  BackupImportResult,
  Category,
  ServerInfo,
  ServerSessionStats,
  Stats,
  StorageGcResult,
  Tag,
} from '../../shared/types';
import { request } from './http';

/* ---------- 分类 ---------- */

export function listCategories(): Promise<Category[]> {
  return request<Category[]>('/api/categories');
}

export function createCategory(name: string, color: string): Promise<{ id: number }> {
  return request('/api/categories', { method: 'POST', body: JSON.stringify({ name, color }) });
}

export function updateCategory(id: number, name: string, color: string): Promise<Category> {
  return request<Category>(`/api/categories/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ name, color }),
  });
}

export function deleteCategory(id: number): Promise<{ ok: boolean }> {
  return request(`/api/categories/${id}`, { method: 'DELETE' });
}

/* ---------- 标签 ---------- */

export function listTags(): Promise<Tag[]> {
  return request<Tag[]>('/api/tags');
}

export function deleteTag(id: number): Promise<{ ok: boolean }> {
  return request(`/api/tags/${id}`, { method: 'DELETE' });
}

/* ---------- 统计 ---------- */

export function getStats(): Promise<Stats> {
  return request<Stats>('/api/stats');
}

/* ---------- 服务器状态 ---------- */

/** 服务器状态：IP / 端口 / 运行环境 / 模块版本 / 访问统计 */
export function getServerInfo(): Promise<ServerInfo> {
  return request<ServerInfo>('/api/server-info');
}

/** 上报一次访问心跳，返回最新的在线 / 累计访问统计 */
export function sendHeartbeat(sessionId: string): Promise<ServerSessionStats> {
  return request<ServerSessionStats>('/api/server-info/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });
}

/* ---------- 结构化备份与存储维护 ---------- */

/** 导出完整结构化备份包（含书籍/分类/标签/书评 + 原始封面 Base64 + SHA-256 摘要） */
export function exportBackup(): Promise<BackupBundle> {
  return request<BackupBundle>('/api/export/backup');
}

/** 导入结构化备份包（mode: 'merge' 增量合并 | 'overwrite' 全量覆盖还原） */
export function importBackup(
  bundle: Partial<BackupBundle>,
  mode: BackupImportMode
): Promise<BackupImportResult> {
  return request<BackupImportResult>('/api/export/import', {
    method: 'POST',
    body: JSON.stringify({ bundle, mode }),
  });
}

/** 执行存储维护（SQLite WAL 刷盘 + 清理未引用的孤儿封面与电子书） */
export function runStorageGc(): Promise<StorageGcResult> {
  return request<StorageGcResult>('/api/export/gc', {
    method: 'POST',
  });
}
