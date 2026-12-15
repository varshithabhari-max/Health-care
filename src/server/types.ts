export type DocumentSourceType = 'pdf' | 'txt' | 'url';

export type IngestionStatus =
  | 'OK'
  | 'EMPTY'
  | 'SCANNED_OR_IMAGE_ONLY'
  | 'CORRUPTED'
  | 'FETCH_ERROR';

export interface SentenceRecord {
  sentenceId: string;
  sentenceIndex: number;
  pageNumber: number;
  startOffset: number;
  endOffset: number;
  text: string;
}

export interface PageContent {
  pageNumber: number;
  rawText: string;
  normalizedText: string;
  sentences: SentenceRecord[];
}

export interface IngestedDocument {
  documentId: string;
  sourceDocument: string;
  sourceType: DocumentSourceType;
  sourceUrl?: string;
  status: IngestionStatus;
  errorMessage?: string;
  pageCount: number;
  totalCharacters: number;
  totalSentences: number;
  pages: PageContent[];
  extractionEngine: 'pymupdf' | 'pdfjs' | 'text' | 'html-cheerio';
}

export type NegationStatus = 'AFFIRMATIVE' | 'NEGATED' | 'CONDITIONAL';

export interface ExtractedClaim {
  claimId: string;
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
  sourceDocument: string;
  pageNumber: number;
  sentenceIndex: number;
  confidence: number;
}

export interface ClaimWithEmbedding extends ExtractedClaim {
  embedding: number[];
}

export interface SemanticPair {
  pairId: string;
  claimA: ExtractedClaim;
  claimB: ExtractedClaim;
  cosineSimilarity: number;
  topicOverlapScore: number;
  combinedRelevanceScore: number;
}

export type NliLabel = 'ENTAILMENT' | 'CONTRADICTION' | 'NEUTRAL';

export interface NumericComparisonResult {
  comparable: boolean;
  conflictDetected: boolean;
  valueA: string | null;
  valueB: string | null;
  normalizedA: string | null;
  normalizedB: string | null;
  note: string;
}

export interface DateComparisonResult {
  comparable: boolean;
  temporalShiftDetected: boolean;
  datesA: string[];
  datesB: string[];
  note: string;
}

export interface NegationComparisonResult {
  polarityConflict: boolean;
  statusA: NegationStatus;
  statusB: NegationStatus;
  cuesA: string[];
  cuesB: string[];
  note: string;
}

export interface EligibilityComparisonResult {
  populationDivergence: boolean;
  populationA: string | null;
  populationB: string | null;
  conditionsA: string | null;
  conditionsB: string | null;
  note: string;
}

export interface RuleSignals {
  numeric: NumericComparisonResult;
  date: DateComparisonResult;
  negation: NegationComparisonResult;
  eligibility: EligibilityComparisonResult;
}

export interface NliEvaluation {
  label: NliLabel;
  probabilities: {
    entailment: number;
    contradiction: number;
    neutral: number;
  };
  rationale: string;
  engine: 'python-nli' | 'gemini-nli';
}

export type FindingClassification =
  | 'CONTRADICTION'
  | 'CONTEXT_DIFFERENCE'
  | 'NO_CONTRADICTION'
  | 'INSUFFICIENT_EVIDENCE';

export type FindingSeverity = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';

export type EvidenceVerificationStatus = 'VERIFIED' | 'REJECTED';

export interface ContextFilterResult {
  contextExplainsDifference: boolean;
  differingDimensions: Array<
    | 'AGE_GROUP'
    | 'MEDICAL_CONDITION'
    | 'DOSAGE'
    | 'COUNTRY_JURISDICTION'
    | 'TIME_PERIOD'
    | 'CLINICAL_CIRCUMSTANCE'
  >;
  adjustedClassification: FindingClassification;
  reasoning: string;
}

export interface StatementEvidence {
  claimId: string;
  exactStatement: string;
  sourceDocument: string;
  pageNumber: number;
  sentenceIndex: number;
  healthTopic: string;
  subject: string;
  numberOrDosage: string | null;
  unit: string | null;
  populationOrAgeGroup: string | null;
  timePeriod: string | null;
  conditionsOrExceptions: string | null;
  negationStatus: NegationStatus;
}

export interface VerifiedFinding {
  findingId: string;
  statementA: StatementEvidence;
  statementB: StatementEvidence;
  classification: FindingClassification;
  confidenceScore: number;
  severity: FindingSeverity;
  simpleExplanation: string;
  classificationReason: string;
  evidenceVerificationStatus: EvidenceVerificationStatus;
  verificationNotes: string;
  signals: {
    semanticSimilarity: number;
    nli: NliEvaluation;
    rules: RuleSignals;
    contextFilter: ContextFilterResult | null;
  };
}

export interface AnalysisResponse {
  analysisId: string;
  createdAt: string;
  methodologyNotice: {
    disclaimer: string;
    confidenceDefinition: string;
    validationStatus: string;
  };
  ingestionSummary: Array<{
    documentId: string;
    sourceDocument: string;
    sourceType: DocumentSourceType;
    sourceUrl?: string;
    status: IngestionStatus;
    errorMessage?: string;
    pageCount: number;
    totalSentences: number;
    extractionEngine: string;
  }>;
  pipelineStats: {
    documentsSubmitted: number;
    documentsProcessed: number;
    claimsExtracted: number;
    candidatePairsEvaluated: number;
    unrelatedPairsSkipped: number;
    verifiedFindingsCount: number;
    rejectedUnverifiedCount: number;
    countsByClassification: Record<FindingClassification, number>;
  };
  claims: ExtractedClaim[];
  findings: VerifiedFinding[];
  rejectedFindings: Array<{
    findingId: string;
    reason: string;
    sourceDocumentA: string;
    sourceDocumentB: string;
  }>;
}

export type FeedbackVerdict =
  | 'AGREE'
  | 'DISAGREE_CONTEXT_MISSED'
  | 'DISAGREE_FALSE_POSITIVE'
  | 'INCORRECT_EVIDENCE';

export interface FeedbackSubmission {
  analysisId: string;
  findingId: string;
  verdict: FeedbackVerdict;
  notes?: string;
}

export interface StoredFeedback extends FeedbackSubmission {
  feedbackId: string;
  submittedAt: string;
}
