import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  HelpCircle,
  Info,
  MessageSquarePlus,
  ShieldCheck,
} from 'lucide-react';
import type { FeedbackVerdict, VerifiedFinding } from '../server/types.ts';

interface FindingCardProps {
  finding: VerifiedFinding;
  analysisId: string;
}

const CLASSIFICATION_META: Record<
  VerifiedFinding['classification'],
  { label: string; colorClass: string; borderClass: string; bgClass: string }
> = {
  CONTRADICTION: {
    label: 'Contradiction',
    colorClass: 'text-rose-700',
    borderClass: 'border-rose-200',
    bgClass: 'bg-rose-50/50',
  },
  CONTEXT_DIFFERENCE: {
    label: 'Context Difference',
    colorClass: 'text-amber-700',
    borderClass: 'border-amber-200',
    bgClass: 'bg-amber-50/40',
  },
  NO_CONTRADICTION: {
    label: 'No Contradiction',
    colorClass: 'text-emerald-700',
    borderClass: 'border-emerald-200',
    bgClass: 'bg-emerald-50/40',
  },
  INSUFFICIENT_EVIDENCE: {
    label: 'Insufficient Evidence',
    colorClass: 'text-slate-700',
    borderClass: 'border-slate-200',
    bgClass: 'bg-slate-50',
  },
};

function ClassificationIcon({ type }: { type: VerifiedFinding['classification'] }) {
  if (type === 'CONTRADICTION') return <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />;
  if (type === 'CONTEXT_DIFFERENCE') return <Info className="w-4 h-4 text-amber-700 shrink-0" />;
  if (type === 'NO_CONTRADICTION') return <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />;
  return <HelpCircle className="w-4 h-4 text-slate-600 shrink-0" />;
}

