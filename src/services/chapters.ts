/**
 * Markdown 章节解析。
 *
 * 按 `## 标题` 切分文章，id 使用稳定序号（chapter-1/chapter-2/...），
 * 避免中文 slug 带来的转义、重复、前后端不一致问题。
 */

import type { Chapter } from "../types";

const HEADING_RE = /^##\s+(.+?)\s*$/;

/** 解析 Markdown 为章节数组，忽略首个 `##` 之前的前言 */
export function parseChapters(markdown: string): Chapter[] {
  const chapters: Chapter[] = [];
  const lines = markdown.split("\n");

  let title: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (title !== null) {
      chapters.push({
        id: `chapter-${chapters.length + 1}`,
        title,
        content: buffer.join("\n").trim(),
      });
    }
  };

  for (const line of lines) {
    const heading = line.match(HEADING_RE);
    if (heading) {
      flush();
      title = heading[1].trim();
      buffer = [];
    } else if (title !== null) {
      buffer.push(line);
    }
  }
  flush();

  return chapters;
}
