/**
 * shared/types.ts
 * ------------------------------------------------------------------
 * 前后端共享的类型定义。所有 API 请求/响应的结构都在这里声明，
 * 保证前端与后端的类型一致，修改时可从这里入手。
 */

/** 书籍阅读状态：unread = 未读, reading = 阅读中, read = 已读, abandoned = 放弃 */
export type ReadingStatus = 'unread' | 'reading' | 'read' | 'abandoned';

/** 书籍载体类型：physical = 实体书, ebook = 电子书 */
export type BookType = 'physical' | 'ebook';

/** 图书基本信息（与数据库 books 表对应） */
export interface Book {
  id: number;
  /** 豆瓣 subject id（可选，非豆瓣导入的书籍为空） */
  doubanId: string | null;
  /** Amazon ASIN（可选，非 Amazon 导入的书籍为空） */
  amazonAsin: string | null;
  /** Amazon 详情页 URL */
  amazonUrl: string | null;
  /** Open Library work key（可选，非 Open Library 导入的书籍为空） */
  openLibraryKey: string | null;
  /** Open Library 作品页 URL */
  openLibraryUrl: string | null;
  isbn13: string | null;
  isbn10: string | null;
  title: string;
  subtitle: string | null;
  originalTitle: string | null;
  /** 作者，JSON 数组字符串在数据库中，API 层解析为 string[] */
  authors: string[];
  publisher: string | null;
  /** 出版日期，如 "2021-03" */
  pubdate: string | null;
  price: string | null;
  pages: number | null;
  binding: string | null;   // 装帧：平装/精装
  series: string | null;    // 丛书
  summary: string | null;   // 内容简介
  authorIntro: string | null; // 作者简介
  catalog: string | null;   // 目录
  coverUrl: string | null;  // 豆瓣封面原始地址
  coverPath: string | null; // 本地缓存的封面路径（/covers/xxx.jpg）
  /** 书籍载体类型：实体书 / 电子书（默认实体书） */
  bookType: BookType;
  /** 电子书文件地址（/ebooks/xxx.pdf）；非电子书或未上传为 null */
  ebookPath: string | null;
  /** 上传电子书时的原始文件名（用于下载时作为保存名） */
  ebookFilename: string | null;
  /** 电子书文件大小（字节） */
  ebookSize: number | null;
  ratingAverage: number | null;
  ratingCount: number | null;
  doubanUrl: string | null;
  categoryId: number | null;
  /** 展示时附带分类对象 */
  category?: Category | null;
  /** 阅读状态：未读 / 阅读中 / 已读 / 放弃 */
  readingStatus: ReadingStatus;
  notes: string | null;     // 个人备注
  createdAt: string;
  updatedAt: string;
  /** 关联数据（列表/详情接口附带） */
  tags?: Tag[];
  reviews?: Review[];
}

/** 分类 */
export interface Category {
  id: number;
  name: string;
  color: string; // CSS 颜色，如 "#3368a0"
  bookCount?: number; // 附带书籍数量
  createdAt: string;
}

/** 标签 */
export interface Tag {
  id: number;
  name: string;
  bookCount?: number;
  createdAt: string;
}

/** 书评 */
export interface Review {
  id: number;
  bookId: number;
  /** 评分 0-5，可为小数（如 4.5） */
  rating: number | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}

/** 统计信息（首页展示） */
export interface Stats {
  totalBooks: number;
  /** 物理（实体）书籍数 */
  physicalCount: number;
  /** 电子书数 */
  ebookCount: number;
  /** 未读书籍数 */
  unread: number;
  /** 阅读中书籍数 */
  reading: number;
  /** 已读书籍数 */
  read: number;
  /** 放弃书籍数 */
  abandoned: number;
  tagCount: number;
  categoryCount: number;
  reviewCount: number;
  recentBooks: Book[];
}

/** 列表查询参数 */
export interface BookQuery {
  keyword?: string; // 匹配标题/作者/ISBN/出版社
  categoryId?: number;
  tagId?: number;
  readingStatus?: ReadingStatus;
  /** 按书籍载体类型筛选 */
  bookType?: BookType;
  /** 排序字段；不传表示按入库时间排序 */
  sortBy?: BookSortField;
  /** 排序方向：asc 由低到高 / desc 由高到低（默认 desc） */
  sortDir?: SortDirection;
  limit?: number;
  offset?: number;
  /** 仅返回有书评的书籍 */
  hasReview?: boolean;
  /** 仅返回有至少一个标签的书籍 */
  hasTag?: boolean;
  /** 仅返回已分类（非未分类）的书籍 */
  hasCategory?: boolean;
}

