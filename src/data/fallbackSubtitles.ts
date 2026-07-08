/**
 * 硬编码兜底字幕。
 *
 * 当 InnerTube 与 HTML 两级抓取均失败时使用，保证 demo 稳定可跑。
 * 以 videoId 为 key，主样本为 xRh2sVcNXQ8（AI 万亿美金投资话题）。
 */

interface FallbackEntry {
  title: string;
  text: string;
}

const FALLBACK_SUBTITLES: Record<string, FallbackEntry> = {
  xRh2sVcNXQ8: {
    title: "The Trillion Dollar AI Question",
    text: [
      "Let's start with the number that everyone in the industry keeps repeating. Over the next few years, the largest technology companies are expected to spend somewhere close to one trillion dollars building out data centers, chips, and the infrastructure needed to train and run artificial intelligence models. That is a staggering figure, larger than the annual budgets of many nations, and it is being committed by a handful of firms in a remarkably short window of time.",
      "The obvious question is whether this spending will ever pay for itself. To justify a trillion dollars of investment, these companies will eventually need to generate hundreds of billions of dollars in new annual revenue directly attributable to AI. Today the actual revenue from generative AI products, while growing quickly, is still a small fraction of that target. So there is a gap between what is being spent and what is being earned, and that gap is at the heart of the debate.",
      "Some argue that this is exactly how transformative technologies have always worked. When railroads were built in the nineteenth century, enormous amounts of capital were poured into laying track long before the economic returns were clear. Many of the original railroad companies went bankrupt, but the tracks remained, and they powered decades of economic growth afterward. The same pattern repeated with electricity, with the telephone network, and most recently with the fiber optic cables laid during the dot com boom.",
      "The counterargument is that AI infrastructure is different in one crucial way. A railroad, once built, lasts for generations. A modern AI chip, by contrast, becomes obsolete in just a few years as newer and faster hardware arrives. If you are spending hundreds of billions on equipment that depreciates rapidly, the economics look far more fragile than a one time investment in durable infrastructure.",
      "There is also the question of who ultimately captures the value. Right now much of the money is flowing to the companies that make the chips and the companies that operate the cloud. The firms building consumer and enterprise AI applications on top are still searching for business models that reliably turn usage into profit. If the application layer cannot monetize effectively, then the enormous spending at the infrastructure layer may not be sustainable.",
      "History offers a sobering reminder here. During the dot com era, the internet was absolutely a real and world changing technology, yet the vast majority of companies riding that wave failed. Being right about the technology did not guarantee being right about any particular company or any particular timeline. Investors who bought in at the peak often waited many years just to break even, even though the underlying trend was real.",
      "On the more optimistic side, the productivity gains from AI could be so large that they justify almost any level of spending. If AI systems can meaningfully automate significant portions of knowledge work, the value created across the entire economy would dwarf the trillion dollars being invested. In that scenario, the current spending would look conservative in hindsight rather than excessive.",
      "What makes this moment genuinely difficult to analyze is that both stories can be true at once. AI can be a real and lasting technological revolution, and at the same time the current level of investment can be a bubble that corrects painfully before the long term value is realized. Bubbles and genuine innovation are not opposites; historically they have often traveled together, with the bubble funding the very infrastructure that later pays off.",
      "So where does that leave us. The honest answer is that nobody knows for certain. The people spending the money are making an enormous bet that the demand will materialize. The skeptics are betting that the math simply does not add up on the current timeline. The only thing that seems clear is that the scale of this experiment is unprecedented, and the outcome, whichever way it goes, will shape the technology industry for the next decade and beyond.",
    ].join(" "),
  },
};

/** 通用默认兜底文本：无法命中 videoId 时兜底，保证链路可跑 */
export const DEFAULT_FALLBACK_SUBTITLE =
  "Welcome to this discussion. Today we explore how emerging technology is reshaping the way people work, learn, and communicate. " +
  "We begin by looking at the core ideas driving the current wave of innovation, and why so many organizations are eager to adopt these tools. " +
  "Next we examine the practical challenges: the cost of adoption, the need for reliable data, and the importance of keeping humans in the loop. " +
  "We then turn to the broader social impact, considering both the opportunities for greater productivity and the risks of moving too quickly without adequate safeguards. " +
  "Finally we reflect on what a balanced path forward might look like, one that captures the benefits of new technology while thoughtfully managing its downsides.";

/** 按 videoId 查表返回硬编码字幕，未命中返回 null */
export function getFallbackSubtitle(videoId: string): FallbackEntry | null {
  return FALLBACK_SUBTITLES[videoId] ?? null;
}
