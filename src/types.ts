/** 共享类型定义 —— Worker 后端全局引用 */

/** Cloudflare Worker 运行时绑定 */
export interface Env {
  /** 通过 `wrangler secret put GEMINI_API_KEY` 注入，绝不入仓 */
  GEMINI_API_KEY: string;
  /** 会话存储 Durable Object 命名空间 */
  SESSION_STORE: DurableObjectNamespace<import("./durable/SessionStore").SessionStore>;
  /** 静态资源绑定 */
  ASSETS: Fetcher;
}

/** 单个章节 */
export interface Chapter {
  /** 稳定序号 id：chapter-1 / chapter-2 ... */
  id: string;
  title: string;
  content: string;
}

/** 章节级 5W1H 结构化结果 */
export interface FiveW1H {
  who: string;
  what: string;
  when: string;
  where: string;
  why: string;
  how: string;
}

/** 会话上下文（从 Durable Object 读取） */
export interface SessionContext {
  sessionId: string;
  videoId: string;
  subtitle: string;
  requirements: string;
  article: string;
  chapters: Chapter[];
  createdAt: number;
}

/** POST /api/generate 请求体 */
export interface GenerateRequest {
  url: string;
  requirements?: string;
}

/** 字幕抓取结果 */
export interface SubtitleResult {
  text: string;
  source: "youtube" | "fallback";
  title?: string;
}
