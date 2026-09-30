// Turns a longer status line into a short notification title (aimed at
// 3-4 words) so "Task completed" notifications actually say what got done,
// instead of the user having to open the terminal to find out.
const FILLER_LEAD_RE =
  /^(i(?:'ve| have)?\s+|i\s+just\s+|just\s+|now\s+|successfully\s+|done[,:!.\s]+|finished\s+|completed\s+|all\s+set[,:!.\s]+|task\s+complete[,:!.\s]+)+/i;

// Words that read as unfinished when they're the last word of a title —
// articles/prepositions/conjunctions, plus common danglers (possessives,
// "new"/"own" as a bare trailing modifier, etc.).
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'for',
  'and',
  'with',
  'in',
  'on',
  'of',
  'that',
  'this',
  'these',
  'those',
  'now',
  'so',
  'it',
  'its',
  'it\'s',
  'is',
  'as',
  'by',
  'into',
  'from',
  'at',
  'new',
  'own',
  'some',
  'more',
  'via',
  'per',
  'your',
  'my',
  'our',
  'their',
  'his',
  'her'
]);

// Drops a leading filler clause ("I've ", "Successfully "), keeps the first
// sentence, then keeps shortening from the back — first stripping trailing
// stop words, then just truncating — until it's short enough for a
// notification title. Always returns something non-empty when given
// non-empty input.
export function shortTaskTitle(summary: string, maxWords = 4): string {
  let text = summary.trim();
  if (!text) return 'Task completed';

  text = text.replace(FILLER_LEAD_RE, '').trim();
  // First sentence/clause only — a period, semicolon, or line break, or the
  // start of a parenthetical/list, all mark "the rest is detail".
  text = text.split(/[.;\n]|(?:\s[-–—]\s)|\(/, 1)[0].trim();
  if (!text) text = summary.trim();

  let words = text.split(/\s+/).filter(Boolean);
  if (words.length > maxWords) {
    // Trim trailing stop words first so the cut doesn't land on "to"/"the"/…
    let trimmed = words.slice(0, maxWords);
    while (trimmed.length > 2 && STOP_WORDS.has(trimmed[trimmed.length - 1].toLowerCase())) {
      trimmed = trimmed.slice(0, -1);
    }
    words = trimmed;
  }

  let title = words.join(' ');
  // Capitalize only if the source wasn't already using its own casing style
  // (e.g. "Fixed auth bug" stays as-is; "fixed auth bug" -> "Fixed auth bug").
  if (title && /^[a-z]/.test(title)) title = title[0].toUpperCase() + title.slice(1);
  return title || 'Task completed';
}
