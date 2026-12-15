import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { GeminiBackendError } from '../geminiClient.ts';
import {
  inferSourceTypeFromFilename,
  ingestBufferDocument,
  ingestTextDocument,
  ingestUrlDocument,
} from '../modules/ingestion.ts';
import { runHealthVerityPipeline } from '../pipeline.ts';
import type { IngestedDocument } from '../types.ts';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_DOCUMENTS = 6;
const MIN_DOCUMENTS = 2;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_BYTES,
    files: MAX_DOCUMENTS,
  },
});

const InlineDocSchema = z.object({
  name: z.string().trim().min(1).max(200),
  content: z.string(),
});

const JsonAnalyzeSchema = z.object({
  documents: z.array(InlineDocSchema).optional().default([]),
  urls: z.array(z.string().trim().min(1).max(2048)).optional().default([]),
});

function parseUrlsField(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((u) => String(u).trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((u) => String(u).trim()).filter(Boolean);
      }
    }
    return trimmed
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseDocumentsField(raw: unknown): Array<{ name: string; content: string }> {
  if (!raw) return [];
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const validated = z.array(InlineDocSchema).parse(parsed);
  return validated;
}

function makeUniqueName(baseName: string, used: Set<string>): string {
  const clean = baseName.replace(/[\r\n\t]+/g, ' ').trim() || 'document.txt';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let counter = 2;
  while (used.has(`${clean} (${counter})`)) {
    counter += 1;
  }
  const unique = `${clean} (${counter})`;
  used.add(unique);
  return unique;
}

export const analyzeRouter = Router();

analyzeRouter.post(
  '/',
  (req, res, next) => {
    const contentType = (req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('multipart/form-data')) {
      upload.array('files', MAX_DOCUMENTS)(req, res, (err) => {
        if (err instanceof multer.MulterError) {
          return res.status(400).json({
            error: 'UPLOAD_ERROR',
            message:
              err.code === 'LIMIT_FILE_SIZE'
                ? 'Uploaded file exceeds the 10 MB per-file limit.'
                : err.code === 'LIMIT_FILE_COUNT'
                  ? 'A maximum of 6 files can be uploaded per request.'
                  : err.message,
          });
        }
        if (err) {
          return res.status(400).json({
            error: 'UPLOAD_ERROR',
            message: err instanceof Error ? err.message : 'Invalid multipart upload.',
          });
        }
        return next();
      });
    } else {
      return next();
    }
  },
  async (req, res) => {
    try {
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];
      let inlineDocs: Array<{ name: string; content: string }> = [];
      let urls: string[] = [];

      if (req.is('multipart/form-data')) {
        try {
          urls = parseUrlsField(req.body?.urls);
          inlineDocs = req.body?.documents ? parseDocumentsField(req.body.documents) : [];
        } catch (parseErr) {
          return res.status(400).json({
            error: 'INVALID_PAYLOAD',
            message:
              parseErr instanceof Error
                ? `Invalid form field format: ${parseErr.message}`
                : 'Invalid form fields.',
          });
        }
      } else {
        const parsed = JsonAnalyzeSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'INVALID_PAYLOAD',
            message: 'Request body must contain valid documents and/or urls arrays.',
            details: parsed.error.flatten(),
          });
        }
        inlineDocs = parsed.data.documents;
        urls = parsed.data.urls;
      }

      const totalCount = uploadedFiles.length + inlineDocs.length + urls.length;
      if (totalCount < MIN_DOCUMENTS || totalCount > MAX_DOCUMENTS) {
        return res.status(400).json({
          error: 'DOCUMENT_COUNT_OUT_OF_RANGE',
          message: `HealthVerity requires between ${MIN_DOCUMENTS} and ${MAX_DOCUMENTS} documents per analysis. Received ${totalCount}.`,
        });
      }

      const usedNames = new Set<string>();
      const ingestedDocuments: IngestedDocument[] = [];
      let docCounter = 1;

      for (const file of uploadedFiles) {
        const docId = `DOC-${docCounter++}`;
        const inferredType = inferSourceTypeFromFilename(file.originalname, file.mimetype);
        const safeName = makeUniqueName(file.originalname, usedNames);

        if (!inferredType || inferredType === 'url') {
          ingestedDocuments.push({
            documentId: docId,
            sourceDocument: safeName,
            sourceType: 'txt',
            status: 'CORRUPTED',
            errorMessage: 'Unsupported file type. Only .pdf and .txt files are accepted.',
            pageCount: 0,
            totalCharacters: 0,
            totalSentences: 0,
            pages: [],
            extractionEngine: 'text',
          });
          continue;
        }

        const doc = await ingestBufferDocument({
          documentId: docId,
          filename: safeName,
          buffer: file.buffer,
          sourceType: inferredType,
        });
        ingestedDocuments.push(doc);
      }

      for (const inline of inlineDocs) {
        const docId = `DOC-${docCounter++}`;
        const safeName = makeUniqueName(inline.name, usedNames);
        const doc = await ingestTextDocument({
          documentId: docId,
          name: safeName,
          content: inline.content,
        });
        ingestedDocuments.push(doc);
      }

      for (const url of urls) {
        const docId = `DOC-${docCounter++}`;
        const doc = await ingestUrlDocument({
          documentId: docId,
          url,
        });
        doc.sourceDocument = makeUniqueName(doc.sourceDocument, usedNames);
        ingestedDocuments.push(doc);
      }

      const usableCount = ingestedDocuments.filter((d) => d.status === 'OK').length;
      if (usableCount < 2) {
        return res.status(422).json({
          error: 'INSUFFICIENT_READABLE_DOCUMENTS',
          message:
            'At least 2 documents must contain readable extracted text to compare claims. Review ingestionSummary for empty, scanned, corrupted, or unreachable inputs.',
          ingestionSummary: ingestedDocuments.map((d) => ({
            documentId: d.documentId,
            sourceDocument: d.sourceDocument,
            sourceType: d.sourceType,
            sourceUrl: d.sourceUrl,
            status: d.status,
            errorMessage: d.errorMessage,
            pageCount: d.pageCount,
            totalSentences: d.totalSentences,
            extractionEngine: d.extractionEngine,
          })),
        });
      }

      const analysisResult = await runHealthVerityPipeline(ingestedDocuments);
      return res.status(200).json(analysisResult);
    } catch (err) {
      if (err instanceof GeminiBackendError) {
        return res.status(err.statusCode).json({
          error: err.code,
          message: err.message,
        });
      }
      console.error('[HealthVerity /api/analyze error]', err);
      return res.status(500).json({
        error: 'INTERNAL_ANALYSIS_ERROR',
        message:
          err instanceof Error
            ? err.message
            : 'An unexpected error occurred during contradiction analysis.',
      });
    }
  }
);
