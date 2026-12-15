# HealthVerity Python FastAPI Worker (Optional)

This standalone Python service provides:
- **PyMuPDF (`fitz`)** page-accurate PDF extraction (`/extract-pdf`)
- **Sentence Transformers** dense semantic embeddings (`/embed`)
- **HuggingFace NLI Cross-Encoder** entailment / contradiction / neutral scoring (`/nli`)
- **Deterministic Python rules** for dosage mass conversion, dates, and negation cues (`/rules`)

## Run Locally

```bash
cd python_service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8001
```

Then set `PYTHON_NLI_SERVICE_URL=http://localhost:8001` in the Node.js server environment. When unset, the Node.js backend automatically performs PDF extraction (`pdfjs-dist`), embeddings (`gemini-embedding-2`), NLI (`gemini-4-hydrogen`), and deterministic rules natively.
