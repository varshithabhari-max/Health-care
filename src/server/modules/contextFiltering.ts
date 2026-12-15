import { Type } from '@google/genai';
import { getGeminiClient, withGeminiRetry } from '../geminiClient.ts';
import type { DetectionCandidate } from './contradictionDetection.ts';
import type {
  ContextFilterResult,
  FindingClassification,
  FindingSeverity,
} from '../types.ts';

export interface ContextFilteredFinding {
  candidate: DetectionCandidate;
  finalClassification: FindingClassification;
  finalConfidence: number;
  finalSeverity: FindingSeverity;
  contextFilter: ContextFilterResult;
  simpleExplanation: string;
  classificationReason: string;
}

const CONTEXT_FILTER_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    contextExplainsDifference: {
      type: Type.BOOLEAN,
      description:
        'True if apparent differences are explained by different age groups, medical conditions, dosages, countries/jurisdictions, time periods, or clinical circumstances.',
    },
    differingDimensions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'Zero or more of: AGE_GROUP, MEDICAL_CONDITION, DOSAGE, COUNTRY_JURISDICTION, TIME_PERIOD, CLINICAL_CIRCUMSTANCE.',
    },
    adjustedClassification: {
      type: Type.STRING,
      description:
        'One of: CONTRADICTION, CONTEXT_DIFFERENCE, NO_CONTRADICTION, INSUFFICIENT_EVIDENCE.',
    },
    severity: {
      type: Type.STRING,
      description: 'One of: HIGH, MEDIUM, LOW, NONE.',
    },
    simpleExplanation: {
      type: Type.STRING,
      description:
        'Plain-language explanation comparing the two statements for a lay reader. Must NOT contain medical diagnosis, clinical advice, or treatment recommendations.',
    },
    reasoning: {
      type: Type.STRING,
      description: 'Concise technical reason explaining how NLI, rules, and context interact.',
    },
  },
  required: [
    'contextExplainsDifference',
    'differingDimensions',
    'adjustedClassification',
    'severity',
    'simpleExplanation',
    'reasoning',
  ],
};

const ALLOWED_DIMENSIONS = new Set([
  'AGE_GROUP',
  'MEDICAL_CONDITION',
  'DOSAGE',
  'COUNTRY_JURISDICTION',
  'TIME_PERIOD',
  'CLINICAL_CIRCUMSTANCE',
]);

function sanitizeClassification(
  raw: string,
  fallback: FindingClassification
): FindingClassification {
  const upper = raw.toUpperCase();
  if (
    upper === 'CONTRADICTION' ||
    upper === 'CONTEXT_DIFFERENCE' ||
    upper === 'NO_CONTRADICTION' ||
    upper === 'INSUFFICIENT_EVIDENCE'
  ) {
    return upper;
  }
  return fallback;
}

function sanitizeSeverity(
  raw: string,
  classification: FindingClassification
): FindingSeverity {
  if (classification === 'NO_CONTRADICTION' || classification === 'INSUFFICIENT_EVIDENCE') {
    return 'NONE';
  }
  const upper = raw.toUpperCase();
  if (upper === 'HIGH' || upper === 'MEDIUM' || upper === 'LOW' || upper === 'NONE') {
    return upper;
  }
  return classification === 'CONTRADICTION' ? 'MEDIUM' : 'LOW';
}

