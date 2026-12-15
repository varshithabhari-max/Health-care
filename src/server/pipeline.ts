import crypto from 'node:crypto';
import { extractClaimsFromDocuments } from './modules/claimExtraction.ts';
import { matchSemanticClaimPairs } from './modules/semanticMatching.ts';
import { detectContradictionsForPairs } from './modules/contradictionDetection.ts';
import { applyContextFiltering } from './modules/contextFiltering.ts';
import { verifyFindingsAgainstSource } from './modules/evidenceVerification.ts';
import type {
  AnalysisResponse,
  FindingClassification,
  IngestedDocument,
} from './types.ts';

export async function runHealthVerityPipeline(
  ingestedDocuments: IngestedDocument[]
): Promise<AnalysisResponse> {
  const analysisId = `ANL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const createdAt = new Date().toISOString();

  const usableDocs = ingestedDocuments.filter((d) => d.status === 'OK');

  // Module 2: Structured Claim Extraction
  const claims = usableDocs.length >= 2 ? await extractClaimsFromDocuments(usableDocs) : [];

  // Module 3: Semantic Matching (cross-document pairs only)
  const { pairs, unrelatedPairsSkipped } =
    claims.length >= 2
      ? await matchSemanticClaimPairs(claims)
      : { pairs: [], unrelatedPairsSkipped: 0 };

  // Module 4: Contradiction Detection (NLI + numeric + date + negation + eligibility rules)
  const detectionCandidates =
    pairs.length > 0 ? await detectContradictionsForPairs(pairs) : [];

  // Module 5: Contextual Filtering (age, condition, dosage, country, time period, clinical circumstance)
  const contextFiltered =
    detectionCandidates.length > 0
      ? await applyContextFiltering(detectionCandidates)
      : [];

  // Module 6: Strict Evidence Verification (reject unverified quotations)
  const { verifiedFindings, rejectedFindings } = verifyFindingsAgainstSource(
    contextFiltered,
    usableDocs
  );

  const countsByClassification: Record<FindingClassification, number> = {
    CONTRADICTION: 0,
    CONTEXT_DIFFERENCE: 0,
    NO_CONTRADICTION: 0,
    INSUFFICIENT_EVIDENCE: 0,
  };

  for (const finding of verifiedFindings) {
    countsByClassification[finding.classification] += 1;
  }

  return {
    analysisId,
    createdAt,
    methodologyNotice: {
      disclaimer:
        'HealthVerity compares textual consistency across user-supplied documents. It does not provide medical diagnosis, clinical advice, or treatment recommendations.',
      confidenceDefinition:
        'Each confidenceScore (0.0 to 1.0) reflects the model and rule-engine certainty about textual classification—NOT the probability that a medical claim is scientifically true or false.',
      validationStatus:
        'This pipeline has not undergone formal clinical or scientific validation without empirical benchmark evaluation; model confidence is distinct from evaluation accuracy.',
    },
    ingestionSummary: ingestedDocuments.map((d) => ({
      documentId: d.documentId,
      sourceDocument: d.sourceDocument,
      sourceType: d.sourceType,
      sourceUrl: d.sourceUrl,
      status: d.status,
      errorMessage: d.errorMessage,
      pageCount: d.pageCount,
      totalSentences: d.totalSentences,
      extractionEngine: d.extractionEngine,
    })),
    pipelineStats: {
      documentsSubmitted: ingestedDocuments.length,
      documentsProcessed: usableDocs.length,
      claimsExtracted: claims.length,
      candidatePairsEvaluated: pairs.length,
      unrelatedPairsSkipped,
      verifiedFindingsCount: verifiedFindings.length,
      rejectedUnverifiedCount: rejectedFindings.length,
      countsByClassification,
    },
    claims,
    findings: verifiedFindings,
    rejectedFindings,
  };
}
