import { GoogleGenAI } from '@google/genai';

export class GeminiBackendError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 500, code = 'GEMINI_API_ERROR') {
    super(message);
    this.name = 'GeminiBackendError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | undefined;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiBackendError(
      'GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets.',
      503,
      'GEMINI_API_KEY_MISSING'
    );
  }

  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }

  return cachedClient;
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

function classifyGeminiError(err: unknown): GeminiBackendError {
  if (err instanceof GeminiBackendError) {
    return err;
  }
  const message = err instanceof Error ? err.message : String(err);
  const statusMatch = message.match(/\b(400|401|403|404|429|500|503)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : 500;

  if (message.includes('API_KEY_INVALID') || status === 400) {
    return new GeminiBackendError(
      'Gemini API rejected the request or API key. Check GEMINI_API_KEY in Settings > Secrets.',
      400,
      'API_KEY_INVALID'
    );
  }
  if (message.includes('PERMISSION_DENIED') || status === 403) {
    return new GeminiBackendError(
      'Gemini API permission denied. Verify the API key in Settings > Secrets.',
      403,
      'PERMISSION_DENIED'
    );
  }
  if (message.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return new GeminiBackendError(
      'Gemini API rate limit or quota exceeded. Please retry shortly or check billing quota in Settings > Secrets.',
      429,
      'RESOURCE_EXHAUSTED'
    );
  }
  if (message.includes('NOT_FOUND') || status === 404) {
    return new GeminiBackendError(
      `Requested Gemini model was not found: ${message}`,
      404,
      'MODEL_NOT_FOUND'
    );
  }
  return new GeminiBackendError(message, status >= 400 ? status : 500, 'GEMINI_UPSTREAM_ERROR');
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  let lastError: unknown;

  while (attempt <= maxRetries) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const classified = classifyGeminiError(err);
      const isRetryable = classified.statusCode === 429 || classified.statusCode === 503 || classified.statusCode === 500;
      if (!isRetryable || attempt === maxRetries) {
        throw classified;
      }
      const delayMs = 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt += 1;
    }
  }

  throw classifyGeminiError(lastError);
}
