import React, { useEffect, useState } from 'react';

interface HealthStatus {
  service: string;
  status: string;
  geminiConfigured: boolean;
  pythonWorkerConfigured: boolean;
  pythonWorkerReachable: boolean;
  engines: {
    pdfExtraction: string;
    embeddings: string;
    nli: string;
    claimAndContext: string;
  };
}

export const ApiDocsPanel: React.FC = () => {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((r) => r.json())
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch((err) => {
        if (active) setHealthError(err instanceof Error ? err.message : 'Health check failed');
      });
    return () => {
      active = false;
    };
  }, []);

  const multipartSnippet = `const formData = new FormData();
for (const file of selectedFiles) {
  formData.append('files', file); // 2 to 6 .pdf or .txt files
}
formData.append('urls', JSON.stringify(['https://example.org/guideline-article']));

const response = await fetch('/api/analyze', {
  method: 'POST',
  body: formData,
});
const result = await response.json();`;

  const jsonSnippet = `const response = await fetch('/api/analyze', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    documents: [
      { name: 'guideline_2018.txt', content: '...' },
      { name: 'guideline_2024.txt', content: '...' },
    ],
    urls: [],
  }),
});
const result = await response.json();`;

  const feedbackSnippet = `await fetch('/api/feedback', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    analysisId: result.analysisId,
    findingId: 'FND-001',
    verdict: 'DISAGREE_CONTEXT_MISSED',
    notes: 'Statement B applies specifically to pediatric populations.',
  }),
});`;

  return (
    <div className="space-y-8">
      {/* Runtime Engine Configuration */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-semibold text-slate-900">
            Active Backend Pipeline Configuration
          </h2>
          <span className="text-xs font-mono text-slate-500">GET /api/health</span>
        </div>

        {healthError && <p className="text-xs text-rose-700">{healthError}</p>}

        {health ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="text-slate-500">PDF Extraction</div>
              <div className="font-mono text-slate-900 font-medium mt-1">
                {health.engines.pdfExtraction}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="text-slate-500">Semantic Embeddings</div>
              <div className="font-mono text-slate-900 font-medium mt-1">
                {health.engines.embeddings}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="text-slate-500">NLI Classifier</div>
              <div className="font-mono text-slate-900 font-medium mt-1">
                {health.engines.nli}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="text-slate-500">Claim &amp; Context Reasoning</div>
              <div className="font-mono text-slate-900 font-medium mt-1">
                {health.engines.claimAndContext}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">Checking backend status...</p>
        )}
      </section>

      {/* Endpoint Documentation */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-base font-semibold text-slate-900">
            Frontend Integration Examples
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            All Gemini API calls execute strictly on the server. Client applications communicate only with Express routes under /api/*.
          </p>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-800 font-mono">
            1. POST /api/analyze (Multipart PDF / TXT Files + URLs)
          </div>
          <pre className="bg-slate-900 text-slate-100 rounded-md p-4 text-xs overflow-x-auto leading-relaxed">
            <code>{multipartSnippet}</code>
          </pre>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-800 font-mono">
            2. POST /api/analyze (JSON Text Documents + URLs)
          </div>
          <pre className="bg-slate-900 text-slate-100 rounded-md p-4 text-xs overflow-x-auto leading-relaxed">
            <code>{jsonSnippet}</code>
          </pre>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-800 font-mono">
            3. POST /api/feedback (Reviewer Feedback on Findings)
          </div>
          <pre className="bg-slate-900 text-slate-100 rounded-md p-4 text-xs overflow-x-auto leading-relaxed">
            <code>{feedbackSnippet}</code>
          </pre>
        </div>
      </section>
    </div>
  );
};
