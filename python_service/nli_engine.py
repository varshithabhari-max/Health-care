"""Sentence Transformers semantic embeddings and HuggingFace cross-encoder NLI classifier."""

from __future__ import annotations
import os
from functools import lru_cache
from typing import List

from sentence_transformers import SentenceTransformer
from transformers import AutoModelForSequenceClassification, AutoTokenizer
import torch

EMBED_MODEL_NAME = os.getenv("HV_EMBED_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
NLI_MODEL_NAME = os.getenv("HV_NLI_MODEL", "MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli")


@lru_cache(maxsize=1)
def _get_embedder() -> SentenceTransformer:
    return SentenceTransformer(EMBED_MODEL_NAME)


@lru_cache(maxsize=1)
def _get_nli_model():
    tokenizer = AutoTokenizer.from_pretrained(NLI_MODEL_NAME)
    model = AutoModelForSequenceClassification.from_pretrained(NLI_MODEL_NAME)
    model.eval()
    return tokenizer, model


def compute_embeddings(texts: List[str]) -> List[List[float]]:
    if not texts:
        return []
    embedder = _get_embedder()
    vectors = embedder.encode(texts, normalize_embeddings=True)
    return vectors.tolist()


def classify_nli(premise: str, hypothesis: str) -> dict:
    tokenizer, model = _get_nli_model()
    inputs = tokenizer(premise, hypothesis, truncation=True, max_length=512, return_tensors="pt")

    with torch.no_grad():
        logits = model(**inputs).logits[0]
        probs = torch.softmax(logits, dim=-1).tolist()

    id2label = {int(k): v.upper() for k, v in model.config.id2label.items()}
    mapped = {"entailment": 0.0, "contradiction": 0.0, "neutral": 0.0}

    for idx, prob in enumerate(probs):
        lbl = id2label.get(idx, "NEUTRAL")
        if "ENTAIL" in lbl:
            mapped["entailment"] = float(prob)
        elif "CONTRADICT" in lbl:
            mapped["contradiction"] = float(prob)
        else:
            mapped["neutral"] = float(prob)

    best_label = max(mapped.items(), key=lambda kv: kv[1])[0].upper()
    return {
        "label": best_label,
        "probabilities": {
            "entailment": round(mapped["entailment"], 4),
            "contradiction": round(mapped["contradiction"], 4),
            "neutral": round(mapped["neutral"], 4),
        },
        "rationale": f"Classified by {NLI_MODEL_NAME} cross-encoder.",
    }
