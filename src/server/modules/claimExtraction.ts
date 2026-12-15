import { Type } from '@google/genai';
import { getGeminiClient, withGeminiRetry } from '../geminiClient.ts';
import { normalizeWhitespace } from './ingestion.ts';
import type {
  ExtractedClaim,
  IngestedDocument,
  NegationStatus,
  SentenceRecord,
} from '../types.ts';

interface RawGeminiClaim {
  sentenceIndex: number;
  exactOriginalSentence: string;
  subject: string;
  healthTopic: string;
  predicateOrAction: string;
  object: string;
  numberOrDosage: string | null;
  unit: string | null;
  populationOrAgeGroup: string | null;
  timePeriod: string | null;
  conditionsOrExceptions: string | null;
  negationStatus: NegationStatus;
  confidence: number;
}

const CLAIM_EXTRACTION_SCHEMA = {
  type: Type.ARRAY,
  description: 'List of structured health claims extracted verbatim from the numbered sentences.',
  items: {
    type: Type.OBJECT,
    properties: {
      sentenceIndex: {
        type: Type.INTEGER,
        description: 'The exact integer index [S#] of the sentence from the input.',
      },
      exactOriginalSentence: {
        type: Type.STRING,
        description: 'Exact verbatim copy of the original sentence without paraphrasing.',
      },
      subject: {
        type: Type.STRING,
        description: 'Primary clinical entity, intervention, substance, or guideline subject.',
      },
      healthTopic: {
        type: Type.STRING,
        description: 'Normalized health topic (e.g., "acetaminophen maximum daily dosage", "aspirin primary prevention").',
      },
      predicateOrAction: {
        type: Type.STRING,
        description: 'Action, recommendation, effect, or threshold stated.',
      },
      object: {
        type: Type.STRING,
        description: 'Target outcome, value, risk, or clinical action.',
      },
      numberOrDosage: {
        type: Type.STRING,
        nullable: true,
        description: 'Explicit numeric value, range, or dosage if present; otherwise null.',
      },
      unit: {
        type: Type.STRING,
        nullable: true,
        description: 'Measurement unit (e.g., mg, g, mmHg, years, %) if present; otherwise null.',
      },
      populationOrAgeGroup: {
        type: Type.STRING,
        nullable: true,
        description: 'Target population, age group, or patient subgroup if stated; otherwise null.',
      },
      timePeriod: {
        type: Type.STRING,
        nullable: true,
        description: 'Duration, frequency, or publication/guideline year if stated; otherwise null.',
      },
      conditionsOrExceptions: {
        type: Type.STRING,
        nullable: true,
        description: 'Clinical exceptions, contraindications, or qualifying conditions if stated; otherwise null.',
      },
      negationStatus: {
        type: Type.STRING,
        description: 'One of AFFIRMATIVE, NEGATED, or CONDITIONAL.',
      },
      confidence: {
        type: Type.NUMBER,
        description: 'Extraction model confidence between 0.0 and 1.0 (not probability of medical truth).',
      },
    },
    required: [
      'sentenceIndex',
      'exactOriginalSentence',
      'subject',
      'healthTopic',
      'predicateOrAction',
      'object',
      'negationStatus',
      'confidence',
    ],
  },
};

function resolveVerbatimSentence(
  candidate: RawGeminiClaim,
  pageSentences: SentenceRecord[],
  pageNormalizedText: string
): { sentence: string; sentenceIndex: number } | null {
  const indexed = pageSentences.find((s) => s.sentenceIndex === candidate.sentenceIndex);
  if (indexed) {
    // If Gemini returned the exact sentence (or minor whitespace difference), return the exact extracted text
    const normCandidate = normalizeWhitespace(candidate.exactOriginalSentence);
    const normIndexed = normalizeWhitespace(indexed.text);
    if (normIndexed === normCandidate || normIndexed.includes(normCandidate)) {
      return {
        sentence: normCandidate.length >= 12 && normIndexed.includes(normCandidate) ? normCandidate : indexed.text,
        sentenceIndex: indexed.sentenceIndex,
      };
    }
  }

  // Fallback: locate exact substring in any sentence of the page
  const normCandidate = normalizeWhitespace(candidate.exactOriginalSentence);
  if (normCandidate.length >= 12 && pageNormalizedText.includes(normCandidate)) {
    const matched = pageSentences.find((s) =>
      normalizeWhitespace(s.text).includes(normCandidate)
    );
    return {
      sentence: normCandidate,
      sentenceIndex: matched ? matched.sentenceIndex : candidate.sentenceIndex,
    };
  }

  // If sentenceIndex exists, bind strictly to extracted sentence text rather than trusting unverified text
  if (indexed) {
    return {
      sentence: indexed.text,
      sentenceIndex: indexed.sentenceIndex,
    };
  }

  return null;
}

