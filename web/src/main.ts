/**
 * 前端编排入口。
 *
 * 表单提交 → 校验链接 → 禁用按钮 + loading → 调用 api.generate，
 * 逐事件更新状态提示、累积并渲染文章、完成后注入章节 5W1H 按钮。
 */

import { generate } from "./api";
import { renderArticle } from "./render";
import { bindChapterButtons } from "./summary";
import type { SubtitleSource } from "./types";

const form = document.getElementById("generate-form") as HTMLFormElement;
const urlInput = document.getElementById("url-input") as HTMLInputElement;
const requirementsInput = document.getElementById(
  "requirements-input",
) as HTMLTextAreaElement;
const submitBtn = document.getElementById("submit-btn") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLDivElement;
const articleEl = document.getElementById("article") as HTMLElement;

/** 更新状态提示区 */
function setStatus(text: string, tone: "info" | "success" | "error"): void {
  statusEl.hidden = false;
  statusEl.textContent = text;
  statusEl.dataset.tone = tone;
}

/** 切换按钮 loading / 可用状态 */
function setLoading(loading: boolean): void {
  submitBtn.disabled = loading;
  submitBtn.textContent = loading ? "生成中…" : "生成文章";
  submitBtn.classList.toggle("is-loading", loading);
}

/** 简单校验 YouTube 链接 */
function isValidYouTubeUrl(value: string): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    const host = u.hostname.replace(/^www\./, "");
    return (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtu.be" ||
      host.endsWith(".youtube.com")
    );
  } catch {
    return false;
  }
}

/** 兜底字幕提示文案 */
function subtitleNotice(source: SubtitleSource): string {
  return source === "youtube"
    ? "已获取视频字幕，正在生成文章…"
    : "未找到该视频字幕，已使用兜底示例字幕，正在生成文章…";
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();

  const url = urlInput.value.trim();
  const requirements = requirementsInput.value.trim();

  if (!isValidYouTubeUrl(url)) {
    setStatus("请输入有效的 YouTube 链接", "error");
    urlInput.focus();
    return;
  }

  // 重置视图与会话状态
  articleEl.innerHTML = "";
  setStatus("正在获取字幕…", "info");
  setLoading(true);

  let article = "";
  let sessionId = "";

  await generate(url, requirements, {
    onSession(payload) {
      sessionId = payload.sessionId;
      setStatus(subtitleNotice(payload.subtitleSource), "info");
    },
    onChunk(text) {
      article += text;
      renderArticle(articleEl, article);
    },
    onDone({ chapters }) {
      // 确保最终稿完整渲染后再注入按钮
      renderArticle(articleEl, article);
      bindChapterButtons(articleEl, chapters, sessionId);
      setStatus(`生成完成，共 ${chapters.length} 个章节`, "success");
      setLoading(false);
    },
    onError(message) {
      setStatus(message || "生成失败，请稍后重试", "error");
      setLoading(false);
    },
  });
});
