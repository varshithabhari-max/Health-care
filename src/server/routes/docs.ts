import { Router } from 'express';
import { isGeminiConfigured } from '../geminiClient.ts';

export const docsRouter = Router();

docsRouter.get('/health', async (_req, res) => {
  const pythonUrl = process.env.PYTHON_NLI_SERVICE_URL?.trim();
  let pythonReachable = false;

  if (pythonUrl) {
    try {
      const resp = await fetch(`${pythonUrl.replace(/\/$/, '')}/health`, {
        signal: AbortSignal.timeout(2500),
      });
      pythonReachable = resp.ok;
    } catch {
      pythonReachable = false;
    }
  }

  return res.status(200).json({
    service: 'HealthVerity Backend API',
    status: 'OK',
    geminiConfigured: isGeminiConfigured(),
    pythonWorkerConfigured: Boolean(pythonUrl),
    pythonWorkerReachable: pythonReachable,
    engines: {
      pdfExtraction: pythonReachable ? 'PyMuPDF (Python worker)' : 'pdfjs-dist (Node.js)',
      embeddings: pythonReachable ? 'SentenceTransformers (Python worker)' : 'gemini-embedding-2',
      nli: pythonReachable ? 'Cross-Encoder NLI (Python worker)' : 'gemini-4-hydrogen structured NLI',
      claimAndContext: 'gemini-4-hydrogen',
    },
  });
});

docsRouter.get('/docs', (_req, res) => {
  return res.status(200).json({
    name: 'HealthVerity API',
    version: '1.0.0',
    description:
      'Health-information contradiction detection API comparing 2-6 documents across ingestion, structured claim extraction, semantic matching, NLI + deterministic rule checks, contextual filtering, and exact quotation verification.',
    endpoints: [
      {
        method: 'POST',
        path: '/api/analyze',
        contentTypes: ['multipart/form-data', 'application/json'],
        constraints: {
          minDocuments: 2,
          maxDocuments: 6,
          supportedFileExtensions: ['.pdf', '.txt'],
          maxFileSizeBytes: 10 * 1024 * 1024,
        },
        requestSchema: {
          multipart: {
            files: '2 to 6 .pdf or .txt files',
            urls: 'Optional JSON array or newline-separated public http/https article URLs',
            documents: 'Optional JSON array of { name, content } inline text objects',
          },
          json: {
            documents: 'Array<{ name: string, content: string }>',
            urls: 'Array<string>',
          },
        },
        classifications: [
          'CONTRADICTION',
          'CONTEXT_DIFFERENCE',
          'NO_CONTRADICTION',
          'INSUFFICIENT_EVIDENCE',
        ],
      },
      {
        method: 'POST',
        path: '/api/feedback',
        contentTypes: ['application/json'],
        requestSchema: {
          analysisId: 'string (required)',
          findingId: 'string (required)',
          verdict:
            'AGREE | DISAGREE_CONTEXT_MISSED | DISAGREE_FALSE_POSITIVE | INCORRECT_EVIDENCE',
          notes: 'string (optional)',
        },
      },
      {
        method: 'GET',
        path: '/api/feedback',
        queryParams: {
          analysisId: 'Optional analysisId filter',
        },
      },
      {
        method: 'GET',
        path: '/api/health',
      },
    ],
  });
});
