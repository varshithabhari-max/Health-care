import type {
  DateComparisonResult,
  EligibilityComparisonResult,
  ExtractedClaim,
  NegationComparisonResult,
  NumericComparisonResult,
  RuleSignals,
} from '../types.ts';

interface ParsedMeasurement {
  value: number;
  baseUnit: string;
  dimension: 'mass' | 'time' | 'percent' | 'pressure' | 'raw';
  raw: string;
}

const MASS_TO_MG: Record<string, number> = {
  mcg: 0.001,
  ug: 0.001,
  'µg': 0.001,
  mg: 1,
  g: 1000,
  kg: 1_000_000,
};

const TIME_TO_HOURS: Record<string, number> = {
  min: 1 / 60,
  mins: 1 / 60,
  minute: 1 / 60,
  minutes: 1 / 60,
  h: 1,
  hr: 1,
  hrs: 1,
  hour: 1,
  hours: 1,
  day: 24,
  days: 24,
  week: 24 * 7,
  weeks: 24 * 7,
  month: 24 * 30,
  months: 24 * 30,
  year: 24 * 365,
  years: 24 * 365,
};

const NEGATION_CUES = [
  'not recommended',
  'contraindicated',
  'should not',
  'do not',
  'must not',
  'never',
  'avoid',
  'prohibited',
  'no evidence',
  'does not reduce',
  'not effective',
  'ineffective',
  'unsafe',
  'cannot be used',
  'not advised',
  'without benefit',
];

function parseMeasurement(
  numberStr: string | null,
  unitStr: string | null,
  fallbackSentence: string
): ParsedMeasurement | null {
  let numText = numberStr?.trim() ?? '';
  let unitText = unitStr?.trim().toLowerCase() ?? '';

  if (!numText) {
    const match = fallbackSentence.match(
      /(\d+(?:\.\d+)?)\s*(mcg|µg|ug|mg|kg|g|ml|l|iu|%|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|mmhg)\b/i
    );
    if (!match) {
      return null;
    }
    numText = match[1];
    unitText = match[2].toLowerCase();
  }

  // Handle simple numeric value (take midpoint if range like "100-200")
  const rangeMatch = numText.match(/(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)/i);
  const numericValue = rangeMatch
    ? (parseFloat(rangeMatch[1]) + parseFloat(rangeMatch[2])) / 2
    : parseFloat(numText.replace(/,/g, ''));

  if (Number.isNaN(numericValue)) {
    return null;
  }

  if (unitText in MASS_TO_MG) {
    return {
      value: numericValue * MASS_TO_MG[unitText],
      baseUnit: 'mg',
      dimension: 'mass',
      raw: `${numText} ${unitText}`.trim(),
    };
  }

  if (unitText in TIME_TO_HOURS) {
    return {
      value: numericValue * TIME_TO_HOURS[unitText],
      baseUnit: 'hours',
      dimension: 'time',
      raw: `${numText} ${unitText}`.trim(),
    };
  }

  if (unitText === '%' || unitText === 'percent') {
    return {
      value: numericValue,
      baseUnit: '%',
      dimension: 'percent',
      raw: `${numText}%`,
    };
  }

  if (unitText === 'mmhg') {
    return {
      value: numericValue,
      baseUnit: 'mmHg',
      dimension: 'pressure',
      raw: `${numText} mmHg`,
    };
  }

  return {
    value: numericValue,
    baseUnit: unitText || 'unitless',
    dimension: 'raw',
    raw: `${numText} ${unitText}`.trim(),
  };
}

export function compareNumbersAndDosages(
  claimA: ExtractedClaim,
  claimB: ExtractedClaim
): NumericComparisonResult {
  const mA = parseMeasurement(claimA.numberOrDosage, claimA.unit, claimA.exactOriginalSentence);
  const mB = parseMeasurement(claimB.numberOrDosage, claimB.unit, claimB.exactOriginalSentence);

  if (!mA || !mB) {
    return {
      comparable: false,
      conflictDetected: false,
      valueA: mA?.raw ?? claimA.numberOrDosage,
      valueB: mB?.raw ?? claimB.numberOrDosage,
      normalizedA: mA ? `${mA.value} ${mA.baseUnit}` : null,
      normalizedB: mB ? `${mB.value} ${mB.baseUnit}` : null,
      note: 'One or both claims do not contain comparable numeric dosages or thresholds.',
    };
  }

  if (mA.dimension !== mB.dimension || (mA.dimension === 'raw' && mA.baseUnit !== mB.baseUnit)) {
    return {
      comparable: false,
      conflictDetected: false,
      valueA: mA.raw,
      valueB: mB.raw,
      normalizedA: `${mA.value} ${mA.baseUnit}`,
      normalizedB: `${mB.value} ${mB.baseUnit}`,
      note: `Units measure different quantities (${mA.baseUnit} vs ${mB.baseUnit}).`,
    };
  }

  const maxVal = Math.max(Math.abs(mA.value), Math.abs(mB.value), 1e-9);
  const relativeDiff = Math.abs(mA.value - mB.value) / maxVal;
  const conflictDetected = relativeDiff > 0.15;

  return {
    comparable: true,
    conflictDetected,
    valueA: mA.raw,
    valueB: mB.raw,
    normalizedA: `${Number(mA.value.toFixed(4))} ${mA.baseUnit}`,
    normalizedB: `${Number(mB.value.toFixed(4))} ${mB.baseUnit}`,
    note: conflictDetected
      ? `Numeric divergence detected: ${mA.raw} (${mA.value} ${mA.baseUnit}) vs ${mB.raw} (${mB.value} ${mB.baseUnit}).`
      : `Numeric values align closely (${mA.raw} vs ${mB.raw}).`,
  };
}