/** 书籍列表排序字段 */
export type BookSortField =
  | 'title'    // 书籍名称
  | 'author'   // 作者名称（按第一作者）
  | 'rating'   // 豆瓣评分
  | 'pubdate'; // 出版时间

/** 排序方向 */
export type SortDirection = 'asc' | 'desc';

/** 豆瓣搜索结果条目 */
export interface DoubanSearchResult {
  id: string;         // 豆瓣 subject id
  title: string;
  subtitle?: string;
  authors?: string;
  url: string;
  image: string;      // 封面小图
  publisher?: string; // 出版社（仅 ISBN 直达路径可从详情页解析到；关键字联想接口不返回）
  year?: string;
  isbn?: string;
}

/** Amazon 搜索结果条目 */
export interface AmazonSearchResult {
  asin: string;       // Amazon ASIN
  title: string;
  authors?: string;   // 作者（逗号分隔）
  url?: string;
  image?: string;     // 封面图
  price?: string;
  rating?: number | null;
  ratingCount?: number | null;
  pubdate?: string;
  isbn?: string;
}

/** Open Library 搜索结果条目（作品级聚合） */
export interface OpenLibrarySearchResult {
  key: string;            // work key，如 /works/OL45883W
  title: string;
  subtitle?: string;
  authors?: string;       // 作者（逗号分隔）
  coverUrl?: string;      // 封面中图 URL（从 cover_i 构造）
  coverId?: number;       // Open Library cover id（用于请求大图）
  firstPublishYear?: number;
  editionCount?: number;
  isbn?: string;
  publisher?: string;
  pages?: number;
  language?: string[];
  ratingAverage?: number | null;
  ratingCount?: number | null;
}

/** 新建/更新书籍的载荷（手动录入表单） */
export interface BookInput {
  title: string;
  subtitle?: string;
  originalTitle?: string;
  authors: string[];
  publisher?: string;
  pubdate?: string;
  price?: string;
  pages?: number;
  binding?: string;
  series?: string;
  summary?: string;
  authorIntro?: string;
  catalog?: string;
  isbn13?: string;
  isbn10?: string;
  categoryId?: number | null;
  readingStatus?: ReadingStatus;
  notes?: string;
  /* 以下字段仅豆瓣导入时使用（手动表单不会用到） */
  doubanId?: string | null;
  doubanUrl?: string | null;
  coverUrl?: string | null;
  coverPath?: string | null;
  /** 书籍载体类型：实体书 / 电子书 */
  bookType?: BookType;
  /** 电子书文件地址（/ebooks/xxx.pdf） */
  ebookPath?: string | null;
  /** 上传电子书时的原始文件名 */
  ebookFilename?: string | null;
  /** 电子书文件大小（字节） */
  ebookSize?: number | null;
  ratingAverage?: number | null;
  ratingCount?: number | null;
  /* 以下字段仅 Amazon 导入时使用（手动表单不会用到） */
  amazonAsin?: string | null;
  amazonUrl?: string | null;
  /* 以下字段仅 Open Library 导入时使用（手动表单不会用到） */
  openLibraryKey?: string | null;
  openLibraryUrl?: string | null;
}

/** API 统一错误响应 */
export interface ApiError {
  error: string;
  details?: unknown;
}

/* ---------- 服务器状态（左侧「服务器状态」面板） ---------- */

/** 本机可被局域网访问的地址 */
export interface ServerAddress {
  /** 局域网 IPv4，如 192.168.1.10 */
  ip: string;
  /** 完整访问地址，如 http://192.168.1.10:3000 */
  url: string;
}

/** 模块名 + 版本号 */
export interface ServerModuleVersion {
  name: string;
  version: string;
}

/** 基本服务配置 */
export interface ServerConfig {
  /** 服务监听端口 */
  port: number;
  /** 服务协议（Express 默认 http） */
  protocol: string;
  /** 主机名 */
  hostname: string;
  /** 操作系统，如 "Darwin 25.0.0 (arm64)" */
  platform: string;
  /** Node.js 版本，如 "v26.10.0" */
  nodeVersion: string;
  /** 数据目录（相对项目根） */
  dataDir: string;
  /** SQLite 数据库文件（相对项目根） */
  dbPath: string;
  /** 本次服务启动时间（ISO） */
  startedAt: string;
  /** 已运行秒数 */
  uptimeSeconds: number;
}