export const FindingCard: React.FC<FindingCardProps> = ({ finding, analysisId }) => {
  const meta = CLASSIFICATION_META[finding.classification];
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [verdict, setVerdict] = useState<FeedbackVerdict>('AGREE');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  async function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedbackError(null);
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          analysisId,
          findingId: finding.findingId,
          verdict,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to submit feedback.');
      }
      setSubmittedId(data.feedback?.feedbackId ?? 'RECORDED');
      setFeedbackOpen(false);
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Unable to save feedback.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ClassificationIcon type={finding.classification} />
            <span className={`text-sm font-semibold ${meta.colorClass}`}>
              {meta.label}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {finding.findingId}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-xs font-mono text-slate-600">
              Severity: {finding.severity}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Topic: <span className="text-slate-800 font-medium">{finding.statementA.healthTopic}</span>
          </p>
        </div>

        <div className="flex items-center gap-5 text-xs font-mono tabular-nums text-slate-600">
          <div>
            <span className="text-slate-400 mr-1.5">Model Confidence</span>
            <span className="font-semibold text-slate-900">
              {(finding.confidenceScore * 100).toFixed(1)}%
            </span>
          </div>
          <div>
            <span className="text-slate-400 mr-1.5">Cosine Sim</span>
            <span className="font-semibold text-slate-900">
              {finding.signals.semanticSimilarity.toFixed(3)}
            </span>
          </div>
          <div className="flex items-center gap-1 text-emerald-700">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>{finding.evidenceVerificationStatus}</span>
          </div>
        </div>
      </div>

      {/* Plain-language explanation */}
      <div className={`rounded-md border p-4 ${meta.borderClass} ${meta.bgClass}`}>
        <p className="text-sm leading-relaxed text-slate-800">
          {finding.simpleExplanation}
        </p>
      </div>

      {/* Side-by-side exact verified quotes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[
          { label: 'Statement A', stmt: finding.statementA },
          { label: 'Statement B', stmt: finding.statementB },
        ].map(({ label, stmt }) => (
          <div
            key={`${finding.findingId}-${label}`}
            className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span className="font-semibold text-slate-700">{label}</span>
              <span className="font-mono tabular-nums flex items-center gap-1.5 truncate max-w-full">
                <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{stmt.sourceDocument}</span>
                <span aria-hidden="true">·</span>
                <span>p.{stmt.pageNumber}</span>
                <span aria-hidden="true">·</span>
                <span>S{stmt.sentenceIndex}</span>
              </span>
            </div>

            <blockquote className="text-sm text-slate-900 leading-relaxed font-normal">
              &ldquo;{stmt.exactStatement}&rdquo;
            </blockquote>

            <div className="pt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 font-mono">
              <span>Polarity: {stmt.negationStatus}</span>
              {stmt.numberOrDosage && (
                <span>
                  Value: {stmt.numberOrDosage} {stmt.unit ?? ''}
                </span>
              )}
              {stmt.populationOrAgeGroup && <span>Pop: {stmt.populationOrAgeGroup}</span>}
              {stmt.timePeriod && <span>Time: {stmt.timePeriod}</span>}
            </div>
          </div>
        ))}
      </div>

      {/* Technical signal breakdown */}
      <div className="border-t border-slate-100 pt-4 space-y-2">
        <div className="text-xs font-medium text-slate-700">Classification Basis</div>
        <p className="text-xs text-slate-600 leading-relaxed">
          {finding.classificationReason}
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 text-xs font-mono tabular-nums">
          <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2">
            <div className="text-slate-400">NLI ({finding.signals.nli.engine})</div>
            <div className="text-slate-900 font-medium mt-0.5">
              {finding.signals.nli.label} ({(finding.signals.nli.probabilities.contradiction * 100).toFixed(0)}% C)
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2">
            <div className="text-slate-400">Numeric Rule</div>
            <div className="text-slate-900 font-medium mt-0.5">
              {finding.signals.rules.numeric.conflictDetected
                ? 'Divergent'
                : finding.signals.rules.numeric.comparable
                  ? 'Aligned'
                  : 'N/A'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2">
            <div className="text-slate-400">Negation Rule</div>
            <div className="text-slate-900 font-medium mt-0.5">
              {finding.signals.rules.negation.polarityConflict ? 'Opposite' : 'Compatible'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2">
            <div className="text-slate-400">Context Filter</div>
            <div className="text-slate-900 font-medium mt-0.5">
              {finding.signals.contextFilter?.differingDimensions.length
                ? finding.signals.contextFilter.differingDimensions.join(', ')
                : 'Same Scope'}
            </div>
          </div>
        </div>
      </div>

      {/* Feedback row */}
      <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-400 font-mono">
          {finding.verificationNotes}
        </span>

        {submittedId ? (
          <span className="text-xs font-mono text-emerald-700">
            Feedback recorded ({submittedId})
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setFeedbackOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-blue-700 px-3 py-1.5 rounded border border-slate-200 hover:border-blue-300 transition-colors whitespace-nowrap shrink-0"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>{feedbackOpen ? 'Close Feedback' : 'Report / Review Finding'}</span>
          </button>
        )}
      </div>

      {feedbackOpen && (
        <form
          onSubmit={handleSubmitFeedback}
          className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reviewer Assessment
              </label>
              <select
                value={verdict}
                onChange={(e) => setVerdict(e.target.value as FeedbackVerdict)}
                className="w-full bg-white border border-slate-300 rounded px-3 py-2 text-xs text-slate-900"
              >
                <option value="AGREE">Agree with classification</option>
                <option value="DISAGREE_CONTEXT_MISSED">Disagree — context difference missed</option>
                <option value="DISAGREE_FALSE_POSITIVE">Disagree — false positive contradiction</option>
                <option value="INCORRECT_EVIDENCE">Quotation or citation issue</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Notes (optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Describe missing clinical context or citation note..."
                className="w-full bg-white border border-slate-300 rounded px-3 py-2 text-xs text-slate-900"
              />
            </div>
          </div>

          {feedbackError && (
            <p className="text-xs text-rose-700">{feedbackError}</p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded transition-colors whitespace-nowrap shrink-0"
            >
              {submitting ? 'Submitting...' : 'Submit Feedback'}
            </button>
          </div>
        </form>
      )}
    </article>
  );
};
