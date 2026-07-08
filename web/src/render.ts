/**
 * Markdown 渲染。
 *
 * 流式过程中每次收到 chunk 都用累积的完整 Markdown 全量重渲染，
 * 简单稳健、避免增量拼 DOM 的边界问题。此处只渲染，不注入任何按钮。
 */

import { marked } from "marked";

marked.setOptions({
  gfm: true,
  breaks: false,
});

/** 将累积的 Markdown 全量渲染进容器 */
export function renderArticle(container: HTMLElement, markdown: string): void {
  // 关闭 async，parse 返回 string
  const html = marked.parse(markdown, { async: false }) as string;
  container.innerHTML = html;
}
