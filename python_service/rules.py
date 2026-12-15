"""Deterministic Python rules for numeric dosages, dates, negation cues, and eligibility checks."""

from __future__ import annotations
import re
from typing import Optional

MASS_TO_MG = {
    "mcg": 0.001,
    "ug": 0.001,
    "µg": 0.001,
    "mg": 1.0,
    "g": 1000.0,
    "kg": 1_000_000.0,
}

NEGATION_CUES = [
    "not recommended",
    "contraindicated",
    "should not",
    "do not",
    "must not",
    "never",
    "avoid",
    "prohibited",
    "no evidence",
    "unsafe",
]


def parse_mass_mg(text: str) -> Optional[float]:
    match = re.search(r"(\d+(?:\.\d+)?)\s*(mcg|ug|µg|mg|g|kg)\b", text, re.IGNORECASE)
    if not match:
        return None
    val = float(match.group(1))
    unit = match.group(2).lower()
    return val * MASS_TO_MG[unit]


def extract_years(text: str) -> list[str]:
    return sorted(set(re.findall(r"\b(?:19|20)\d{2}\b", text)))


def check_rules(statement_a: str, statement_b: str) -> dict:
    mass_a = parse_mass_mg(statement_a)
    mass_b = parse_mass_mg(statement_b)
    numeric_conflict = False
    if mass_a is not None and mass_b is not None:
        max_v = max(mass_a, mass_b, 1e-9)
        numeric_conflict = abs(mass_a - mass_b) / max_v > 0.15

    years_a = extract_years(statement_a)
    years_b = extract_years(statement_b)
    temporal_shift = bool(years_a and years_b and not set(years_a).intersection(years_b))

    cues_a = [c for c in NEGATION_CUES if c in statement_a.lower()]
    cues_b = [c for c in NEGATION_CUES if c in statement_b.lower()]
    polarity_conflict = bool(cues_a) != bool(cues_b)

    return {
        "numericConflict": numeric_conflict,
        "massMgA": mass_a,
        "massMgB": mass_b,
        "temporalShift": temporal_shift,
        "yearsA": years_a,
        "yearsB": years_b,
        "polarityConflict": polarity_conflict,
        "negationCuesA": cues_a,
        "negationCuesB": cues_b,
    }
