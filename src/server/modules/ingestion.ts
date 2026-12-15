import dns from 'node:dns/promises';
import net from 'node:net';
import * as cheerio from 'cheerio';
import type {
  DocumentSourceType,
  IngestedDocument,
  PageContent,
  SentenceRecord,
} from '../types.ts';

const MAX_URL_BYTES = 5 * 1024 * 1024; // 5 MB
const URL_FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;

const MEDICAL_ABBREVIATIONS = [
  'Dr',
  'Mr',
  'Mrs',
  'Ms',
  'Prof',
  'vs',
  'e.g',
  'i.e',
  'et al',
  'Fig',
  'No',
  'Vol',
  'approx',
  'mg',
  'mcg',
  'kg',
  'mL',
  'dL',
  'U.S',
  'U.K',
  'St',
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Aug',
  'Sept',
  'Oct',
  'Nov',
  'Dec',
];

export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

export function splitIntoSentences(
  pageText: string,
  pageNumber: number
): SentenceRecord[] {
  const cleaned = pageText.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (!cleaned) {
    return [];
  }

  // Mask common medical abbreviations and decimal numbers before sentence splitting
  let masked = cleaned;
  // Protect decimal numbers like 3.5 or 12.75
  masked = masked.replace(/(\d)\.(\d)/g, '$1__DEC__$2');
  // Protect abbreviations
  for (const abbr of MEDICAL_ABBREVIATIONS) {
    const escaped = abbr.replace(/\./g, '\\.');
    const regex = new RegExp(`\\b(${escaped})\\.`, 'gi');
    masked = masked.replace(regex, '$1__DOT__');
  }

  const rawSegments = masked
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])|\n{2,}/)
    .map((s) =>
      normalizeWhitespace(
        s.replace(/__DEC__/g, '.').replace(/__DOT__/g, '.')
      )
    )
    .filter((s) => s.length >= 12);

  const records: SentenceRecord[] = [];
  const normalizedPage = normalizeWhitespace(cleaned);
  let searchCursor = 0;

  rawSegments.forEach((sentenceText, idx) => {
    const foundAt = normalizedPage.indexOf(sentenceText, searchCursor);
    const startOffset = foundAt >= 0 ? foundAt : searchCursor;
    const endOffset = startOffset + sentenceText.length;
    if (foundAt >= 0) {
      searchCursor = endOffset;
    }

    records.push({
      sentenceId: `P${pageNumber}-S${idx}`,
      sentenceIndex: idx,
      pageNumber,
      startOffset,
      endOffset,
      text: sentenceText,
    });
  });

  return records;
}

function isPrivateOrDisallowedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      const mappedV4 = normalized.slice('::ffff:'.length);
      return isPrivateOrDisallowedIp(mappedV4);
    }
    return false;
  }

  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid URL format: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Disallowed URL protocol "${parsed.protocol}". Only http and https are allowed.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error(`Disallowed internal hostname: ${hostname}`);
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrDisallowedIp(hostname)) {
      throw new Error(`Disallowed private or loopback IP address: ${hostname}`);
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records.length) {
    throw new Error(`Could not resolve hostname: ${hostname}`);
  }
  for (const record of records) {
    if (isPrivateOrDisallowedIp(record.address)) {
      throw new Error(`Hostname "${hostname}" resolved to a restricted network address.`);
    }
  }

  return parsed;
}

async function fetchPublicUrlSafely(rawUrl: string): Promise<{ finalUrl: string; contentType: string; buffer: Buffer }> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    const response = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(URL_FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'HealthVerity-DocumentIngestion/1.0',
        Accept: 'text/html, text/plain, application/pdf, */*;q=0.8',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect response (${response.status}) missing Location header.`);
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Failed to fetch URL (${response.status} ${response.statusText}).`);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_URL_BYTES) {
      throw new Error(`Remote document exceeds maximum size limit of ${MAX_URL_BYTES / (1024 * 1024)} MB.`);
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_URL_BYTES) {
      throw new Error(`Remote document exceeds maximum size limit of ${MAX_URL_BYTES / (1024 * 1024)} MB.`);
    }

    return {
      finalUrl: safeUrl.toString(),
      contentType: (response.headers.get('content-type') || '').toLowerCase(),
      buffer: Buffer.from(arrayBuffer),
    };
  }

  throw new Error('Exceeded maximum HTTP redirect limit.');
}

