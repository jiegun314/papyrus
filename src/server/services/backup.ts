/**
 * server/services/backup.ts
 * ------------------------------------------------------------------
 * 数据结构优化与结构化自包含备份（方案 B：JSON + 原始高清封面 + SHA-256 校验）。
 *
 * 包含 4 项底层数据与存储优化：
 *   1. 可读化命名与安全过滤：支持中英文可读文件名，导入封面时按数据源 ID 或可读书名+哈希落盘；
 *   2. 孤儿文件自动回收（GC）：扫描 data/covers/ 与 data/ebooks/，自动清理未被数据库引用的残留文件；
 *   3. SHA-256 内容去重与完整性校验：每个封面记录完整 sha256，导出时去重，导入时校验摘要防损坏；
 *   4. SQLite WAL 安全刷盘与原子事务：导出前与导入后自动执行 PRAGMA wal_checkpoint(TRUNCATE)，
 *      保证 papyrus.db 单文件在磁盘上 100% 完整一致。
 *
 * 备份导入支持两种模式：
 *   - merge（增量合并）：按 doubanId / amazonAsin / openLibraryKey / isbn13 / (title+authors) 智能识别已存在书籍，
 *     自动补齐缺失字段、合并分类与标签、追加不重复的书评；新书直接插入。
 *   - overwrite（全量覆盖还原）：在单个 SQLite 事务中清空现有书籍/分类/标签/书评并完整还原备份包状态，
 *     随后清理多余孤儿封面并执行 WAL 刷盘。
 */
import fs from 'node:fs';
import path from 'node:path';
import type {
  BackupBundle,
  BackupCoverAsset,
  BackupImportMode,
  BackupImportResult,
  Book,
  StorageGcResult,
} from '../../shared/types.js';
import { COVERS_DIR, EBOOKS_DIR, checkpointDb, getDb, getRawDb, stringifyAuthors } from '../db/index.js';
import { books, bookTags, categories, reviews, tags } from '../db/schema.js';
import { listAllBooks, listCategories, listTags } from './bookService.js';
import { bufferSha256 } from './cover.js';
import { APP_VERSION } from './serverInfo.js';

/** 根据文件扩展名推断图片 MIME 类型 */
function mimeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.avif':
      return 'image/avif';
    default:
      return 'image/jpeg';
  }
}

/** 清理文件名中的非法字符（保留中文、英文字母、数字、._-） */
function sanitizeFilename(name: string): string {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  const cleaned = base
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '');
  const safeBase = cleaned.slice(0, 80) || 'cover';
  const safeExt = /^\.[a-zA-Z0-9]+$/.test(ext) ? ext.toLowerCase() : '.jpg';
  return `${safeBase}${safeExt}`;
}

/**
 * 执行存储维护：
 *   1. SQLite WAL checkpoint(TRUNCATE) 将日志刷回主库文件
 *   2. 扫描 data/covers/ 与 data/ebooks/，删除所有未被 books 表引用的孤儿文件
 */
export function runStorageGc(): StorageGcResult {
  getDb();
  const raw = getRawDb();

  let walCheckpointed = false;
  try {
    checkpointDb();
    walCheckpointed = true;
  } catch {
    /* 忽略只读或忙状态下的 checkpoint 异常 */
  }

  const rows = raw
    .prepare('SELECT cover_path AS coverPath, ebook_path AS ebookPath FROM books')
    .all() as { coverPath: string | null; ebookPath: string | null }[];

  const usedCovers = new Set<string>();
  const usedEbooks = new Set<string>();
  for (const r of rows) {
    if (r.coverPath) usedCovers.add(path.basename(r.coverPath));
    if (r.ebookPath) usedEbooks.add(path.basename(r.ebookPath));
  }

  let removedOrphanCovers = 0;
  let removedOrphanEbooks = 0;
  let freedBytes = 0;

  if (fs.existsSync(COVERS_DIR)) {
    for (const file of fs.readdirSync(COVERS_DIR)) {
      if (file.startsWith('.')) continue;
      if (!usedCovers.has(file)) {
        const full = path.join(COVERS_DIR, file);
        try {
          const st = fs.statSync(full);
          if (st.isFile()) {
            fs.unlinkSync(full);
            removedOrphanCovers += 1;
            freedBytes += st.size;
          }
        } catch {
          /* 忽略单个文件清理失败 */
        }
      }
    }
  }

  if (fs.existsSync(EBOOKS_DIR)) {
    for (const file of fs.readdirSync(EBOOKS_DIR)) {
      if (file.startsWith('.')) continue;
      if (!usedEbooks.has(file)) {
        const full = path.join(EBOOKS_DIR, file);
        try {
          const st = fs.statSync(full);
          if (st.isFile()) {
            fs.unlinkSync(full);
            removedOrphanEbooks += 1;
            freedBytes += st.size;
          }
        } catch {
          /* 忽略单个文件清理失败 */
        }
      }
    }
  }

  return {
    walCheckpointed,
    removedOrphanCovers,
    removedOrphanEbooks,
    freedBytes,
  };
}

