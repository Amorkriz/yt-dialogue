/**
 * SessionStore Durable Object。
 *
 * 单一职责：以 SQLite 持久化单次会话上下文（字幕、要求、文章、章节），
 * 仅做存取，不调用 Gemini。public async 方法即 RPC 接口。
 */

import { DurableObject } from "cloudflare:workers";
import type { Env, Chapter, SessionContext } from "../types";

interface InitArgs {
  sessionId: string;
  videoId: string;
  subtitle: string;
  requirements?: string;
}

/** sessions 表的行结构（需满足 SqlStorage 泛型约束） */
type SessionRow = {
  id: string;
  sessionId: string;
  videoId: string;
  subtitle: string;
  requirements: string;
  article: string;
  chapters: string;
  createdAt: number;
} & Record<string, SqlStorageValue>;

/** 固定主键：每个 DO 实例仅承载一个会话 */
const ROW_ID = "session";

export class SessionStore extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        sessionId TEXT,
        videoId TEXT,
        subtitle TEXT,
        requirements TEXT,
        article TEXT,
        chapters TEXT,
        createdAt INTEGER
      )`,
    );
  }

  /** 初始化会话：写入字幕与要求（文章/章节留空待生成后回填） */
  async initSession(args: InitArgs): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO sessions
        (id, sessionId, videoId, subtitle, requirements, article, chapters, createdAt)
       VALUES (?, ?, ?, ?, ?, '', '[]', ?)`,
      ROW_ID,
      args.sessionId,
      args.videoId,
      args.subtitle,
      args.requirements ?? "",
      Date.now(),
    );
  }

  /** 文章生成完成后回填全文与章节 */
  async saveArticle(article: string, chapters: Chapter[]): Promise<void> {
    this.ctx.storage.sql.exec(
      `UPDATE sessions SET article = ?, chapters = ? WHERE id = ?`,
      article,
      JSON.stringify(chapters),
      ROW_ID,
    );
  }

  /** 读取完整会话上下文，不存在返回 null */
  async getSession(): Promise<SessionContext | null> {
    const row = this.readRow();
    if (!row) return null;
    return {
      sessionId: row.sessionId,
      videoId: row.videoId,
      subtitle: row.subtitle,
      requirements: row.requirements,
      article: row.article,
      chapters: JSON.parse(row.chapters || "[]") as Chapter[],
      createdAt: row.createdAt,
    };
  }

  /** 按 chapterId 读取单个章节，不存在返回 null */
  async getChapter(chapterId: string): Promise<Chapter | null> {
    const row = this.readRow();
    if (!row) return null;
    const chapters = JSON.parse(row.chapters || "[]") as Chapter[];
    return chapters.find((c) => c.id === chapterId) ?? null;
  }

  /** 读取唯一会话行 */
  private readRow(): SessionRow | null {
    const cursor = this.ctx.storage.sql.exec<SessionRow>(
      `SELECT * FROM sessions WHERE id = ?`,
      ROW_ID,
    );
    const rows = cursor.toArray();
    return rows.length ? rows[0] : null;
  }
}
