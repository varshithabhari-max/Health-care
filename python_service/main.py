"""FastAPI worker service for PyMuPDF extraction, SentenceTransformer embeddings, NLI, and rule checks."""

from __future__ import annotations
from typing import List
from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel

from pdf_extractor import extract_pdf_pages
from nli_engine import classify_nli, compute_embeddings
from rules import check_rules

app = FastAPI(title="HealthVerity Python NLI & PyMuPDF Worker", version="1.0.0")


class EmbedRequest(BaseModel):
    texts: List[str]


class NliRequest(BaseModel):
    premise: str
    hypothesis: str


class RulesRequest(BaseModel):
    statementA: str
    statementB: str


@app.get("/health")
def health():
    return {"status": "OK", "service": "healthverity-python-worker"}


@app.post("/extract-pdf")
async def extract_pdf(file: UploadFile = File(...)):
    content = await file.read()
    try:
        return extract_pdf_pages(content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/embed")
def embed(payload: EmbedRequest):
    return {"embeddings": compute_embeddings(payload.texts)}


@app.post("/nli")
def nli(payload: NliRequest):
    return classify_nli(payload.premise, payload.hypothesis)


@app.post("/rules")
def rules(payload: RulesRequest):
    return check_rules(payload.statementA, payload.statementB)
