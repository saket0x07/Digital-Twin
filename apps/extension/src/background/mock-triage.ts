import { MIN_RELEVANCE_SCORE, type DraftResult, type NormalizedSocialItem } from '@digital-twin/shared';

const SIGNAL_KEYWORDS = [
  'ai',
  'agent',
  'llm',
  'rag',
  'pgvector',
  'typescript',
  'python',
  'fastapi',
  'open-source',
  'launch',
  'feedback',
  'hiring',
  'benchmark',
  'architecture',
];

// shortcut: Phase 1 alpha uses keyword-heuristic mock drafts; Step 2.7 connects to FastAPI /api/agent/process-batch
export function scoreAndDraftMock(
  items: readonly NormalizedSocialItem[],
  minScore = MIN_RELEVANCE_SCORE,
): DraftResult[] {
  const results: DraftResult[] = [];
  for (const item of items) {
    const lower = item.text.toLowerCase();
    const hits = SIGNAL_KEYWORDS.filter((kw) => lower.includes(kw)).length;
    const score = item.isDM ? 9 : Math.min(10, 5 + hits * 2);
    if (score < minScore) continue;

    const summaryBullets: [string, string] | null =
      item.text.length > 140
        ? [
            `Core topic from ${item.author}: ${item.text.slice(0, 72).trim()}...`,
            item.media.length > 0 ? 'Includes visual/chart context worth inspecting.' : 'Actionable technical discussion.',
          ]
        : null;

    const draftText = item.isDM
      ? `Thanks for reaching out, ${item.author.split(' ')[0]} — happy to dig into this. What timeline or scope are you aiming for?`
      : `Solid direction on this, ${item.author.split(' ')[0]}. Curious what bottleneck showed up first in production?`;

    results.push({
      itemId: item.id,
      platform: item.platform,
      score,
      summaryBullets,
      draftText,
      confidence: score,
    });
  }
  return results;
}
