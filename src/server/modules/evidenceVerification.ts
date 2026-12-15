import { normalizeWhitespace } from './ingestion.ts';
import type { ContextFilteredFinding } from './contextFiltering.ts';
import type {
  IngestedDocument,
  VerifiedFinding,
} from '../types.ts';

export interface VerificationOutcome {
  verifiedFindings: VerifiedFinding[];
  rejectedFindings: Array<{
    findingId: string;
    reason: string;
    sourceDocumentA: string;
    sourceDocumentB: string;
  }>;
}

function verifyQuoteInDocument(
  documentsByName: Map<string, IngestedDocument>,
  sourceDocument: string,
  pageNumber: number,
  quote: string
): { valid: boolean; reason: string } {
  const doc = documentsByName.get(sourceDocument);
  if (!doc) {
    return {
      valid: false,
      reason: `Source document "${sourceDocument}" not found in ingested corpus.`,
    };
  }

  const page = doc.pages.find((p) => p.pageNumber === pageNumber);
  if (!page) {
    return {
      valid: false,
      reason: `Page ${pageNumber} does not exist in "${sourceDocument}".`,
    };
  }

  const normalizedQuote = normalizeWhitespace(quote);
  if (!normalizedQuote) {
    return {
      valid: false,
      reason: `Empty quotation for "${sourceDocument}" page ${pageNumber}.`,
    };
  }

  if (page.normalizedText.includes(normalizedQuote)) {
    return {
      valid: true,
      reason: `Exact quotation verified on page ${pageNumber} of "${sourceDocument}".`,
    };
  }

  return {
    valid: false,
    reason: `Quotation does not exactly match extracted text on page ${pageNumber} of "${sourceDocument}".`,
  };
}

export function verifyFindingsAgainstSource(
  filteredFindings: ContextFilteredFinding[],
  documents: IngestedDocument[]
): VerificationOutcome {
  const docsByName = new Map<string, IngestedDocument>();
  for (const doc of documents) {
    docsByName.set(doc.sourceDocument, doc);
  }

  const verifiedFindings: VerifiedFinding[] = [];
  const rejectedFindings: VerificationOutcome['rejectedFindings'] = [];

  filteredFindings.forEach((item, index) => {
    const findingId = `FND-${String(index + 1).padStart(3, '0')}`;
    const { claimA, claimB, cosineSimilarity } = item.candidate.pair;

    const checkA = verifyQuoteInDocument(
      docsByName,
      claimA.sourceDocument,
      claimA.pageNumber,
      claimA.exactOriginalSentence
    );
    const checkB = verifyQuoteInDocument(
      docsByName,
      claimB.sourceDocument,
      claimB.pageNumber,
      claimB.exactOriginalSentence
    );

    if (!checkA.valid || !checkB.valid) {
      const reasons = [
        !checkA.valid ? `Statement A: ${checkA.reason}` : null,
        !checkB.valid ? `Statement B: ${checkB.reason}` : null,
      ]
        .filter(Boolean)
        .join(' ');

      rejectedFindings.push({
        findingId,
        reason: reasons,
        sourceDocumentA: claimA.sourceDocument,
        sourceDocumentB: claimB.sourceDocument,
      });
      return;
    }

    verifiedFindings.push({
      findingId,
      statementA: {
        claimId: claimA.claimId,
        exactStatement: claimA.exactOriginalSentence,
        sourceDocument: claimA.sourceDocument,
        pageNumber: claimA.pageNumber,
        sentenceIndex: claimA.sentenceIndex,
        healthTopic: claimA.healthTopic,
        subject: claimA.subject,
        numberOrDosage: claimA.numberOrDosage,
        unit: claimA.unit,
        populationOrAgeGroup: claimA.populationOrAgeGroup,
        timePeriod: claimA.timePeriod,
        conditionsOrExceptions: claimA.conditionsOrExceptions,
        negationStatus: claimA.negationStatus,
      },
      statementB: {
        claimId: claimB.claimId,
        exactStatement: claimB.exactOriginalSentence,
        sourceDocument: claimB.sourceDocument,
        pageNumber: claimB.pageNumber,
        sentenceIndex: claimB.sentenceIndex,
        healthTopic: claimB.healthTopic,
        subject: claimB.subject,
        numberOrDosage: claimB.numberOrDosage,
        unit: claimB.unit,
        populationOrAgeGroup: claimB.populationOrAgeGroup,
        timePeriod: claimB.timePeriod,
        conditionsOrExceptions: claimB.conditionsOrExceptions,
        negationStatus: claimB.negationStatus,
      },
      classification: item.finalClassification,
      confidenceScore: item.finalConfidence,
      severity: item.finalSeverity,
      simpleExplanation: item.simpleExplanation,
      classificationReason: item.classificationReason,
      evidenceVerificationStatus: 'VERIFIED',
      verificationNotes: `${checkA.reason} ${checkB.reason}`,
      signals: {
        semanticSimilarity: cosineSimilarity,
        nli: item.candidate.nli,
        rules: item.candidate.rules,
        contextFilter: item.contextFilter,
      },
    });
  });

  // Sort findings: CONTRADICTION first (HIGH -> MEDIUM -> LOW), then CONTEXT_DIFFERENCE, then others
  const orderRank: Record<string, number> = {
    CONTRADICTION: 0,
    CONTEXT_DIFFERENCE: 1,
    INSUFFICIENT_EVIDENCE: 2,
    NO_CONTRADICTION: 3,
  };
  const sevRank: Record<string, number> = {
    HIGH: 0,
    MEDIUM: 1,
    LOW: 2,
    NONE: 3,
  };

  verifiedFindings.sort((a, b) => {
    const cDiff = (orderRank[a.classification] ?? 9) - (orderRank[b.classification] ?? 9);
    if (cDiff !== 0) return cDiff;
    const sDiff = (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9);
    if (sDiff !== 0) return sDiff;
    return b.confidenceScore - a.confidenceScore;
  });

  return {
    verifiedFindings,
    rejectedFindings,
  };
}