/** 访问会话统计（无账号体系下近似「登录数量」） */
export interface ServerSessionStats {
  /** 在线会话数（最近 onlineWindowSeconds 秒内有心跳） */
  onlineCount: number;
  /** 今日访问数（今天首次出现的会话数） */
  todayVisits: number;
  /** 累计访问数（历史累计新会话数，落盘保存） */
  totalVisits: number;
  /** 判定「在线」的时间窗口（秒） */
  onlineWindowSeconds: number;
  /** 首次访问时间（ISO，无记录时为 null） */
  firstVisitAt: string | null;
}

/** 服务器状态信息（GET /api/server-info） */
export interface ServerInfo {
  appName: string;
  appVersion: string;
  /** 局域网访问地址列表（内网网段优先） */
  addresses: ServerAddress[];
  /** 首选访问地址 */
  primaryUrl: string;
  config: ServerConfig;
  /** 功能模块版本 */
  features: ServerModuleVersion[];
  /** 运行环境 / 依赖组件版本 */
  modules: ServerModuleVersion[];
  /** 访问会话统计 */
  sessions: ServerSessionStats;
}

/* ---------- 离线快照（导出单文件 HTML） ---------- */

/** 快照数据：GET /api/export/data 的响应，也是导出 HTML 里内嵌的那份数据 */
export interface SnapshotData {
  /** 导出时间（ISO） */
  exportedAt: string;
  /** 导出时的应用版本 */
  appVersion: string;
  /** 全部书籍（含分类、标签、书评）；导出时 coverPath 会被替换为内嵌缩略图的 data URI */
  books: Book[];
  categories: Category[];
  tags: Tag[];
  stats: Stats;
}

/* ---------- 结构化自包含备份（方案 B：JSON + 原始封面 + SHA-256 校验） ---------- */

/** 备份包内单个封面文件的自包含描述（支持去重与 SHA-256 完整性校验） */
export interface BackupCoverAsset {
  /** 原相对路径，如 /covers/1000445.jpg */
  path: string;
  /** 文件名，如 1000445.jpg */
  filename: string;
  /** MIME 类型，如 image/jpeg */
  mimeType: string;
  /** 文件字节大小 */
  size: number;
  /** 完整 SHA-256 十六进制摘要（导入时用于校验完整性与内容去重） */
  sha256: string;
  /** Base64 编码的原始图片二进制 */
  base64: string;
}

/** 结构化完整备份包（papyrus-backup-YYYYMMDD.json） */
export interface BackupBundle {
  /** 固定格式标识 */
  format: 'papyrus-backup-v1';
  /** 导出时间（ISO） */
  exportedAt: string;
  /** 导出时的应用版本 */
  appVersion: string;
  /** 导出前自动执行的维护摘要（WAL 刷盘 + 孤儿文件 GC） */
  maintenance?: {
    walCheckpointed: boolean;
    removedOrphanCovers: number;
    removedOrphanEbooks: number;
  };
  /** 全部分类 */
  categories: Category[];
  /** 全部标签 */
  tags: Tag[];
  /** 全部书籍（含 category / tags / reviews 完整关联） */
  books: Book[];
  /** 数据库中实际引用的原始高清封面集合（按路径去重，带 SHA-256 校验） */
  covers: BackupCoverAsset[];
}

/** 导入模式：merge = 增量合并（按豆瓣ID/ASIN/OL Key/ISBN/书名自动去重合并）；overwrite = 全量覆盖还原 */
export type BackupImportMode = 'merge' | 'overwrite';

/** 备份导入结果统计 */
export interface BackupImportResult {
  mode: BackupImportMode;
  totalInBundle: number;
  insertedBooks: number;
  updatedBooks: number;
  skippedBooks: number;
  restoredCovers: number;
  verifiedCoverHashes: number;
  createdCategories: number;
  createdTags: number;
  addedReviews: number;
  removedOrphanCovers: number;
}

/** 存储维护（孤儿文件清理 + WAL 刷盘）结果 */
export interface StorageGcResult {
  walCheckpointed: boolean;
  removedOrphanCovers: number;
  removedOrphanEbooks: number;
  freedBytes: number;
}
