"""PyMuPDF (fitz) PDF text extractor preserving exact page numbers and detecting scanned PDFs."""

from __future__ import annotations
import fitz  # PyMuPDF


def extract_pdf_pages(pdf_bytes: bytes) -> dict:
    if not pdf_bytes or len(pdf_bytes) < 5 or not pdf_bytes[:5] == b"%PDF-":
        raise ValueError("Invalid or corrupted PDF: missing %PDF- header.")

    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    pages = []
    total_chars = 0

    try:
        for index in range(len(doc)):
            page = doc[index]
            raw_text = page.get_text("text") or ""
            normalized = " ".join(raw_text.split())
            total_chars += len(normalized)
            pages.append(
                {
                    "pageNumber": index + 1,
                    "text": normalized,
                    "characterCount": len(normalized),
                }
            )
    finally:
        doc.close()

    return {
        "pageCount": len(pages),
        "totalCharacters": total_chars,
        "isLikelyScanned": len(pages) > 0 and total_chars < 20,
        "pages": pages,
    }
