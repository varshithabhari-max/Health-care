import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  FilePlus2,
  FileText,
  Globe,
  Loader2,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AnalysisResponse, FindingClassification } from './server/types.ts';
import { FindingCard } from './components/FindingCard.tsx';
import { ApiDocsPanel } from './components/ApiDocsPanel.tsx';
import {
  SAMPLE_HEALTH_DOCUMENTS,
  type ClientInlineDocument,
} from './components/SampleInputs.ts';

type ActiveTab = 'workbench' | 'claims' | 'api';
type ClassificationFilter = 'ALL' | FindingClassification;

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workbench');
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const [urlInput, setUrlInput] = useState('');
  const [inlineDocs, setInlineDocs] = useState<ClientInlineDocument[]>([]);
  const [newDocName, setNewDocName] = useState('');
  const [newDocContent, setNewDocContent] = useState('');
  const [showInlineComposer, setShowInlineComposer] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResponse | null>(null);
  const [classificationFilter, setClassificationFilter] =
    useState<ClassificationFilter>('ALL');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const totalDocumentsCount = files.length + urls.length + inlineDocs.length;
  const canRunAnalysis =
    !isAnalyzing && totalDocumentsCount >= 2 && totalDocumentsCount <= 6;

  function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;

    const remainingSlots = Math.max(0, 6 - (urls.length + inlineDocs.length));
    setFiles((prev) => [...prev, ...selected].slice(0, remainingSlots));
    e.target.value = '';
  }

  function handleAddUrl(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (totalDocumentsCount >= 6) {
      setErrorMessage('Maximum of 6 documents per analysis reached.');
      return;
    }
    setUrls((prev) => [...prev, trimmed]);
    setUrlInput('');
    setErrorMessage(null);
  }

  function handleAddInlineDoc(e: React.FormEvent) {
    e.preventDefault();
    const name = newDocName.trim() || `Excerpt_${inlineDocs.length + 1}.txt`;
    const content = newDocContent.trim();
    if (!content) return;
    if (totalDocumentsCount >= 6) {
      setErrorMessage('Maximum of 6 documents per analysis reached.');
      return;
    }
    setInlineDocs((prev) => [
      ...prev,
      { id: `${Date.now()}-${prev.length}`, name, content },
    ]);
    setNewDocName('');
    setNewDocContent('');
    setShowInlineComposer(false);
    setErrorMessage(null);
  }

  function handleLoadSampleDocuments() {
    setFiles([]);
    setUrls([]);
    setInlineDocs(
      SAMPLE_HEALTH_DOCUMENTS.map((doc, idx) => ({
        id: `sample-${idx}`,
        name: doc.name,
        content: doc.content,
      }))
    );
    setErrorMessage(null);
  }

  function handleClearAll() {
    setFiles([]);
    setUrls([]);
    setInlineDocs([]);
    setAnalysisResult(null);
    setErrorMessage(null);
    setClassificationFilter('ALL');
  }

  async function handleRunAnalysis() {
    if (totalDocumentsCount < 2 || totalDocumentsCount > 6) {
      setErrorMessage('Add between 2 and 6 documents (PDF, TXT, or public URLs) before running.');
      return;
    }

    setIsAnalyzing(true);
    setErrorMessage(null);
    setActiveTab('workbench');

    try {
      let response: Response;

      if (files.length > 0) {
        const formData = new FormData();
        for (const file of files) {
          formData.append('files', file);
        }
        if (urls.length > 0) {
          formData.append('urls', JSON.stringify(urls));
        }
        if (inlineDocs.length > 0) {
          formData.append(
            'documents',
            JSON.stringify(inlineDocs.map((d) => ({ name: d.name, content: d.content })))
          );
        }
        response = await fetch('/api/analyze', {
          method: 'POST',
          body: formData,
        });
      } else {
        response = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            documents: inlineDocs.map((d) => ({ name: d.name, content: d.content })),
            urls,
          }),
        });
      }

      const payload = await response.json();
      if (!response.ok) {
        const detail =
          Array.isArray(payload.ingestionSummary) && payload.ingestionSummary.length > 0
            ? ` (${payload.ingestionSummary
                .filter((d: { status: string }) => d.status !== 'OK')
                .map(
                  (d: { sourceDocument: string; status: string; errorMessage?: string }) =>
                    `${d.sourceDocument}: ${d.status}${d.errorMessage ? ` — ${d.errorMessage}` : ''}`
                )
                .join('; ')})`
            : '';
        throw new Error(`${payload.message || 'Analysis request failed.'}${detail}`);
      }

      setAnalysisResult(payload as AnalysisResponse);
      setClassificationFilter('ALL');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to complete contradiction check.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  }

  const filteredFindings = useMemo(() => {
    if (!analysisResult) return [];
    if (classificationFilter === 'ALL') return analysisResult.findings;
    return analysisResult.findings.filter(
      (f) => f.classification === classificationFilter
    );
  }, [analysisResult, classificationFilter]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-[1200px] mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('workbench');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            HealthVerity
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setActiveTab('workbench')}
              className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                activeTab === 'workbench'
                  ? 'text-slate-900 border-b-2 border-blue-600'
                  : 'hover:text-slate-900'
              }`}
            >
              Workbench
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('claims')}
              className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                activeTab === 'claims'
                  ? 'text-slate-900 border-b-2 border-blue-600'
                  : 'hover:text-slate-900'
              }`}
            >
              Extracted Claims
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('api')}
              className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                activeTab === 'api'
                  ? 'text-slate-900 border-b-2 border-blue-600'
                  : 'hover:text-slate-900'
              }`}
            >
              API Reference
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleRunAnalysis}
              disabled={!canRunAnalysis}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {isAnalyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{isAnalyzing ? 'Analyzing...' : 'Run Check'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-6 py-8 space-y-8">
        {/* Epistemic & Scope Notice */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <h1 className="text-xl font-semibold text-slate-900 text-balance">
              Health Claim Contradiction Engine
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Compare 2 to 6 health documents (PDF, TXT, or public article URLs) across semantic matching, NLI and deterministic numeric/date/negation checks, contextual filtering, and exact quotation verification.
            </p>
          </div>
          <div className="text-xs text-slate-500 border-t md:border-t-0 md:border-l border-slate-200 pt-3 md:pt-0 md:pl-5 max-w-xs">
            Informational text comparison only. Does not provide medical diagnosis or treatment recommendations, and model confidence is not a probability of medical truth.
          </div>
        </section>

        {activeTab === 'api' && <ApiDocsPanel />}

        {activeTab === 'claims' && (
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Structured Extracted Claims
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every claim preserves its exact source sentence, page number, dosage/unit, population scope, timeframe, and extraction model confidence.
                </p>
              </div>
              {analysisResult && (
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  {analysisResult.claims.length} claims extracted
                </span>
              )}
            </div>

            {!analysisResult ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                Run an analysis in the Workbench tab to inspect extracted structured claims.
              </p>
            ) : analysisResult.claims.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                No structured health claims were extracted from the submitted documents.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-2.5 pr-4">Claim ID</th>
                      <th className="py-2.5 pr-4">Source · Page</th>
                      <th className="py-2.5 pr-4">Topic &amp; Subject</th>
                      <th className="py-2.5 pr-4">Dosage / Time / Population</th>
                      <th className="py-2.5 pr-4">Polarity</th>
                      <th className="py-2.5 pr-4">Exact Source Sentence</th>
                      <th className="py-2.5 text-right">Conf.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 align-top">
                    {analysisResult.claims.map((claim) => (
                      <tr key={claim.claimId} className="hover:bg-slate-50/70">
                        <td className="py-3 pr-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {claim.claimId}
                        </td>
                        <td className="py-3 pr-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {claim.sourceDocument} · p.{claim.pageNumber}
                        </td>
                        <td className="py-3 pr-4 text-slate-800 max-w-[200px]">
                          <div className="font-medium">{claim.healthTopic}</div>
                          <div className="text-slate-500">{claim.subject}</div>
                        </td>
                        <td className="py-3 pr-4 text-slate-600 font-mono max-w-[200px]">
                          <div>
                            {claim.numberOrDosage
                              ? `${claim.numberOrDosage} ${claim.unit ?? ''}`
                              : '—'}
                          </div>
                          {claim.populationOrAgeGroup && (
                            <div className="text-slate-500">{claim.populationOrAgeGroup}</div>
                          )}
                          {claim.timePeriod && (
                            <div className="text-slate-500">{claim.timePeriod}</div>
                          )}
                        </td>
                        <td className="py-3 pr-4 font-mono text-slate-700 whitespace-nowrap">
                          {claim.negationStatus}
                        </td>
                        <td className="py-3 pr-4 text-slate-800 leading-relaxed min-w-[260px]">
                          &ldquo;{claim.exactOriginalSentence}&rdquo;
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {(claim.confidence * 100).toFixed(0)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === 'workbench' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left Column: Document Corpus Builder (2–6 documents) */}
            <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Document Corpus
                  </h2>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {totalDocumentsCount} / 6 documents loaded (min 2)
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLoadSampleDocuments}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
                  >
                    Load Samples
                  </button>
                  {totalDocumentsCount > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="text-xs text-slate-500 hover:text-slate-800 whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* PDF / TXT Upload */}
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,application/pdf,text/plain"
                  multiple
                  onChange={handleFilesSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={totalDocumentsCount >= 6}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-slate-300 hover:border-blue-400 hover:bg-slate-50 disabled:opacity-50 rounded-md text-xs font-medium text-slate-700 transition-colors"
                >
                  <Upload className="w-4 h-4 text-slate-500" />
                  <span>Upload PDF or TXT Files</span>
                </button>
              </div>

              {/* Add Public URL */}
              <form onSubmit={handleAddUrl} className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Public Article URL
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 min-w-0 bg-white border border-slate-300 rounded-md px-3 py-2 text-xs text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={totalDocumentsCount >= 6 || !urlInput.trim()}
                    className="px-3 py-2 border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-md text-xs font-medium text-slate-700 whitespace-nowrap shrink-0"
                  >
                    Add URL
                  </button>
                </div>
              </form>

              {/* Add Inline Text Excerpt */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowInlineComposer((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-blue-700"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>{showInlineComposer ? 'Hide Text Composer' : 'Paste Text Document'}</span>
                </button>

                {showInlineComposer && (
                  <form
                    onSubmit={handleAddInlineDoc}
                    className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5"
                  >
                    <input
                      type="text"
                      value={newDocName}
                      onChange={(e) => setNewDocName(e.target.value)}
                      placeholder="Document name (e.g., WHO_2023.txt)"
                      className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                    />
                    <textarea
                      rows={4}
                      value={newDocContent}
                      onChange={(e) => setNewDocContent(e.target.value)}
                      placeholder="Paste health guideline or article text..."
                      className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!newDocContent.trim() || totalDocumentsCount >= 6}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-900 text-white text-xs font-medium rounded hover:bg-slate-800 disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Document</span>
                    </button>
                  </form>
                )}
              </div>

              {/* Active Queue */}
              <div className="border-t border-slate-100 pt-4 space-y-2">
                <div className="text-xs font-medium text-slate-700">Queued Sources</div>
                {totalDocumentsCount === 0 ? (
                  <p className="text-xs text-slate-400 py-2">
                    No documents added yet. Upload PDF/TXT files, add URLs, or click Load Samples.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {files.map((file, idx) => (
                      <li
                        key={`file-${file.name}-${idx}`}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate text-slate-800">{file.name}</span>
                          <span className="font-mono text-slate-400 shrink-0">
                            {(file.size / 1024).toFixed(0)}KB
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove ${file.name}`}
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                    {urls.map((u, idx) => (
                      <li
                        key={`url-${u}-${idx}`}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate text-slate-800 font-mono">{u}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setUrls((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove ${u}`}
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                    {inlineDocs.map((doc) => (
                      <li
                        key={doc.id}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate text-slate-800">{doc.name}</span>
                          <span className="font-mono text-slate-400 shrink-0">
                            {doc.content.length}c
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setInlineDocs((prev) => prev.filter((d) => d.id !== doc.id))
                          }
                          aria-label={`Remove ${doc.name}`}
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <button
                type="button"
                onClick={handleRunAnalysis}
                disabled={!canRunAnalysis}
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-2"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Running 8-Module Verification...</span>
                  </>
                ) : (
                  <span>Run Contradiction Check</span>
                )}
              </button>
            </section>

            {/* Right Column: Analysis Results */}
            <section className="lg:col-span-8 space-y-6">
              {errorMessage && (
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 flex items-start gap-3">
                  <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-rose-900 leading-relaxed">
                    {errorMessage}
                  </div>
                </div>
              )}

              {!analysisResult && !isAnalyzing && (
                <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
                  <h2 className="text-base font-semibold text-slate-900">
                    Ready to Compare Health Documents
                  </h2>
                  <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
                    Add 2 to 6 documents on the left (or click Load Samples), then run the contradiction check to inspect verified cross-document comparisons.
                  </p>
                </div>
              )}

              {isAnalyzing && (
                <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto" />
                  <div className="text-sm font-medium text-slate-900">
                    Executing document ingestion, claim extraction, semantic matching, NLI rules, context filtering, and quote verification...
                  </div>
                  <p className="text-xs text-slate-500">
                    Multi-document Gemini calls run server-side and may take 10–25 seconds.
                  </p>
                </div>
              )}

              {analysisResult && !isAnalyzing && (
                <>
                  {/* Real Pipeline Stats Bar */}
                  <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 text-xs">
                      <span className="font-mono text-slate-700 font-semibold">
                        Run {analysisResult.analysisId}
                      </span>
                      <span className="text-slate-500 font-mono">
                        {new Date(analysisResult.createdAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
                      <div>
                        <div className="text-slate-500">Claims Extracted</div>
                        <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                          {analysisResult.pipelineStats.claimsExtracted}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Pairs Evaluated</div>
                        <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                          {analysisResult.pipelineStats.candidatePairsEvaluated}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Contradictions</div>
                        <div className="text-xl font-mono font-semibold tabular-nums text-rose-700 mt-0.5">
                          {analysisResult.pipelineStats.countsByClassification.CONTRADICTION}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Context Diffs</div>
                        <div className="text-xl font-mono font-semibold tabular-nums text-amber-700 mt-0.5">
                          {analysisResult.pipelineStats.countsByClassification.CONTEXT_DIFFERENCE}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Unrelated Skipped</div>
                        <div className="text-xl font-mono font-semibold tabular-nums text-slate-600 mt-0.5">
                          {analysisResult.pipelineStats.unrelatedPairsSkipped}
                        </div>
                      </div>
                    </div>

                    {/* Ingestion status table */}
                    <div className="border-t border-slate-100 pt-3">
                      <div className="text-xs font-medium text-slate-700 mb-2">
                        Document Ingestion Status
                      </div>
                      <div className="space-y-1.5 text-xs font-mono">
                        {analysisResult.ingestionSummary.map((doc) => (
                          <div
                            key={doc.documentId}
                            className="flex flex-wrap items-center justify-between gap-2 text-slate-600"
                          >
                            <span className="text-slate-900 truncate max-w-md">
                              {doc.sourceDocument}
                            </span>
                            <span className="tabular-nums">
                              {doc.status} · {doc.pageCount}p · {doc.totalSentences} sentences · {doc.extractionEngine}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Interactive Filter Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      {(
                        [
                          ['ALL', 'All Verified'],
                          ['CONTRADICTION', 'Contradictions'],
                          ['CONTEXT_DIFFERENCE', 'Context Differences'],
                          ['NO_CONTRADICTION', 'No Contradiction'],
                          ['INSUFFICIENT_EVIDENCE', 'Insufficient'],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setClassificationFilter(value)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            classificationFilter === value
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {analysisResult.pipelineStats.rejectedUnverifiedCount > 0 && (
                      <span className="text-xs font-mono text-slate-500">
                        {analysisResult.pipelineStats.rejectedUnverifiedCount} unverified candidate(s) rejected by Module 6
                      </span>
                    )}
                  </div>

                  {/* Findings List */}
                  {filteredFindings.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
                      No verified findings match the selected filter.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {filteredFindings.map((finding) => (
                        <FindingCard
                          key={finding.findingId}
                          finding={finding}
                          analysisId={analysisResult.analysisId}
                        />
                      ))}
                    </div>
                  )}

                  {/* Methodology Notice Footer */}
                  <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-600 space-y-1">
                    <p>{analysisResult.methodologyNotice.confidenceDefinition}</p>
                    <p>{analysisResult.methodologyNotice.validationStatus}</p>
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
