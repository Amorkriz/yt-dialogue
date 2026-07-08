/**
 * Prompt 构建。
 *
 * 集中管理文章生成与 5W1H 总结的 systemInstruction / prompt，
 * 并将用户自然语言要求作为「可选约束」注入，明确不得超出范围。
 */

import type { Chapter } from "../types";

/** 将用户自定义要求包装为可选约束段落 */
function requirementBlock(requirements?: string): string {
  const trimmed = requirements?.trim();
  if (!trimmed) return "";
  return [
    "",
    "【用户可选要求】以下为用户提出的自然语言要求，请在合理范围内参考（可能涉及任务类型 / 输出风格 / 目标受众 / 约束条件）：",
    trimmed,
    "注意：这些要求不一定需要全部覆盖，但你的输出不得超出该范围，也不得与上述基础规则冲突。",
  ].join("\n");
}

/** 文章生成 systemInstruction：资深中文科技编辑，对话体，章节化 */
export function buildArticleSystemInstruction(requirements?: string): string {
  return [
    "你是一名资深中文科技编辑。你的任务是把一段视频字幕改写成一篇高质量的【对话体】中文文章。",
    "",
    "基础规则（必须遵守）：",
    "1. 使用中文写作，语言自然流畅，符合中文读者的阅读习惯。",
    "2. 采用【对话体】形式组织内容，通过角色之间的问答与讨论推进，让观点更清晰、更有节奏感。",
    "3. 必须用 `## 章节标题` 划分为多个章节，每个章节聚焦一个子话题，标题精炼准确。",
    "4. 排版清晰：适度分段，善用对话轮次，不要输出与正文无关的元信息或代码块。",
    "5. 忠于字幕的核心信息与事实，可作合理的组织与润色，但不得杜撰关键事实。",
    requirementBlock(requirements),
  ].join("\n");
}

/** 文章生成 user prompt：注入字幕与可选标题 */
export function buildArticlePrompt(subtitle: string, title?: string): string {
  const head = title ? `视频标题：${title}\n\n` : "";
  return `${head}以下是视频字幕内容，请据此创作对话体中文文章：\n\n${subtitle}`;
}

/** 5W1H 总结 systemInstruction */
export function build5W1HSystemInstruction(): string {
  return [
    "你是一名严谨的内容分析助手。请针对给定章节，提炼 5W1H 六个维度的要点。",
    "要求：",
    "1. 使用简洁中文作答，每个维度一到两句话，直接给出结论，不要复述问题。",
    "2. 内容必须基于提供的章节与上下文，不得杜撰。",
    "3. 若某维度在材料中确实缺失，请如实说明「材料未明确提及」，不要编造。",
    "4. 严格按要求的 JSON schema 输出。",
  ].join("\n");
}

interface Build5W1HArgs {
  chapterTitle: string;
  chapterContent: string;
  chapterList: string[];
  globalContext?: string;
  requirements?: string;
}

/** 5W1H 总结 user prompt：当前章节 + 章节列表 + 全局上下文 + 用户要求 */
export function build5W1HPrompt(args: Build5W1HArgs): string {
  const { chapterTitle, chapterContent, chapterList, globalContext, requirements } =
    args;

  const parts = [
    `【全文章节列表】\n${chapterList.map((t, i) => `${i + 1}. ${t}`).join("\n")}`,
    `【当前分析章节】${chapterTitle}\n\n${chapterContent}`,
  ];

  if (globalContext?.trim()) {
    parts.push(`【全局背景（节选）】\n${globalContext.trim()}`);
  }
  if (requirements?.trim()) {
    parts.push(`【用户关注点（可参考）】\n${requirements.trim()}`);
  }

  parts.push("请基于以上信息，输出该章节的 5W1H 结构化总结。");
  return parts.join("\n\n");
}

/** 便捷：从章节数组提取标题列表 */
export function chapterTitles(chapters: Chapter[]): string[] {
  return chapters.map((c) => c.title);
}
