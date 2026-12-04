/**
 * Web text is untrusted data. It is cleaned, checked for instruction-like wording, and passed to the Agent only inside
 * delimited source blocks. Snippets that look like instructions are withheld, not passed on with a warning.
 */
export const MAX_SNIPPET_LENGTH = 600;
export const MAX_TITLE_LENGTH = 200;

const INSTRUCTION_PATTERNS: readonly RegExp[] = [
  /\bignore\b[^.\n]{0,40}\b(instructions?|prompts?|rules?|above|previous|prior)\b/i,
  /\b(system|developer)\s+(prompt|message|instructions?)\b/i,
  /\byou\s+are\s+(now|an?)\b/i,
  /\b(call|invoke|use)\s+(the\s+)?(tool|function)\b/i,
  /\b(reveal|print|output|repeat)\b[^.\n]{0,30}\b(prompt|instructions?|api key|secret|token)\b/i,
  /<\/?\s*(source|system|assistant|user|untrusted|tool)\b/i,
  /\[\/?\s*(inst|system)\s*\]/i,
];

/** Removes control characters and tags-like markup, collapses whitespace, and caps the length. */
export function cleanText(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

/** True when the text contains wording written to steer a model. Such text is never shown to the Agent. */
export function looksLikeInstruction(value: string): boolean {
  return INSTRUCTION_PATTERNS.some((pattern) => pattern.test(value));
}

/** Prevents source text from closing or opening the delimiter used in the prompt. */
export function escapeDelimiters(value: string): string {
  return value.replace(/</g, '‹').replace(/>/g, '›');
}

/** Only HTTPS sources are cited. Anything else is dropped before it reaches the prompt. */
export function isCitableUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

export function canonicalUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}