/**
 * 构建完整的结构化自包含备份包（方案 B）：
 *   - 导出前先自动执行 WAL 刷盘与孤儿文件 GC
 *   - 打包全部分类、标签、书籍（含书评与标签关联）
 *   - 读取所有被引用的原始高清封面文件，计算 SHA-256 并以 Base64 内嵌
 */
export async function exportBackupBundle(): Promise<BackupBundle> {
  const gc = runStorageGc();

  const [allBooks, allCategories, allTags] = await Promise.all([
    listAllBooks(),
    listCategories(),
    listTags(),
  ]);

  const coverMap = new Map<string, BackupCoverAsset>();
  for (const book of allBooks) {
    if (!book.coverPath || coverMap.has(book.coverPath)) continue;
    const filename = path.basename(book.coverPath);
    const fullPath = path.join(COVERS_DIR, filename);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const buf = fs.readFileSync(fullPath);
      if (buf.length < 100) continue;
      const sha256 = bufferSha256(buf);
      coverMap.set(book.coverPath, {
        path: `/covers/${filename}`,
        filename,
        mimeType: mimeFromFilename(filename),
        size: buf.length,
        sha256,
        base64: buf.toString('base64'),
      });
    } catch {
      /* 忽略无法读取的缺失封面 */
    }
  }

  return {
    format: 'papyrus-backup-v1',
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    maintenance: {
      walCheckpointed: gc.walCheckpointed,
      removedOrphanCovers: gc.removedOrphanCovers,
      removedOrphanEbooks: gc.removedOrphanEbooks,
    },
    categories: allCategories,
    tags: allTags,
    books: allBooks,
    covers: [...coverMap.values()],
  };
}

/**
 * 导入结构化备份包（支持兼容 SnapshotData 格式以及完整的 BackupBundle 格式）。
 * @param bundle 备份 JSON 对象
 * @param mode 'merge'（增量合并，默认）| 'overwrite'（全量覆盖还原）
 */
