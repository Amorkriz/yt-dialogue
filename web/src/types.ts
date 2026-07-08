/** 前端独立类型定义（刻意与后端解耦，保持前端目录自洽） */

/** 字幕来源：真实 YouTube 字幕 / 内置兜底字幕 */
export type SubtitleSource = "youtube" | "fallback";

/** `session` 事件负载：会话建立后最先到达 */
export interface SessionPayload {
  sessionId: string;
  subtitleSource: SubtitleSource;
}

/** `done` 事件携带的单个章节（带稳定 id） */
export interface ChapterMeta {
  id: string;
  title: string;
}

/** `done` 事件负载 */
export interface DonePayload {
  chapters: ChapterMeta[];
}

/** 章节级 5W1H 结构化摘要 */
export interface FiveW1H {
  who: string;
  what: string;
  when: string;
  where: string;
  why: string;
  how: string;
}

/** generate() 的流式事件回调集合 */
export interface GenerateHandlers {
  onSession(payload: SessionPayload): void;
  onChunk(text: string): void;
  onDone(payload: DonePayload): void;
  onError(message: string): void;
}
