/**
 * 章节 5W1H 交互。
 *
 * 收到 done 后，按返回的 chapters 顺序与文章中出现的 <h2> 顺序一一对应，
 * 为每个章节标题注入 [5W1H] 按钮。点击后请求摘要并在标题下方展开面板。
 * 结果按 chapterId 缓存，避免重复请求；再次点击可折叠/展开。
 */

import { fetchSummary } from "./api";
import type { ChapterMeta, FiveW1H } from "./types";

/** 5W1H 展示顺序与中文标签 */
const FIELDS: ReadonlyArray<[keyof FiveW1H, string]> = [
  ["who", "谁 · Who"],
  ["what", "什么 · What"],
  ["when", "何时 · When"],
  ["where", "何地 · Where"],
  ["why", "为何 · Why"],
  ["how", "如何 · How"],
];

/** 每个 chapterId 的摘要缓存 */
const cache = new Map<string, FiveW1H>();

/** 构建 5W1H 网格面板 */
function buildGrid(data: FiveW1H): HTMLElement {
  const grid = document.createElement("div");
  grid.className = "summary__grid";

  for (const [key, label] of FIELDS) {
    const cell = document.createElement("div");
    cell.className = "summary__cell";

    const labelEl = document.createElement("div");
    labelEl.className = "summary__cell-label";
    labelEl.textContent = label;

    const valueEl = document.createElement("div");
    valueEl.className = "summary__cell-value";
    valueEl.textContent = data[key] || "—";

    cell.append(labelEl, valueEl);
    grid.append(cell);
  }

  return grid;
}

/** 渲染面板内容为“加载中” */
function renderLoading(panel: HTMLElement): void {
  panel.innerHTML = "";
  const loading = document.createElement("div");
  loading.className = "summary__loading";
  loading.textContent = "正在生成 5W1H 摘要…";
  panel.append(loading);
}

/** 渲染面板内容为错误态 */
function renderError(panel: HTMLElement, message: string): void {
  panel.innerHTML = "";
  const err = document.createElement("div");
  err.className = "summary__error";
  err.textContent = message;
  panel.append(err);
}

/** 处理单个按钮点击：折叠/展开 + 懒加载 + 缓存 */
async function handleClick(
  btn: HTMLButtonElement,
  panel: HTMLElement,
  sessionId: string,
  chapterId: string,
): Promise<void> {
  // 已展开则折叠
  if (!panel.hidden) {
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    return;
  }

  panel.hidden = false;
  btn.setAttribute("aria-expanded", "true");

  // 命中缓存直接渲染
  const cached = cache.get(chapterId);
  if (cached) {
    panel.innerHTML = "";
    panel.append(buildGrid(cached));
    return;
  }

  renderLoading(panel);
  btn.disabled = true;
  try {
    const data = await fetchSummary(sessionId, chapterId);
    cache.set(chapterId, data);
    panel.innerHTML = "";
    panel.append(buildGrid(data));
  } catch (e) {
    renderError(panel, e instanceof Error ? e.message : "摘要生成失败，请重试");
  } finally {
    btn.disabled = false;
  }
}

/**
 * 为文章容器中的各章节标题注入 5W1H 按钮。
 * chapters 顺序与容器内 <h2> 出现顺序一一对应；数量不匹配时按较小值取。
 */
export function bindChapterButtons(
  container: HTMLElement,
  chapters: ChapterMeta[],
  sessionId: string,
): void {
  cache.clear();
  const headings = Array.from(container.querySelectorAll("h2"));
  const count = Math.min(headings.length, chapters.length);

  for (let i = 0; i < count; i++) {
    const heading = headings[i];
    const chapter = chapters[i];

    heading.classList.add("chapter-heading");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn--ghost chapter-heading__btn";
    btn.textContent = "5W1H";
    btn.dataset.chapterId = chapter.id;
    btn.setAttribute("aria-expanded", "false");
    heading.append(btn);

    const panel = document.createElement("div");
    panel.className = "summary";
    panel.hidden = true;
    // 面板插在标题之后、章节正文之前
    heading.insertAdjacentElement("afterend", panel);

    btn.addEventListener("click", () => {
      void handleClick(btn, panel, sessionId, chapter.id);
    });
  }
}
