/**
 * Worker 入口：Hono 应用与路由。
 *
 * 路由：
 *   POST /api/generate  流式生成文章（SSE）
 *   POST /api/summary   章节级 5W1H 总结（JSON）
 *   GET  /api/health    健康检查
 *
 * 静态资源由 assets 的 run_worker_first 机制处理，无需通配兜底路由。
 */

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Env, GenerateRequest } from "./types";
import { parseVideoId, fetchSubtitle } from "./services/youtube";
import { streamArticle, generateSummary } from "./services/gemini";
import { parseChapters } from "./services/chapters";
import { chapterTitles } from "./services/prompts";
import { SessionStore } from "./durable/SessionStore";

const app = new Hono<{ Bindings: Env }>();

/** 取会话对应的 DO stub */
function sessionStub(env: Env, sessionId: string) {
  return env.SESSION_STORE.get(env.SESSION_STORE.idFromName(sessionId));
}

app.get("/api/health", (c) => c.json({ status: "ok" }));

/** 流式生成文章 */
app.post("/api/generate", async (c) => {
  const body = await c.req.json<GenerateRequest>().catch(() => null);
  const url = body?.url?.trim();
  const requirements = body?.requirements?.trim();

  return streamSSE(c, async (stream) => {
    try {
      if (!url) {
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ message: "请输入有效的 YouTube 链接" }),
        });
        return;
      }

      const videoId = parseVideoId(url);
      if (!videoId) {
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ message: "无法识别该 YouTube 链接" }),
        });
        return;
      }

      const subtitle = await fetchSubtitle(videoId);
      const sessionId = crypto.randomUUID();
      const stub = sessionStub(c.env, sessionId);
      await stub.initSession({
        sessionId,
        videoId,
        subtitle: subtitle.text,
        requirements,
      });

      await stream.writeSSE({
        event: "session",
        data: JSON.stringify({ sessionId, subtitleSource: subtitle.source }),
      });

      let full = "";
      for await (const chunk of streamArticle(
        c.env,
        subtitle.text,
        requirements,
        subtitle.title,
      )) {
        full += chunk;
        await stream.writeSSE({
          event: "chunk",
          data: JSON.stringify({ text: chunk }),
        });
      }

      const chapters = parseChapters(full);
      await stub.saveArticle(full, chapters);

      await stream.writeSSE({
        event: "done",
        data: JSON.stringify({
          chapters: chapters.map((ch) => ({ id: ch.id, title: ch.title })),
        }),
      });
    } catch {
      await stream.writeSSE({
        event: "error",
        data: JSON.stringify({ message: "生成失败，请稍后重试" }),
      });
    }
  });
});

/** 全局上下文注入的最大字符数，避免塞超长全文 */
const GLOBAL_CONTEXT_LIMIT = 2000;

/** 章节级 5W1H 总结 */
app.post("/api/summary", async (c) => {
  const body = await c.req
    .json<{ sessionId?: string; chapterId?: string }>()
    .catch(() => null);
  const sessionId = body?.sessionId?.trim();
  const chapterId = body?.chapterId?.trim();

  if (!sessionId || !chapterId) {
    return c.json({ error: "缺少 sessionId 或 chapterId" }, 400);
  }

  const stub = sessionStub(c.env, sessionId);
  const [session, chapter] = await Promise.all([
    stub.getSession(),
    stub.getChapter(chapterId),
  ]);

  if (!session || !chapter) {
    return c.json({ error: "会话或章节不存在" }, 404);
  }

  const fiveW1H = await generateSummary(c.env, {
    chapterTitle: chapter.title,
    chapterContent: chapter.content,
    chapterList: chapterTitles(session.chapters),
    globalContext: session.subtitle.slice(0, GLOBAL_CONTEXT_LIMIT),
    requirements: session.requirements,
  });

  return c.json(fiveW1H);
});

export default app;
export { SessionStore };
