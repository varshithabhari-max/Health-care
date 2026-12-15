import { getGeminiClient, withGeminiRetry } from '../geminiClient.ts';
import type {
  ClaimWithEmbedding,
  ExtractedClaim,
  SemanticPair,
} from '../types.ts';

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function tokenizeTopic(text: string): Set<string> {
  const stopWords = new Set([
    'the',
    'and',
    'for',
    'with',
    'that',
    'from',
    'this',
    'are',
    'was',
    'were',
    'have',
    'has',
    'health',
    'claim',
    'use',
    'usage',
    'treatment',
    'patients',
  ]);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !stopWords.has(t))
  );
}

function computeTopicOverlap(claimA: ExtractedClaim, claimB: ExtractedClaim): number {
  const tokensA = tokenizeTopic(`${claimA.healthTopic} ${claimA.subject}`);
  const tokensB = tokenizeTopic(`${claimB.healthTopic} ${claimB.subject}`);
  if (tokensA.size === 0 || tokensB.size === 0) {
    return 0;
  }
  const intersection = [...tokensA].filter((t) => tokensB.has(t));
  const unionSize = new Set([...tokensA, ...tokensB]).size;
  return unionSize > 0 ? intersection.length / unionSize : 0;
}

async function fetchPythonEmbeddings(texts: string[]): Promise<number[][] | null> {
  const pythonServiceUrl = process.env.PYTHON_NLI_SERVICE_URL?.trim();
  if (!pythonServiceUrl) {
    return null;
  }
  try {
    const res = await fetch(`${pythonServiceUrl.replace(/\/$/, '')}/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embeddings?: number[][] };
    if (!Array.isArray(data.embeddings) || data.embeddings.length !== texts.length) {
      return null;
    }
    return data.embeddings;
  } catch {
    return null;
  }
}

export async function generateClaimEmbeddings(
  claims: ExtractedClaim[]
): Promise<ClaimWithEmbedding[]> {
  if (claims.length === 0) {
    return [];
  }

  const texts = claims.map(
    (c) => `${c.healthTopic} | ${c.subject}: ${c.exactOriginalSentence}`
  );

  // Prefer SentenceTransformers Python microservice when configured, otherwise use Gemini Embeddings
  const pyEmbeddings = await fetchPythonEmbeddings(texts);
  if (pyEmbeddings) {
    return claims.map((c, idx) => ({
      ...c,
      embedding: pyEmbeddings[idx],
    }));
  }

  const ai = getGeminiClient();
  const embeddings: number[][] = [];
  const batchSize = 20;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const result = await withGeminiRetry(() =>
      ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: batch.map((text) => ({
          role: 'user',
          parts: [{ text }],
        })),
      })
    );

    const vectors = result.embeddings ?? [];
    for (let j = 0; j < batch.length; j++) {
      embeddings.push(vectors[j]?.values ?? []);
    }
  }

  return claims.map((c, idx) => ({
    ...c,
    embedding: embeddings[idx] ?? [],
  }));
}

export async function matchSemanticClaimPairs(
  claims: ExtractedClaim[],
  options?: {
    minCosineSimilarity?: number;
    maxPairs?: number;
  }
): Promise<{
  pairs: SemanticPair[];
  unrelatedPairsSkipped: number;
}> {
  if (claims.length < 2) {
    return { pairs: [], unrelatedPairsSkipped: 0 };
  }

  const minCosine = options?.minCosineSimilarity ?? 0.78;
  const maxPairs = options?.maxPairs ?? 24;
  const embedded = await generateClaimEmbeddings(claims);

  const candidates: SemanticPair[] = [];
  let totalCrossDocPairs = 0;

  for (let i = 0; i < embedded.length; i++) {
    for (let j = i + 1; j < embedded.length; j++) {
      const a = embedded[i];
      const b = embedded[j];

      // Compare claims across different documents only
      if (a.sourceDocument === b.sourceDocument) {
        continue;
      }

      totalCrossDocPairs += 1;
      const cos = cosineSimilarity(a.embedding, b.embedding);
      const topicOverlap = computeTopicOverlap(a, b);
      const combined = 0.75 * cos + 0.25 * topicOverlap;

      // Filter out unrelated pairs
      if (cos >= minCosine || (cos >= 0.70 && topicOverlap >= 0.18)) {
        candidates.push({
          pairId: `PAIR-${String(candidates.length + 1).padStart(3, '0')}`,
          claimA: stripEmbedding(a),
          claimB: stripEmbedding(b),
          cosineSimilarity: Number(cos.toFixed(4)),
          topicOverlapScore: Number(topicOverlap.toFixed(4)),
          combinedRelevanceScore: Number(combined.toFixed(4)),
        });
      }
    }
  }

  candidates.sort((a, b) => b.combinedRelevanceScore - a.combinedRelevanceScore);
  const selected = candidates.slice(0, maxPairs);
  const unrelatedPairsSkipped = Math.max(0, totalCrossDocPairs - selected.length);

  return {
    pairs: selected,
    unrelatedPairsSkipped,
  };
}

function stripEmbedding(claim: ClaimWithEmbedding): ExtractedClaim {
  const { embedding: _ignored, ...rest } = claim;
  return rest;
}
