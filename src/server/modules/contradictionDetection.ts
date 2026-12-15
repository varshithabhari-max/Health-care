import { Type } from '@google/genai';
import { getGeminiClient, withGeminiRetry } from '../geminiClient.ts';
import { evaluateDeterministicRules } from './rulesEngine.ts';
import type {
  FindingClassification,
  FindingSeverity,
  NliEvaluation,
  NliLabel,
  RuleSignals,
  SemanticPair,
} from '../types.ts';

export interface DetectionCandidate {
  pair: SemanticPair;
  nli: NliEvaluation;
  rules: RuleSignals;
  initialClassification: FindingClassification;
  initialConfidence: number;
  initialSeverity: FindingSeverity;
  signalSummary: string;
}

const NLI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    label: {
      type: Type.STRING,
      description: 'Must be ENTAILMENT, CONTRADICTION, or NEUTRAL.',
    },
    entailmentProb: {
      type: Type.NUMBER,
      description: 'Probability 0.0 to 1.0 that the statements entail/agree.',
    },
    contradictionProb: {
      type: Type.NUMBER,
      description: 'Probability 0.0 to 1.0 that the statements contradict.',
    },
    neutralProb: {
      type: Type.NUMBER,
      description: 'Probability 0.0 to 1.0 that the statements are unrelated or neutral.',
    },
    rationale: {
      type: Type.STRING,
      description: 'Brief factual explanation of the textual NLI relationship without medical advice.',
    },
  },
  required: [
    'label',
    'entailmentProb',
    'contradictionProb',
    'neutralProb',
    'rationale',
  ],
};

async function fetchPythonNli(
  premise: string,
  hypothesis: string
): Promise<NliEvaluation | null> {
  const pythonServiceUrl = process.env.PYTHON_NLI_SERVICE_URL?.trim();
  if (!pythonServiceUrl) {
    return null;
  }

  try {
    const res = await fetch(`${pythonServiceUrl.replace(/\/$/, '')}/nli`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ premise, hypothesis }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      label?: string;
      probabilities?: {
        entailment?: number;
        contradiction?: number;
        neutral?: number;
      };
      rationale?: string;
    };

    const rawLabel = (data.label || 'NEUTRAL').toUpperCase();
    const label: NliLabel =
      rawLabel === 'CONTRADICTION' || rawLabel === 'ENTAILMENT'
        ? rawLabel
        : 'NEUTRAL';

    return {
      label,
      probabilities: {
        entailment: Number((data.probabilities?.entailment ?? 0).toFixed(3)),
        contradiction: Number((data.probabilities?.contradiction ?? 0).toFixed(3)),
        neutral: Number((data.probabilities?.neutral ?? 1).toFixed(3)),
      },
      rationale: data.rationale || 'Classified by Python cross-encoder NLI service.',
      engine: 'python-nli',
    };
  } catch {
    return null;
  }
}

async function runGeminiNli(
  premise: string,
  hypothesis: string
): Promise<NliEvaluation> {
  const ai = getGeminiClient();

  const prompt = [
    'Perform Natural Language Inference (NLI) between Statement A (Premise) and Statement B (Hypothesis).',
    'Do NOT give medical advice or diagnose. Classify purely based on logical/factual compatibility of the two statements:',
    '- ENTAILMENT: Both statements express consistent or mutually supportive assertions.',
    '- CONTRADICTION: Both statements make incompatible assertions about the same subject/action/threshold.',
    '- NEUTRAL: Statements discuss related topics without directly contradicting or entailing one another, or lack sufficient detail.',
    '',
    `Statement A: "${premise}"`,
    `Statement B: "${hypothesis}"`,
  ].join('\n');

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are a strict Natural Language Inference classifier. Return calibrated probabilities summing approximately to 1.0.',
        responseMimeType: 'application/json',
        responseSchema: NLI_SCHEMA,
      },
    })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    label?: string;
    entailmentProb?: number;
    contradictionProb?: number;
    neutralProb?: number;
    rationale?: string;
  };

  const upper = (parsed.label || 'NEUTRAL').toUpperCase();
  const label: NliLabel =
    upper === 'CONTRADICTION' || upper === 'ENTAILMENT' ? upper : 'NEUTRAL';

  const e = Math.max(0, parsed.entailmentProb ?? 0);
  const c = Math.max(0, parsed.contradictionProb ?? 0);
  const n = Math.max(0, parsed.neutralProb ?? 0);
  const sum = e + c + n || 1;

  return {
    label,
    probabilities: {
      entailment: Number((e / sum).toFixed(3)),
      contradiction: Number((c / sum).toFixed(3)),
      neutral: Number((n / sum).toFixed(3)),
    },
    rationale: parsed.rationale?.trim() || 'Classified via Gemini structured NLI.',
    engine: 'gemini-nli',
  };
}

