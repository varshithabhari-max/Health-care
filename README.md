# HealthVerity — Health Claim Contradiction Checker

HealthVerity is a modular health-information contradiction detection engine that compares **2 to 6 documents** (PDF, TXT, or public article URLs) and surfaces verified textual contradictions while filtering out differences explained by clinical or regulatory context.

> **Important Scope Notice:** HealthVerity checks textual consistency across supplied documents. It does **not** provide medical diagnosis, clinical advice, or treatment recommendations. Reported `confidenceScore` values indicate model/rule certainty about textual classification—not the probability that a medical claim is scientifically true or false, and this system has not undergone formal clinical validation without benchmark evaluation.

---

## Architecture (8 Modules)

1. **Module 1 — Document Ingestion** (`src/server/modules/ingestion.ts`)
   - Accepts `.pdf`, `.txt`, inline text, and public `http://` / `https://` URLs.
   - Extracts text page-by-page (`pdfjs-dist` natively, or PyMuPDF via `PYTHON_NLI_SERVICE_URL`) while preserving `sourceDocument`, `pageNumber`, and sentence locations.
   - Safely strips HTML boilerplate with `cheerio` and enforces strict SSRF IP/protocol checks on URLs.
   - Detects empty, scanned/image-only PDFs, and corrupted files explicitly without inventing missing text.
2. **Module 2 — Claim Extraction** (`src/server/modules/claimExtraction.ts`)
   - Uses `gemini-4-hydrogen` with structured JSON schemas (`@google/genai`) to extract subject, health topic, predicate, object, dosage/unit, population, timeframe, conditions/exceptions, negation status, and verbatim sentences.
3. **Module 3 — Semantic Matching** (`src/server/modules/semanticMatching.ts`)
   - Generates dense embeddings via `gemini-embedding-2` (or Sentence Transformers via `PYTHON_NLI_SERVICE_URL`).
   - Filters cross-document pairs by cosine similarity and topic overlap so unrelated claims are skipped.
4. **Module 4 — Contradiction Detection** (`src/server/modules/contradictionDetection.ts`, `src/server/modules/rulesEngine.ts`)
   - Combines NLI classification (`ENTAILMENT`, `CONTRADICTION`, `NEUTRAL`), normalized numeric/unit comparison (`mg` vs `g`, `hours` vs `days`, etc.), date/year comparison, negation cue detection, and population/eligibility checks.
   - Outputs `CONTRADICTION`, `CONTEXT_DIFFERENCE`, `NO_CONTRADICTION`, or `INSUFFICIENT_EVIDENCE`.
5. **Module 5 — Context Filtering** (`src/server/modules/contextFiltering.ts`)
   - Uses `gemini-4-hydrogen` to verify whether apparent conflicts are explained by different age groups, medical conditions, dosages, countries/jurisdictions, time periods, or clinical circumstances.
6. **Module 6 — Evidence Verification** (`src/server/modules/evidenceVerification.ts`)
   - Verifies that every quoted statement literally exists in the extracted text of its reported document and page; rejects unverified findings.
7. **Module 7 — Structured Results** (`src/server/pipeline.ts`)
   - Returns exact statements, source citations, classification, model confidence score, severity, plain-language explanation, classification reason, and verification status.
8. **Module 8 — Express API** (`src/server/routes/analyze.ts`, `src/server/routes/feedback.ts`, `src/server/routes/docs.ts`)
   - `POST /api/analyze`
   - `POST /api/feedback` & `GET /api/feedback`
   - `GET /api/docs` & `GET /api/health`

---

## Running & Deploying

### 1. Configure Environment Variables
Copy `.env.example` and set `GEMINI_API_KEY` on the server (never expose it in frontend code).

```bash
npm install
npm run dev
```

The server starts on `http://localhost:3000`.

### 2. Optional Python FastAPI Worker (PyMuPDF + SentenceTransformers + NLI)
```bash
cd python_service
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8001
```
Set `PYTHON_NLI_SERVICE_URL=http://localhost:8001` before starting Node.js.

### 3. Production Build & Start
```bash
npm run build
NODE_ENV=production npm start
```

---

## Calling the API from a Frontend

### Multipart File Upload + URLs (`POST /api/analyze`)
```ts
const formData = new FormData();
files.forEach((file) => formData.append('files', file)); // 2-6 .pdf or .txt files
formData.append('urls', JSON.stringify(urls)); // optional public article URLs

const response = await fetch('/api/analyze', {
  method: 'POST',
  body: formData,
});
const result = await response.json();
```

### JSON Text Documents + URLs (`POST /api/analyze`)
```ts
const response = await fetch('/api/analyze', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    documents: [
      { name: 'guideline_2020.txt', content: '...' },
      { name: 'guideline_2024.txt', content: '...' },
    ],
    urls: ['https://example.org/health-brief'],
  }),
});
```

### Submit Finding Feedback (`POST /api/feedback`)
```ts
await fetch('/api/feedback', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    analysisId: result.analysisId,
    findingId: finding.findingId,
    verdict: 'DISAGREE_CONTEXT_MISSED',
    notes: 'Statement B applies only to pediatric patients.',
  }),
});
```
