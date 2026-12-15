import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import type { FeedbackVerdict, StoredFeedback } from '../types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const FEEDBACK_FILE = path.join(DATA_DIR, 'feedback.jsonl');

const FeedbackSchema = z.object({
  analysisId: z.string().trim().min(3).max(64),
  findingId: z.string().trim().min(3).max(64),
  verdict: z.enum([
    'AGREE',
    'DISAGREE_CONTEXT_MISSED',
    'DISAGREE_FALSE_POSITIVE',
    'INCORRECT_EVIDENCE',
  ]),
  notes: z.string().trim().max(2000).optional(),
});

async function readFeedbackRecords(): Promise<StoredFeedback[]> {
  try {
    const raw = await fs.readFile(FEEDBACK_FILE, 'utf8');
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as StoredFeedback);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function appendFeedbackRecord(record: StoredFeedback): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.appendFile(FEEDBACK_FILE, `${JSON.stringify(record)}\n`, 'utf8');
}

export const feedbackRouter = Router();

feedbackRouter.post('/', async (req, res) => {
  try {
    const parsed = FeedbackSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_FEEDBACK_PAYLOAD',
        message: 'Provide analysisId, findingId, and a valid verdict.',
        details: parsed.error.flatten(),
      });
    }

    const record: StoredFeedback = {
      feedbackId: `FBK-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      analysisId: parsed.data.analysisId,
      findingId: parsed.data.findingId,
      verdict: parsed.data.verdict,
      notes: parsed.data.notes,
      submittedAt: new Date().toISOString(),
    };

    await appendFeedbackRecord(record);

    return res.status(201).json({
      status: 'RECORDED',
      feedback: record,
    });
  } catch (err) {
    console.error('[HealthVerity /api/feedback POST error]', err);
    return res.status(500).json({
      error: 'FEEDBACK_STORAGE_ERROR',
      message: 'Failed to store feedback record.',
    });
  }
});

feedbackRouter.get('/', async (req, res) => {
  try {
    const analysisId =
      typeof req.query.analysisId === 'string' ? req.query.analysisId.trim() : undefined;
    const allRecords = await readFeedbackRecords();
    const filtered = analysisId
      ? allRecords.filter((r) => r.analysisId === analysisId)
      : allRecords;

    const countsByVerdict: Record<FeedbackVerdict, number> = {
      AGREE: 0,
      DISAGREE_CONTEXT_MISSED: 0,
      DISAGREE_FALSE_POSITIVE: 0,
      INCORRECT_EVIDENCE: 0,
    };

    for (const item of filtered) {
      countsByVerdict[item.verdict] += 1;
    }

    return res.status(200).json({
      totalCount: filtered.length,
      countsByVerdict,
      records: filtered.slice(-50).reverse(),
    });
  } catch (err) {
    console.error('[HealthVerity /api/feedback GET error]', err);
    return res.status(500).json({
      error: 'FEEDBACK_READ_ERROR',
      message: 'Failed to read feedback records.',
    });
  }
});