function fuseSignals(
  pair: SemanticPair,
  nli: NliEvaluation,
  rules: RuleSignals
): {
  classification: FindingClassification;
  confidence: number;
  severity: FindingSeverity;
  signalSummary: string;
} {
  const activeSignals: string[] = [];
  activeSignals.push(
    `NLI=${nli.label} (C:${nli.probabilities.contradiction}, E:${nli.probabilities.entailment}, N:${nli.probabilities.neutral})`
  );

  if (rules.numeric.conflictDetected) {
    activeSignals.push(`Numeric conflict (${rules.numeric.valueA} vs ${rules.numeric.valueB})`);
  }
  if (rules.negation.polarityConflict) {
    activeSignals.push('Negation/polarity opposition');
  }
  if (rules.date.temporalShiftDetected) {
    activeSignals.push(`Temporal difference (${rules.date.datesA.join(',')} vs ${rules.date.datesB.join(',')})`);
  }
  if (rules.eligibility.populationDivergence) {
    activeSignals.push('Population/eligibility scope divergence');
  }

  let classification: FindingClassification = 'NO_CONTRADICTION';
  let confidence = 0.5;
  let severity: FindingSeverity = 'NONE';

  const strongConflictSignals =
    (nli.label === 'CONTRADICTION' ? 1 : 0) +
    (rules.numeric.conflictDetected ? 1 : 0) +
    (rules.negation.polarityConflict ? 1 : 0);

  if (nli.label === 'CONTRADICTION' || rules.numeric.conflictDetected || rules.negation.polarityConflict) {
    // Check if rules already indicate purely population/time scope shift without true NLI contradiction
    if (
      nli.label !== 'CONTRADICTION' &&
      (rules.eligibility.populationDivergence || rules.date.temporalShiftDetected) &&
      !rules.negation.polarityConflict
    ) {
      classification = 'CONTEXT_DIFFERENCE';
      confidence = Math.min(0.88, 0.55 + 0.15 * pair.cosineSimilarity);
      severity = 'LOW';
    } else if (strongConflictSignals >= 1) {
      classification = 'CONTRADICTION';
      confidence = Math.min(
        0.96,
        0.45 * nli.probabilities.contradiction +
          0.25 * pair.cosineSimilarity +
          (rules.numeric.conflictDetected ? 0.15 : 0) +
          (rules.negation.polarityConflict ? 0.15 : 0)
      );
      severity = strongConflictSignals >= 2 || nli.probabilities.contradiction >= 0.8 ? 'HIGH' : 'MEDIUM';
    }
  } else if (nli.label === 'ENTAILMENT') {
    classification = 'NO_CONTRADICTION';
    confidence = Math.min(0.95, 0.6 * nli.probabilities.entailment + 0.3 * pair.cosineSimilarity);
    severity = 'NONE';
  } else {
    // NEUTRAL
    if (rules.eligibility.populationDivergence || rules.date.temporalShiftDetected) {
      classification = 'CONTEXT_DIFFERENCE';
      confidence = 0.6;
      severity = 'LOW';
    } else {
      classification = 'INSUFFICIENT_EVIDENCE';
      confidence = Math.min(0.85, 0.5 * nli.probabilities.neutral + 0.3 * pair.cosineSimilarity);
      severity = 'NONE';
    }
  }

  return {
    classification,
    confidence: Number(Math.max(0.05, Math.min(0.99, confidence)).toFixed(3)),
    severity,
    signalSummary: activeSignals.join(' | '),
  };
}

export async function detectContradictionsForPairs(
  pairs: SemanticPair[]
): Promise<DetectionCandidate[]> {
  const results: DetectionCandidate[] = [];
  const concurrency = 4;

  for (let i = 0; i < pairs.length; i += concurrency) {
    const slice = pairs.slice(i, i + concurrency);
    const batch = await Promise.all(
      slice.map(async (pair) => {
        const rules = evaluateDeterministicRules(pair.claimA, pair.claimB);
        const pyNli = await fetchPythonNli(
          pair.claimA.exactOriginalSentence,
          pair.claimB.exactOriginalSentence
        );
        const nli =
          pyNli ??
          (await runGeminiNli(
            pair.claimA.exactOriginalSentence,
            pair.claimB.exactOriginalSentence
          ));

        const fused = fuseSignals(pair, nli, rules);

        return {
          pair,
          nli,
          rules,
          initialClassification: fused.classification,
          initialConfidence: fused.confidence,
          initialSeverity: fused.severity,
          signalSummary: fused.signalSummary,
        };
      })
    );
    results.push(...batch);
  }

  return results;
}