function extractReadableTextFromHtml(html: string): string {
  const $ = cheerio.load(html);
  $('script, style, noscript, nav, footer, header, aside, form, iframe, svg').remove();

  const mainContainer = $('article').length
    ? $('article').first()
    : $('main').length
      ? $('main').first()
      : $('body');

  const blocks: string[] = [];
  mainContainer.find('h1, h2, h3, h4, p, li').each((_, el) => {
    const text = normalizeWhitespace($(el).text());
    if (text.length >= 15) {
      blocks.push(text);
    }
  });

  if (blocks.length > 0) {
    return blocks.join('\n\n');
  }

  return normalizeWhitespace(mainContainer.text());
}

async function extractPdfViaPythonService(
  buffer: Buffer,
  filename: string
): Promise<{ pages: Array<{ pageNumber: number; text: string }> } | null> {
  const pythonServiceUrl = process.env.PYTHON_NLI_SERVICE_URL?.trim();
  if (!pythonServiceUrl) {
    return null;
  }

  try {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buffer)], { type: 'application/pdf' }), filename);
    const res = await fetch(`${pythonServiceUrl.replace(/\/$/, '')}/extract-pdf`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as {
      pages?: Array<{ page_number?: number; pageNumber?: number; text: string }>;
    };
    if (!Array.isArray(payload.pages)) {
      return null;
    }
    return {
      pages: payload.pages.map((p, idx) => ({
        pageNumber: p.pageNumber ?? p.page_number ?? idx + 1,
        text: p.text ?? '',
      })),
    };
  } catch {
    return null;
  }
}

async function extractPdfViaPdfJs(
  buffer: Buffer
): Promise<Array<{ pageNumber: number; text: string }>> {
  // Check PDF magic header
  const header = buffer.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    throw new Error('Corrupted or invalid PDF file: missing %PDF- header.');
  }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const pages: Array<{ pageNumber: number; text: string }> = [];

  try {
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const strings = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter((s) => s.length > 0);
      const pageText = normalizeWhitespace(strings.join(' '));
      pages.push({ pageNumber: pageNum, text: pageText });
    }
  } finally {
    await loadingTask.destroy();
  }

  return pages;
}

export async function ingestBufferDocument(params: {
  documentId: string;
  filename: string;
  buffer: Buffer;
  sourceType: 'pdf' | 'txt';
}): Promise<IngestedDocument> {
  const { documentId, filename, buffer, sourceType } = params;

  if (!buffer || buffer.length === 0) {
    return {
      documentId,
      sourceDocument: filename,
      sourceType,
      status: 'EMPTY',
      errorMessage: 'Uploaded file is empty (0 bytes).',
      pageCount: 0,
      totalCharacters: 0,
      totalSentences: 0,
      pages: [],
      extractionEngine: sourceType === 'pdf' ? 'pdfjs' : 'text',
    };
  }

  if (sourceType === 'txt') {
    const rawText = buffer.toString('utf8').replace(/\u0000/g, '');
    const normalizedText = normalizeWhitespace(rawText);
    if (!normalizedText) {
      return {
        documentId,
        sourceDocument: filename,
        sourceType: 'txt',
        status: 'EMPTY',
        errorMessage: 'Text document contains no readable characters.',
        pageCount: 1,
        totalCharacters: 0,
        totalSentences: 0,
        pages: [],
        extractionEngine: 'text',
      };
    }

    const sentences = splitIntoSentences(rawText, 1);
    return {
      documentId,
      sourceDocument: filename,
      sourceType: 'txt',
      status: sentences.length > 0 ? 'OK' : 'EMPTY',
      errorMessage:
        sentences.length === 0
          ? 'No complete sentences could be extracted from text document.'
          : undefined,
      pageCount: 1,
      totalCharacters: normalizedText.length,
      totalSentences: sentences.length,
      pages: [
        {
          pageNumber: 1,
          rawText,
          normalizedText,
          sentences,
        },
      ],
      extractionEngine: 'text',
    };
  }

  // PDF ingestion: try PyMuPDF microservice if configured, otherwise pdfjs-dist
  try {
    const pyResult = await extractPdfViaPythonService(buffer, filename);
    const engine: 'pymupdf' | 'pdfjs' = pyResult ? 'pymupdf' : 'pdfjs';
    const rawPages = pyResult ? pyResult.pages : await extractPdfViaPdfJs(buffer);

    if (rawPages.length === 0) {
      return {
        documentId,
        sourceDocument: filename,
        sourceType: 'pdf',
        status: 'EMPTY',
        errorMessage: 'PDF contains zero pages.',
        pageCount: 0,
        totalCharacters: 0,
        totalSentences: 0,
        pages: [],
        extractionEngine: engine,
      };
    }

    const pages: PageContent[] = rawPages.map((p) => {
      const normalizedText = normalizeWhitespace(p.text);
      const sentences = splitIntoSentences(p.text, p.pageNumber);
      return {
        pageNumber: p.pageNumber,
        rawText: p.text,
        normalizedText,
        sentences,
      };
    });

    const totalCharacters = pages.reduce((acc, p) => acc + p.normalizedText.length, 0);
    const totalSentences = pages.reduce((acc, p) => acc + p.sentences.length, 0);

    if (totalCharacters < 20) {
      return {
        documentId,
        sourceDocument: filename,
        sourceType: 'pdf',
        status: 'SCANNED_OR_IMAGE_ONLY',
        errorMessage:
          'PDF appears to be scanned or image-only (no extractable embedded text layer found). OCR is required; no text was invented.',
        pageCount: pages.length,
        totalCharacters,
        totalSentences: 0,
        pages,
        extractionEngine: engine,
      };
    }

    return {
      documentId,
      sourceDocument: filename,
      sourceType: 'pdf',
      status: 'OK',
      pageCount: pages.length,
      totalCharacters,
      totalSentences,
      pages,
      extractionEngine: engine,
    };
  } catch (err) {
    return {
      documentId,
      sourceDocument: filename,
      sourceType: 'pdf',
      status: 'CORRUPTED',
      errorMessage: err instanceof Error ? err.message : 'Failed to parse PDF document.',
      pageCount: 0,
      totalCharacters: 0,
      totalSentences: 0,
      pages: [],
      extractionEngine: 'pdfjs',
    };
  }
}