function normalizeNegationStatus(raw: string): NegationStatus {
  const upper = raw.toUpperCase();
  if (upper === 'NEGATED') return 'NEGATED';
  if (upper === 'CONDITIONAL') return 'CONDITIONAL';
  return 'AFFIRMATIVE';
}

export async function extractClaimsFromDocuments(
  documents: IngestedDocument[]
): Promise<ExtractedClaim[]> {
  const ai = getGeminiClient();
  const allClaims: ExtractedClaim[] = [];
  let claimCounter = 1;

  for (const doc of documents) {
    if (doc.status !== 'OK' || doc.pages.length === 0) {
      continue;
    }

    // Batch sentences per page (up to 40 sentences per Gemini call) to preserve page numbers accurately
    for (const page of doc.pages) {
      if (page.sentences.length === 0) {
        continue;
      }

      const chunkSize = 40;
      for (let start = 0; start < page.sentences.length; start += chunkSize) {
        const sentenceSlice = page.sentences.slice(start, start + chunkSize);
        const numberedPromptBlock = sentenceSlice
          .map((s) => `[S${s.sentenceIndex}] ${s.text}`)
          .join('\n');

        const prompt = [
          `Source Document: ${doc.sourceDocument}`,
          `Page Number: ${page.pageNumber}`,
          '',
          'Extract every substantive health, clinical, dosage, eligibility, risk, efficacy, or guideline claim from the numbered sentences below.',
          'Rules:',
          '1. Copy exactOriginalSentence verbatim from the numbered sentence—never paraphrase or invent text.',
          '2. Skip purely navigational boilerplate or headers with no factual or normative health claim.',
          '3. Keep healthTopic concise and normalized so related claims across documents can be matched (e.g. "vitamin d supplementation dosage", "aspirin primary cardiovascular prevention").',
          '4. Confidence is strictly your extraction certainty (0.0-1.0), NOT medical validity.',
          '',
          'Numbered Sentences:',
          numberedPromptBlock,
        ].join('\n');

        const response = await withGeminiRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              systemInstruction:
                'You are a precision biomedical information extraction engine. Extract only claims explicitly stated in the provided sentences. Never invent words, numbers, or quotations.',
              responseMimeType: 'application/json',
              responseSchema: CLAIM_EXTRACTION_SCHEMA,
            },
          })
        );

        const rawJson = (response.text ?? '[]').trim();
        let parsed: RawGeminiClaim[] = [];
        try {
          parsed = JSON.parse(rawJson) as RawGeminiClaim[];
        } catch {
          parsed = [];
        }

        if (!Array.isArray(parsed)) {
          continue;
        }

        for (const item of parsed) {
          const verified = resolveVerbatimSentence(
            item,
            sentenceSlice,
            page.normalizedText
          );
          if (!verified) {
            continue;
          }

          const claimId = `CLM-${String(claimCounter++).padStart(3, '0')}`;
          const clampedConf = Math.max(
            0,
            Math.min(1, Number.isFinite(item.confidence) ? item.confidence : 0.75)
          );

          allClaims.push({
            claimId,
            exactOriginalSentence: verified.sentence,
            subject: item.subject?.trim() || 'Unspecified subject',
            healthTopic: item.healthTopic?.trim() || 'General health claim',
            predicateOrAction: item.predicateOrAction?.trim() || 'states',
            object: item.object?.trim() || verified.sentence,
            numberOrDosage: item.numberOrDosage ?? null,
            unit: item.unit ?? null,
            populationOrAgeGroup: item.populationOrAgeGroup ?? null,
            timePeriod: item.timePeriod ?? null,
            conditionsOrExceptions: item.conditionsOrExceptions ?? null,
            negationStatus: normalizeNegationStatus(item.negationStatus || 'AFFIRMATIVE'),
            sourceDocument: doc.sourceDocument,
            pageNumber: page.pageNumber,
            sentenceIndex: verified.sentenceIndex,
            confidence: Number(clampedConf.toFixed(3)),
          });
        }
      }
    }
  }

  return allClaims;
}