export function importBackupBundle(
  bundle: Partial<BackupBundle>,
  mode: BackupImportMode = 'merge'
): BackupImportResult {
  if (!bundle || !Array.isArray(bundle.books)) {
    throw new Error('无效的备份文件格式：缺少 books 列表');
  }

  getDb();
  const raw = getRawDb();
  fs.mkdirSync(COVERS_DIR, { recursive: true });

  const incomingBooks = bundle.books;
  const incomingCategories = Array.isArray(bundle.categories) ? bundle.categories : [];
  const incomingTags = Array.isArray(bundle.tags) ? bundle.tags : [];
  const incomingCovers = Array.isArray(bundle.covers) ? bundle.covers : [];

  let restoredCovers = 0;
  let verifiedCoverHashes = 0;

  // 1. 恢复并校验封面文件（建立原 path -> 本地实际 coverPath 的映射，支持按 SHA-256 去重校验）
  const coverPathRemap = new Map<string, string>();
  // 同时索引当前磁盘上已有封面的 SHA-256，避免相同内容重复写不同文件名
  const existingHashToPath = new Map<string, string>();
  if (fs.existsSync(COVERS_DIR)) {
    for (const file of fs.readdirSync(COVERS_DIR)) {
      if (file.startsWith('.')) continue;
      const full = path.join(COVERS_DIR, file);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && st.size >= 100) {
          const h = bufferSha256(fs.readFileSync(full));
          existingHashToPath.set(h, `/covers/${file}`);
        }
      } catch {
        /* 忽略 */
      }
    }
  }

  for (const asset of incomingCovers) {
    if (!asset?.base64 || !asset.filename) continue;
    const buf = Buffer.from(asset.base64, 'base64');
    if (buf.length < 100) continue;

    const actualSha256 = bufferSha256(buf);
    if (asset.sha256 && asset.sha256 !== actualSha256) {
      throw new Error(`封面文件 ${asset.filename} 的 SHA-256 校验失败，备份包可能已损坏`);
    }
    verifiedCoverHashes += 1;

    // 若磁盘上已有完全相同 SHA-256 的文件且文件名一致或可复用
    const safeName = sanitizeFilename(asset.filename);
    const targetFull = path.join(COVERS_DIR, safeName);
    let finalRelPath = `/covers/${safeName}`;

    if (fs.existsSync(targetFull)) {
      const curHash = bufferSha256(fs.readFileSync(targetFull));
      if (curHash === actualSha256) {
        coverPathRemap.set(asset.path, finalRelPath);
        existingHashToPath.set(actualSha256, finalRelPath);
        continue;
      }
      // 同名但内容不同：附加短哈希避免互相覆盖
      const ext = path.extname(safeName);
      const base = safeName.slice(0, safeName.length - ext.length);
      const hashedName = `${base}-${actualSha256.slice(0, 10)}${ext}`;
      finalRelPath = `/covers/${hashedName}`;
      fs.writeFileSync(path.join(COVERS_DIR, hashedName), buf);
      restoredCovers += 1;
    } else {
      fs.writeFileSync(targetFull, buf);
      restoredCovers += 1;
    }

    coverPathRemap.set(asset.path, finalRelPath);
    existingHashToPath.set(actualSha256, finalRelPath);
  }

  // 兼容：若用户选了离线快照里的 data:image/... 缩图作为 coverPath，也能自动落盘还原为封面文件
  for (const b of incomingBooks) {
    if (b.coverPath && b.coverPath.startsWith('data:image/')) {
      const m = b.coverPath.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!m) continue;
      const mime = m[1];
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length < 100) continue;
      const hash = bufferSha256(buf);
      const existing = existingHashToPath.get(hash);
      if (existing) {
        coverPathRemap.set(b.coverPath, existing);
        continue;
      }
      const ext = mime.includes('webp') ? '.webp' : mime.includes('png') ? '.png' : '.jpg';
      const baseId =
        b.doubanId ||
        b.amazonAsin ||
        b.openLibraryKey?.replace('/works/', '') ||
        b.isbn13 ||
        `${b.title || 'cover'}-${hash.slice(0, 8)}`;
      const safeName = sanitizeFilename(`${baseId}${ext}`);
      fs.writeFileSync(path.join(COVERS_DIR, safeName), buf);
      const rel = `/covers/${safeName}`;
      coverPathRemap.set(b.coverPath, rel);
      existingHashToPath.set(hash, rel);
      restoredCovers += 1;
    }
  }

  let insertedBooks = 0;
  let updatedBooks = 0;
  let skippedBooks = 0;
  let createdCategories = 0;
  let createdTags = 0;
  let addedReviews = 0;

  // 2. 在单个 SQLite 事务中执行数据库导入（保证原子性）
  const tx = raw.transaction(() => {
    if (mode === 'overwrite') {
      raw.exec('DELETE FROM book_tags; DELETE FROM reviews; DELETE FROM books; DELETE FROM tags; DELETE FROM categories;');
    }

    // 分类映射：名称 -> 当前库中的 category.id
    const catNameToId = new Map<string, number>();
    const existingCats = raw.prepare('SELECT id, name, color FROM categories').all() as {
      id: number;
      name: string;
      color: string;
    }[];
    const usedColors = new Set<string>();
    for (const c of existingCats) {
      catNameToId.set(c.name, c.id);
      usedColors.add(c.color);
    }

    const insertCatStmt = raw.prepare('INSERT INTO categories (name, color) VALUES (?, ?)');
    const ensureCategory = (name: string | undefined | null, color?: string | null): number | null => {
      const trimmed = (name ?? '').trim();
      if (!trimmed) return null;
      const found = catNameToId.get(trimmed);
      if (found != null) return found;
      let c = (color ?? '').trim() || '#3368a0';
      if (usedColors.has(c)) {
        // 避免颜色重复触发唯一校验预期
        c = `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}`;
      }
      const info = insertCatStmt.run(trimmed, c);
      const newId = Number(info.lastInsertRowid);
      catNameToId.set(trimmed, newId);
      usedColors.add(c);
      createdCategories += 1;
      return newId;
    };

    // 先导入备份包顶层的分类列表
    const oldCatIdToName = new Map<number, { name: string; color: string }>();
    for (const c of incomingCategories) {
      if (!c?.name) continue;
      oldCatIdToName.set(c.id, { name: c.name, color: c.color });
      ensureCategory(c.name, c.color);
    }

    // 标签映射：名称 -> 当前库中的 tag.id
    const tagNameToId = new Map<string, number>();
    const existingTags = raw.prepare('SELECT id, name FROM tags').all() as { id: number; name: string }[];
    for (const t of existingTags) tagNameToId.set(t.name, t.id);

    const insertTagStmt = raw.prepare('INSERT INTO tags (name) VALUES (?)');
    const ensureTag = (name: string): number | null => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const found = tagNameToId.get(trimmed);
      if (found != null) return found;
      const info = insertTagStmt.run(trimmed);
      const newId = Number(info.lastInsertRowid);
      tagNameToId.set(trimmed, newId);
      createdTags += 1;
      return newId;
    };

    for (const t of incomingTags) {
      if (t?.name) ensureTag(t.name);
    }

    // 预编译书籍查找与写入语句
    const findByDouban = raw.prepare('SELECT * FROM books WHERE douban_id = ? LIMIT 1');
    const findByAsin = raw.prepare('SELECT * FROM books WHERE amazon_asin = ? LIMIT 1');
    const findByOlKey = raw.prepare('SELECT * FROM books WHERE open_library_key = ? LIMIT 1');
    const findByIsbn13 = raw.prepare('SELECT * FROM books WHERE isbn13 = ? LIMIT 1');
    const findByTitle = raw.prepare('SELECT * FROM books WHERE title = ? AND authors = ? LIMIT 1');

    const insertBookStmt = raw.prepare(`
      INSERT INTO books (
        douban_id, amazon_asin, isbn13, isbn10, title, subtitle, original_title,
        authors, publisher, pubdate, price, pages, binding, series,
        summary, author_intro, catalog, cover_url, cover_path,
        book_type, ebook_path, ebook_filename, ebook_size,
        rating_average, rating_count, douban_url, amazon_url,
        open_library_key, open_library_url, category_id, reading_status, notes,
        created_at, updated_at
      ) VALUES (
        @doubanId, @amazonAsin, @isbn13, @isbn10, @title, @subtitle, @originalTitle,
        @authors, @publisher, @pubdate, @price, @pages, @binding, @series,
        @summary, @authorIntro, @catalog, @coverUrl, @coverPath,
        @bookType, @ebookPath, @ebookFilename, @ebookSize,
        @ratingAverage, @ratingCount, @doubanUrl, @amazonUrl,
        @openLibraryKey, @openLibraryUrl, @categoryId, @readingStatus, @notes,
        @createdAt, @updatedAt
      )
    `);

    const updateBookStmt = raw.prepare(`
      UPDATE books SET
        douban_id = COALESCE(douban_id, @doubanId),
        amazon_asin = COALESCE(amazon_asin, @amazonAsin),
        isbn13 = COALESCE(isbn13, @isbn13),
        isbn10 = COALESCE(isbn10, @isbn10),
        subtitle = COALESCE(subtitle, @subtitle),
        original_title = COALESCE(original_title, @originalTitle),
        publisher = COALESCE(publisher, @publisher),
        pubdate = COALESCE(pubdate, @pubdate),
        price = COALESCE(price, @price),
        pages = COALESCE(pages, @pages),
        binding = COALESCE(binding, @binding),
        series = COALESCE(series, @series),
        summary = COALESCE(summary, @summary),
        author_intro = COALESCE(author_intro, @authorIntro),
        catalog = COALESCE(catalog, @catalog),
        cover_url = COALESCE(cover_url, @coverUrl),
        cover_path = COALESCE(cover_path, @coverPath),
        rating_average = COALESCE(rating_average, @ratingAverage),
        rating_count = COALESCE(rating_count, @ratingCount),
        douban_url = COALESCE(douban_url, @doubanUrl),
        amazon_url = COALESCE(amazon_url, @amazonUrl),
        open_library_key = COALESCE(open_library_key, @openLibraryKey),
        open_library_url = COALESCE(open_library_url, @openLibraryUrl),
        category_id = COALESCE(category_id, @categoryId),
        notes = COALESCE(notes, @notes)
      WHERE id = @id
    `);

    const insertBookTagStmt = raw.prepare('INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)');
    const findReviewsByBookStmt = raw.prepare('SELECT rating, content FROM reviews WHERE book_id = ?');
    const insertReviewStmt = raw.prepare(`
      INSERT INTO reviews (book_id, rating, content, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

    for (const b of incomingBooks as Book[]) {
      if (!b?.title) {
        skippedBooks += 1;
        continue;
      }

      // 解析分类 ID
      const catMeta =
        b.category?.name
          ? { name: b.category.name, color: b.category.color }
          : b.categoryId != null
            ? oldCatIdToName.get(b.categoryId)
            : undefined;
      const targetCategoryId = catMeta ? ensureCategory(catMeta.name, catMeta.color) : null;

      // 解析封面路径（若在备份包中有重映射则用新路径；若原路径文件在本地存在则保留；否则置 null）
      let resolvedCoverPath: string | null = null;
      if (b.coverPath) {
        if (coverPathRemap.has(b.coverPath)) {
          resolvedCoverPath = coverPathRemap.get(b.coverPath)!;
        } else if (!b.coverPath.startsWith('data:')) {
          const fname = path.basename(b.coverPath);
          if (fs.existsSync(path.join(COVERS_DIR, fname))) {
            resolvedCoverPath = `/covers/${fname}`;
          }
        }
      }

      // 电子书路径：仅当本地磁盘上确实存在该电子书文件时才关联 ebookPath
      let resolvedEbookPath: string | null = null;
      if (b.ebookPath) {
        const efname = path.basename(b.ebookPath);
        if (fs.existsSync(path.join(EBOOKS_DIR, efname))) {
          resolvedEbookPath = `/ebooks/${efname}`;
        }
      }

      const authorsJson = stringifyAuthors(b.authors);

      // 查找是否已存在同一本书
      let existingRow: any = null;
      if (mode === 'merge') {
        if (b.doubanId) existingRow = findByDouban.get(b.doubanId);
        if (!existingRow && b.amazonAsin) existingRow = findByAsin.get(b.amazonAsin);
        if (!existingRow && b.openLibraryKey) existingRow = findByOlKey.get(b.openLibraryKey);
        if (!existingRow && b.isbn13) existingRow = findByIsbn13.get(b.isbn13);
        if (!existingRow) existingRow = findByTitle.get(b.title.trim(), authorsJson);
      }

      let targetBookId: number;
      if (existingRow) {
        targetBookId = existingRow.id;
        updateBookStmt.run({
          id: targetBookId,
          doubanId: b.doubanId ?? null,
          amazonAsin: b.amazonAsin ?? null,
          isbn13: b.isbn13 ?? null,
          isbn10: b.isbn10 ?? null,
          subtitle: b.subtitle ?? null,
          originalTitle: b.originalTitle ?? null,
          publisher: b.publisher ?? null,
          pubdate: b.pubdate ?? null,
          price: b.price ?? null,
          pages: b.pages ?? null,
          binding: b.binding ?? null,
          series: b.series ?? null,
          summary: b.summary ?? null,
          authorIntro: b.authorIntro ?? null,
          catalog: b.catalog ?? null,
          coverUrl: b.coverUrl ?? null,
          coverPath: resolvedCoverPath,
          ratingAverage: b.ratingAverage ?? null,
          ratingCount: b.ratingCount ?? null,
          doubanUrl: b.doubanUrl ?? null,
          amazonUrl: b.amazonUrl ?? null,
          openLibraryKey: b.openLibraryKey ?? null,
          openLibraryUrl: b.openLibraryUrl ?? null,
          categoryId: targetCategoryId,
          notes: b.notes ?? null,
        });
        updatedBooks += 1;
      } else {
        const info = insertBookStmt.run({
          doubanId: b.doubanId ?? null,
          amazonAsin: b.amazonAsin ?? null,
          isbn13: b.isbn13 ?? null,
          isbn10: b.isbn10 ?? null,
          title: b.title.trim(),
          subtitle: b.subtitle ?? null,
          originalTitle: b.originalTitle ?? null,
          authors: authorsJson,
          publisher: b.publisher ?? null,
          pubdate: b.pubdate ?? null,
          price: b.price ?? null,
          pages: b.pages ?? null,
          binding: b.binding ?? null,
          series: b.series ?? null,
          summary: b.summary ?? null,
          authorIntro: b.authorIntro ?? null,
          catalog: b.catalog ?? null,
          coverUrl: b.coverUrl ?? null,
          coverPath: resolvedCoverPath,
          bookType: b.bookType === 'ebook' ? 'ebook' : 'physical',
          ebookPath: resolvedEbookPath,
          ebookFilename: b.ebookFilename ?? null,
          ebookSize: typeof b.ebookSize === 'number' ? b.ebookSize : null,
          ratingAverage: b.ratingAverage ?? null,
          ratingCount: b.ratingCount ?? null,
          doubanUrl: b.doubanUrl ?? null,
          amazonUrl: b.amazonUrl ?? null,
          openLibraryKey: b.openLibraryKey ?? null,
          openLibraryUrl: b.openLibraryUrl ?? null,
          categoryId: targetCategoryId,
          readingStatus: ['unread', 'reading', 'read', 'abandoned'].includes(b.readingStatus)
            ? b.readingStatus
            : 'unread',
          notes: b.notes ?? null,
          createdAt: b.createdAt || now,
          updatedAt: b.updatedAt || now,
        });
        targetBookId = Number(info.lastInsertRowid);
        insertedBooks += 1;
      }

      // 合并标签关联
      if (Array.isArray(b.tags)) {
        for (const t of b.tags) {
          const tagName = typeof t === 'string' ? t : t?.name;
          if (!tagName) continue;
          const tid = ensureTag(tagName);
          if (tid != null) insertBookTagStmt.run(targetBookId, tid);
        }
      }

      // 合并书评（去重：相同 content 与 rating 不重复插入）
      if (Array.isArray(b.reviews) && b.reviews.length > 0) {
        const curReviews = findReviewsByBookStmt.all(targetBookId) as {
          rating: number | null;
          content: string;
        }[];
        for (const r of b.reviews) {
          const content = (r.content ?? '').trim();
          const rating = typeof r.rating === 'number' ? r.rating : null;
          const dup = curReviews.some((cr) => cr.content === content && cr.rating === rating);
          if (!dup) {
            insertReviewStmt.run(
              targetBookId,
              rating,
              content,
              r.createdAt || now,
              r.updatedAt || now
            );
            curReviews.push({ rating, content });
            addedReviews += 1;
          }
        }
      }
    }
  });

  tx();

  // 3. 导入完成后自动执行一次孤儿文件回收与 SQLite WAL checkpoint 刷盘
  const gc = runStorageGc();

  return {
    mode,
    totalInBundle: incomingBooks.length,
    insertedBooks,
    updatedBooks,
    skippedBooks,
    restoredCovers,
    verifiedCoverHashes,
    createdCategories,
    createdTags,
    addedReviews,
    removedOrphanCovers: gc.removedOrphanCovers,
  };
}
