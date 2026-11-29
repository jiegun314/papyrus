/**
 * server/services/cover.ts
 * ------------------------------------------------------------------
 * 封面图片下载与本地缓存。
 *
 * 豆瓣封面图片带防盗链（必须带 Referer 才能访问），且外链可能失效。
 * 因此保存书籍时会把封面下载到本地 data/covers/ 目录，
 * 页面直接引用本地路径 /covers/xxx，避免防盗链和外链失效问题。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { COVERS_DIR } from '../db/index.js';

/** 计算 Buffer 的 SHA-256 前 10 位哈希（用于文件内容去重与完整性校验） */
export function bufferSha256Short(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 10);
}

/** 计算完整 SHA-256 哈希 */
export function bufferSha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** 下载封面到本地，返回本地访问路径（如 /covers/abc123.jpg）；失败返回 null */
export async function downloadCover(
  name: string | null,
  url: string,
  fallbackName?: string,
  referer: string = 'https://book.douban.com/',
  force = false
): Promise<string | null> {
  if (!url) return null;

  // 文件名：优先用 ASIN / 豆瓣 id / 作品 key，其次用书名
  const baseName = name || fallbackName || 'cover';
  const ext = guessExtension(url);
  const filename = `${sanitize(baseName)}${ext}`;
  const target = path.join(COVERS_DIR, filename);

  // 已存在则直接返回（除非强制重下）
  if (!force && fs.existsSync(target)) return `/covers/${filename}`;

  try {
    // 下载时必须携带数据源 Referer（豆瓣封面防盗链；Amazon 图片不带亦可，带上更稳）
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        Referer: referer,
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) return null; // 太小的文件多半是错误页
    fs.writeFileSync(target, buf);
    return `/covers/${filename}`;
  } catch {
    return null;
  }
}

/**
 * 保存用户手动上传的封面图片（二进制体）到本地，返回可访问路径（/covers/xxx）。
 * 文件名保留安全的中英文原始文件名，并附加内容 SHA-256 哈希前缀（相同图片内容自动去重，不重复落盘）。
 */
export function saveCoverImage(
  buf: Buffer,
  mimeType: string,
  originalName?: string
): string | null {
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 100) return null; // 过小多半不是有效图片
  const ext = extensionFor(mimeType, originalName);
  // 去掉原始文件名里的扩展名，作为文件名基底（保留中英文可读字符）
  const base = sanitize((originalName || 'cover').replace(/\.[^.]+$/, '')) || 'cover';
  const hash = bufferSha256Short(buf);
  const filename = `${base}-${hash}${ext}`;
  const target = path.join(COVERS_DIR, filename);
  try {
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, buf);
    }
    return `/covers/${filename}`;
  } catch {
    return null;
  }
}

/** 根据 MIME 类型 / 原始文件名推断扩展名 */
function extensionFor(mimeType: string, originalName?: string): string {
  const byMime: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/avif': '.avif',
  };
  const mime = mimeType.split(';')[0].trim().toLowerCase();
  if (byMime[mime]) return byMime[mime];
  const m = (originalName || '').match(/\.(jpe?g|png|webp|gif|avif)$/i);
  return m ? `.${m[1].toLowerCase()}` : '.jpg';
}

/** 根据 URL 推断扩展名 */
function guessExtension(url: string): string {
  const m = url.match(/\.(jpe?g|png|webp|gif)/i);
  return m ? `.${m[1].toLowerCase()}` : '.jpg';
}

/** 清理文件名中的非法字符（保留中文、英文字母、数字、._-，兼顾可读性与跨平台安全） */
function sanitize(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '');
  return cleaned.slice(0, 80) || 'cover';
}

/** 删除本地封面文件 */
export function removeCover(coverPath: string | null): void {
  if (!coverPath) return;
  // coverPath 形如 /covers/xxx.jpg
  const filename = path.basename(coverPath);
  const target = path.join(COVERS_DIR, filename);
  try {
    if (fs.existsSync(target)) fs.unlinkSync(target);
  } catch {
    /* 忽略删除失败 */
  }
}