export async function ingestTextDocument(params: {
  documentId: string;
  name: string;
  content: string;
}): Promise<IngestedDocument> {
  return ingestBufferDocument({
    documentId: params.documentId,
    filename: params.name,
    buffer: Buffer.from(params.content, 'utf8'),
    sourceType: 'txt',
  });
}

export async function ingestUrlDocument(params: {
  documentId: string;
  url: string;
}): Promise<IngestedDocument> {
  const { documentId, url } = params;
  try {
    const fetched = await fetchPublicUrlSafely(url);
    const label = (() => {
      try {
        const u = new URL(fetched.finalUrl);
        return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`;
      } catch {
        return url;
      }
    })();

    if (fetched.contentType.includes('application/pdf') || fetched.finalUrl.toLowerCase().endsWith('.pdf')) {
      const pdfDoc = await ingestBufferDocument({
        documentId,
        filename: label,
        buffer: fetched.buffer,
        sourceType: 'pdf',
      });
      return {
        ...pdfDoc,
        sourceType: 'url',
        sourceUrl: fetched.finalUrl,
      };
    }

    const rawBody = fetched.buffer.toString('utf8');
    const isHtml =
      fetched.contentType.includes('text/html') ||
      rawBody.trimStart().toLowerCase().startsWith('<!doctype') ||
      rawBody.includes('<html');

    const extractedText = isHtml ? extractReadableTextFromHtml(rawBody) : rawBody;
    const normalizedText = normalizeWhitespace(extractedText);

    if (!normalizedText) {
      return {
        documentId,
        sourceDocument: label,
        sourceType: 'url',
        sourceUrl: fetched.finalUrl,
        status: 'EMPTY',
        errorMessage: 'No readable article text could be extracted from the URL.',
        pageCount: 1,
        totalCharacters: 0,
        totalSentences: 0,
        pages: [],
        extractionEngine: isHtml ? 'html-cheerio' : 'text',
      };
    }

    const sentences = splitIntoSentences(extractedText, 1);
    return {
      documentId,
      sourceDocument: label,
      sourceType: 'url',
      sourceUrl: fetched.finalUrl,
      status: sentences.length > 0 ? 'OK' : 'EMPTY',
      errorMessage:
        sentences.length === 0 ? 'Fetched URL yielded no complete sentences.' : undefined,
      pageCount: 1,
      totalCharacters: normalizedText.length,
      totalSentences: sentences.length,
      pages: [
        {
          pageNumber: 1,
          rawText: extractedText,
          normalizedText,
          sentences,
        },
      ],
      extractionEngine: isHtml ? 'html-cheerio' : 'text',
    };
  } catch (err) {
    return {
      documentId,
      sourceDocument: url,
      sourceType: 'url',
      sourceUrl: url,
      status: 'FETCH_ERROR',
      errorMessage: err instanceof Error ? err.message : 'Failed to fetch URL.',
      pageCount: 0,
      totalCharacters: 0,
      totalSentences: 0,
      pages: [],
      extractionEngine: 'html-cheerio',
    };
  }
}

export function inferSourceTypeFromFilename(filename: string, mimeType?: string): DocumentSourceType | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'pdf';
  if (lower.endsWith('.txt') || mimeType === 'text/plain') return 'txt';
  return null;
}