function extractYearsAndDates(text: string): string[] {
  const matches = new Set<string>();
  const yearRegex = /\b(19\d{2}|20\d{2})\b/g;
  const monthYearRegex =
    /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(?:19|20)\d{2}\b/gi;

  for (const m of text.matchAll(monthYearRegex)) {
    matches.add(m[0]);
  }
  for (const m of text.matchAll(yearRegex)) {
    matches.add(m[0]);
  }
  return Array.from(matches);
}

export function compareDatesAndTimePeriods(
  claimA: ExtractedClaim,
  claimB: ExtractedClaim
): DateComparisonResult {
  const datesA = extractYearsAndDates(
    `${claimA.timePeriod ?? ''} ${claimA.exactOriginalSentence}`
  );
  const datesB = extractYearsAndDates(
    `${claimB.timePeriod ?? ''} ${claimB.exactOriginalSentence}`
  );

  if (datesA.length === 0 || datesB.length === 0) {
    const timeDiff =
      claimA.timePeriod &&
      claimB.timePeriod &&
      claimA.timePeriod.toLowerCase() !== claimB.timePeriod.toLowerCase();

    return {
      comparable: Boolean(claimA.timePeriod && claimB.timePeriod),
      temporalShiftDetected: Boolean(timeDiff),
      datesA,
      datesB,
      note: timeDiff
        ? `Timeframes differ (${claimA.timePeriod} vs ${claimB.timePeriod}).`
        : 'No conflicting calendar years detected between statements.',
    };
  }

  const yearsA = datesA.map((d) => Number(d.match(/\d{4}/)?.[0] ?? 0)).filter(Boolean);
  const yearsB = datesB.map((d) => Number(d.match(/\d{4}/)?.[0] ?? 0)).filter(Boolean);
  const overlap = yearsA.some((y) => yearsB.includes(y));

  return {
    comparable: true,
    temporalShiftDetected: !overlap && yearsA.length > 0 && yearsB.length > 0,
    datesA,
    datesB,
    note: !overlap
      ? `Different publication or guideline years referenced (${datesA.join(', ')} vs ${datesB.join(', ')}).`
      : `Both statements reference overlapping year(s): ${yearsA.filter((y) => yearsB.includes(y)).join(', ')}.`,
  };
}

function findNegationCues(text: string): string[] {
  const lower = text.toLowerCase();
  return NEGATION_CUES.filter((cue) => lower.includes(cue));
}

export function compareNegation(
  claimA: ExtractedClaim,
  claimB: ExtractedClaim
): NegationComparisonResult {
  const cuesA = findNegationCues(claimA.exactOriginalSentence);
  const cuesB = findNegationCues(claimB.exactOriginalSentence);

  const effectiveNegA = claimA.negationStatus === 'NEGATED' || cuesA.length > 0;
  const effectiveNegB = claimB.negationStatus === 'NEGATED' || cuesB.length > 0;
  const polarityConflict = effectiveNegA !== effectiveNegB;

  return {
    polarityConflict,
    statusA: claimA.negationStatus,
    statusB: claimB.negationStatus,
    cuesA,
    cuesB,
    note: polarityConflict
      ? `Polarity opposition detected: one statement is ${effectiveNegA ? 'negated/prohibitive' : 'affirmative'} while the other is ${effectiveNegB ? 'negated/prohibitive' : 'affirmative'}.`
      : 'Both statements share compatible polarity.',
  };
}

function normalizePopTokens(text: string | null): Set<string> {
  if (!text) return new Set();
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !['and', 'the', 'for', 'with', 'who', 'are'].includes(t))
  );
}

export function compareEligibilityAndPopulation(
  claimA: ExtractedClaim,
  claimB: ExtractedClaim
): EligibilityComparisonResult {
  const popA = claimA.populationOrAgeGroup;
  const popB = claimB.populationOrAgeGroup;
  const condA = claimA.conditionsOrExceptions;
  const condB = claimB.conditionsOrExceptions;

  const tokensA = normalizePopTokens(`${popA ?? ''} ${condA ?? ''}`);
  const tokensB = normalizePopTokens(`${popB ?? ''} ${condB ?? ''}`);

  let populationDivergence = false;
  let note = 'Populations and eligibility conditions appear compatible or unspecified.';

  if (tokensA.size > 0 && tokensB.size > 0) {
    const intersection = [...tokensA].filter((t) => tokensB.has(t));
    const unionSize = new Set([...tokensA, ...tokensB]).size;
    const jaccard = unionSize > 0 ? intersection.length / unionSize : 1;
    if (jaccard < 0.35) {
      populationDivergence = true;
      note = `Eligibility/population scopes differ (${popA ?? condA} vs ${popB ?? condB}).`;
    }
  } else if ((tokensA.size > 0 && tokensB.size === 0) || (tokensB.size > 0 && tokensA.size === 0)) {
    populationDivergence = true;
    note = `One claim specifies a targeted subgroup or condition (${popA ?? condA ?? popB ?? condB}) while the other states a general rule.`;
  }

  return {
    populationDivergence,
    populationA: popA,
    populationB: popB,
    conditionsA: condA,
    conditionsB: condB,
    note,
  };
}

export function evaluateDeterministicRules(
  claimA: ExtractedClaim,
  claimB: ExtractedClaim
): RuleSignals {
  return {
    numeric: compareNumbersAndDosages(claimA, claimB),
    date: compareDatesAndTimePeriods(claimA, claimB),
    negation: compareNegation(claimA, claimB),
    eligibility: compareEligibilityAndPopulation(claimA, claimB),
  };
}