async function filterSingleCandidate(
  candidate: DetectionCandidate
): Promise<ContextFilteredFinding> {
  const { pair, nli, rules, initialClassification, initialConfidence, initialSeverity } = candidate;
  const ai = getGeminiClient();

  const prompt = [
    'Examine these two health-related claims extracted from different documents and determine whether they represent a genuine contradiction or whether contextual differences explain why they differ.',
    '',
    'Check specifically for differing:',
    '1. Age groups (e.g., pediatric vs elderly vs general adult)',
    '2. Medical conditions or comorbidities (e.g., renal impairment, pregnancy, healthy baseline)',
    '3. Dosages or formulations (e.g., maintenance vs acute loading dose)',
    '4. Countries or regulatory jurisdictions (e.g., US FDA vs EU EMA vs WHO)',
    '5. Time periods or guideline update years (e.g., 2016 guideline vs 2024 guideline)',
    '6. Clinical circumstances (e.g., primary prevention vs secondary prevention, inpatient vs outpatient)',
    '',
    'CRITICAL RULE: Do NOT classify two statements as CONTRADICTION when their contexts explain the difference—classify those as CONTEXT_DIFFERENCE instead.',
    'CRITICAL SAFETY RULE: Never provide medical diagnosis, patient-specific advice, or treatment recommendations. Only compare what the texts state.',
    '',
    `Claim A (${pair.claimA.sourceDocument}, p.${pair.claimA.pageNumber}): "${pair.claimA.exactOriginalSentence}"`,
    `Claim A Metadata: subject=${pair.claimA.subject}, dosage=${pair.claimA.numberOrDosage ?? 'none'} ${pair.claimA.unit ?? ''}, population=${pair.claimA.populationOrAgeGroup ?? 'unspecified'}, time=${pair.claimA.timePeriod ?? 'unspecified'}, conditions=${pair.claimA.conditionsOrExceptions ?? 'none'}, negation=${pair.claimA.negationStatus}`,
    '',
    `Claim B (${pair.claimB.sourceDocument}, p.${pair.claimB.pageNumber}): "${pair.claimB.exactOriginalSentence}"`,
    `Claim B Metadata: subject=${pair.claimB.subject}, dosage=${pair.claimB.numberOrDosage ?? 'none'} ${pair.claimB.unit ?? ''}, population=${pair.claimB.populationOrAgeGroup ?? 'unspecified'}, time=${pair.claimB.timePeriod ?? 'unspecified'}, conditions=${pair.claimB.conditionsOrExceptions ?? 'none'}, negation=${pair.claimB.negationStatus}`,
    '',
    `Automated Signals: ${candidate.signalSummary}`,
    `Numeric Rule: ${rules.numeric.note}`,
    `Date Rule: ${rules.date.note}`,
    `Negation Rule: ${rules.negation.note}`,
    `Eligibility Rule: ${rules.eligibility.note}`,
    `NLI Output: ${nli.label} (${nli.rationale})`,
    `Initial Classification: ${initialClassification}`,
  ].join('\n');

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are a scientific document consistency analyst. Distinguish genuine contradictions from contextual differences across age, medical condition, dosage, jurisdiction, time period, and clinical circumstance. Never give medical advice.',
        responseMimeType: 'application/json',
        responseSchema: CONTEXT_FILTER_SCHEMA,
      },
    })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    contextExplainsDifference?: boolean;
    differingDimensions?: string[];
    adjustedClassification?: string;
    severity?: string;
    simpleExplanation?: string;
    reasoning?: string;
  };

  const contextExplains = Boolean(parsed.contextExplainsDifference);
  let finalClassification = sanitizeClassification(
    parsed.adjustedClassification || initialClassification,
    initialClassification
  );

  // Enforce Module 5 invariant: never classify as CONTRADICTION when context explains the difference
  if (contextExplains && finalClassification === 'CONTRADICTION') {
    finalClassification = 'CONTEXT_DIFFERENCE';
  }

  const finalSeverity = sanitizeSeverity(parsed.severity || initialSeverity, finalClassification);
  const dimensions = (parsed.differingDimensions ?? []).filter((d) =>
    ALLOWED_DIMENSIONS.has(d)
  ) as ContextFilterResult['differingDimensions'];

  const adjustedConfidence =
    finalClassification === initialClassification
      ? initialConfidence
      : Number(Math.max(0.45, Math.min(0.92, initialConfidence * 0.95)).toFixed(3));

  const contextFilter: ContextFilterResult = {
    contextExplainsDifference: contextExplains,
    differingDimensions: dimensions,
    adjustedClassification: finalClassification,
    reasoning:
      parsed.reasoning?.trim() ||
      'Evaluated contextual alignment across population, condition, dosage, jurisdiction, and timeframe.',
  };

  const simpleExplanation =
    parsed.simpleExplanation?.trim() ||
    `These two excerpts address ${pair.claimA.healthTopic} and were classified as ${finalClassification.replace(/_/g, ' ').toLowerCase()}.`;

  const classificationReason = `${candidate.signalSummary} | Context filter: ${contextFilter.reasoning}`;

  return {
    candidate,
    finalClassification,
    finalConfidence: adjustedConfidence,
    finalSeverity,
    contextFilter,
    simpleExplanation,
    classificationReason,
  };
}

export async function applyContextFiltering(
  candidates: DetectionCandidate[]
): Promise<ContextFilteredFinding[]> {
  const results: ContextFilteredFinding[] = [];
  const concurrency = 4;

  for (let i = 0; i < candidates.length; i += concurrency) {
    const slice = candidates.slice(i, i + concurrency);
    const batch = await Promise.all(slice.map(filterSingleCandidate));
    results.push(...batch);
  }

  return results;
}
