/**
 * Pure, deterministic matching logic for Hindsight.
 *
 * Nothing in this file touches Forge, storage or the network, so every function
 * can be unit tested with plain `node --test`.
 */

// ---------------------------------------------------------------------------
// Normalisation and tokenisation
// ---------------------------------------------------------------------------

/** lowercase, trim, collapse whitespace. Used for scope keys and comparisons. */
export function normalizeScope(scope) {
  return String(scope ?? '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Very small suffix stemmer. It is intentionally crude: both sides of every
 * comparison go through it, so "retries", "retry" and "retrying" all meet at
 * "retry".
 */
export function stem(word) {
  let w = String(word).toLowerCase();
  if (w.length > 4 && w.endsWith('ied')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

const PHRASE_REWRITES = [
  [/\b(?:turn|switch|shut)\s+off\b/g, ' disable '],
  [/\bget\s+rid\s+of\b/g, ' remove '],
  [/\brid\s+of\b/g, ' remove '],
  [/\bno\s+longer\b/g, ' not '],
  [/\b(\w+)n't\b/g, '$1 not'],
  [/\bcan't\b/g, 'can not'],
  [/\bwon't\b/g, 'will not'],
];

/** Lowercased word tokens (letters/digits), with a few phrase rewrites applied. */
export function tokenize(text) {
  let t = String(text ?? '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'");
  for (const [re, rep] of PHRASE_REWRITES) t = t.replace(re, rep);
  return t.match(/[a-z0-9]+/g) ?? [];
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'on', 'for', 'to', 'of', 'in', 'and', 'or', 'with', 'we',
  'is', 'are', 'be', 'by', 'at', 'as', 'it', 'this', 'that', 'from', 'all',
  'into', 'our', 'any', 'than', 'then', 'so', 'but', 'if', 'when', 'not',
]);

// ---------------------------------------------------------------------------
// Direction heuristics
// ---------------------------------------------------------------------------

const VERBS = {
  // Proposes taking something away or turning it down.
  remove: [
    'remove', 'delete', 'disable', 'deprecate', 'drop', 'eliminate', 'stop',
    'skip', 'bypass', 'disallow', 'sunset', 'retire', 'scrap', 'revert',
    'rollback', 'ditch', 'kill', 'strip', 'omit',
  ],
  // Proposes altering how something works.
  change: [
    'change', 'update', 'modify', 'replace', 'switch', 'migrate', 'reduce',
    'lower', 'increase', 'raise', 'tune', 'adjust', 'rewrite', 'rework',
    'swap', 'refactor', 'overhaul', 'decrease', 'set',
  ],
  // Proposes introducing or sending something.
  add: [
    'add', 'enable', 'introduce', 'send', 'allow', 'adopt', 'include',
    'integrate', 'start', 'forward', 'share', 'export', 'upload', 'push',
    'stream', 'expose', 'collect',
  ],
  // Proposes preserving the status quo.
  keep: [
    'keep', 'maintain', 'retain', 'preserve', 'continue', 'honor', 'honour',
    'respect', 'ensure', 'verify',
  ],
};

const VERB_CATEGORY = new Map();
for (const [category, words] of Object.entries(VERBS)) {
  for (const w of words) VERB_CATEGORY.set(stem(w), category);
}

const NEGATORS = new Set(['not', 'never', 'without', 'avoid']);

const PROHIBIT_WORDS = new Set([
  'no', 'never', 'not', 'avoid', 'ban', 'forbid', 'prohibit', 'without',
  'disallow', 'exclude',
]);
const REQUIRE_WORDS = new Set([
  'keep', 'use', 'maintain', 'retain', 'always', 'must', 'require', 'standardize',
  'standardise', 'enforce', 'have', 'adopt', 'prefer',
]);

/**
 * Stance of a recorded decision, derived from its title.
 *   require  - "Keep 3 retries on checkout", "Use Postgres ..."
 *   prohibit - "No PII to third-party analytics", "Never ..."
 * Defaults to "require": a decision usually says how things are.
 */
export function decisionStance(title) {
  const tokens = tokenize(title);
  for (const t of tokens) {
    if (PROHIBIT_WORDS.has(t)) return 'prohibit';
    if (REQUIRE_WORDS.has(t)) return 'require';
  }
  return 'require';
}

/**
 * Find directional verbs in tokens. Each hit reports its position and its
 * category after negation handling ("do not remove" counts as keep,
 * "not keep" counts as remove, "not add" is neutral-aligned for prohibitions).
 */
export function findDirectionVerbs(tokens) {
  const hits = [];
  tokens.forEach((tok, i) => {
    const category = VERB_CATEGORY.get(stem(tok));
    if (!category) return;
    const negated = [tokens[i - 1], tokens[i - 2]].some((p) => p && NEGATORS.has(p));
    let effective = category;
    let wasNegated = false;
    if (negated) {
      wasNegated = true;
      if (category === 'remove' || category === 'change') effective = 'keep';
      else if (category === 'keep') effective = 'remove';
      else if (category === 'add') effective = 'keep';
    }
    hits.push({ index: i, verb: tok, category: effective, negated: wasNegated });
  });
  return hits;
}

/** A directional verb only counts when it sits within this many tokens of a matched term. */
export const MAX_VERB_DISTANCE = 8;

/**
 * Classify the issue's stance relative to a set of matched keyword positions.
 * The verb closest to a matched keyword wins (and must be within
 * MAX_VERB_DISTANCE tokens); verbs before the term win ties, then remove/change/add beat keep.
 * Returns {stance: 'remove'|'change'|'add'|'keep'|'neutral', verb}.
 */
export function classifyIssueStance(tokens, keywordPositions = []) {
  const hits = findDirectionVerbs(tokens);
  if (hits.length === 0 || keywordPositions.length === 0) return { stance: 'neutral', verb: null };
  const rank = { remove: 0, change: 1, add: 2, keep: 3 };
  let best = null;
  for (const h of hits) {
    // A verb usually precedes its object, so a verb after the term is slightly penalised.
    const distance = Math.min(...keywordPositions.map((a) => Math.abs(a - h.index) + (h.index > a ? 0.5 : 0)));
    if (distance > MAX_VERB_DISTANCE) continue;
    if (
      best === null ||
      distance < best.distance ||
      (distance === best.distance && rank[h.category] < rank[best.category])
    ) {
      best = { ...h, distance };
    }
  }
  if (best === null) return { stance: 'neutral', verb: null };
  return { stance: best.category, verb: best.verb };
}

/**
 * How the issue's stance relates to the decision's stance.
 *   opposing - the issue works against the decision
 *   aligned  - the issue supports the decision
 *   neutral  - no directional signal
 */
export function directionRelation(decisionStanceValue, issueStance) {
  if (issueStance === 'neutral') return 'neutral';
  if (decisionStanceValue === 'require') {
    if (issueStance === 'remove' || issueStance === 'change') return 'opposing';
    if (issueStance === 'keep') return 'aligned';
    return 'neutral';
  }
  // prohibit
  if (issueStance === 'add') return 'opposing';
  if (issueStance === 'remove' || issueStance === 'keep') return 'aligned';
  return 'neutral';
}

// ---------------------------------------------------------------------------
// Keywords and scoring
// ---------------------------------------------------------------------------

/** Parse a comma/semicolon/newline separated string (or array) into clean keywords. */
export function parseKeywords(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[,;\n]/);
  const seen = new Set();
  const out = [];
  for (const k of raw) {
    const v = String(k).toLowerCase().trim().replace(/\s+/g, ' ');
    if (v && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

/** Significant (non-stopword, non-numeric, non-directional) tokens from a title. */
export function titleTokens(title) {
  const seen = new Set();
  const out = [];
  for (const t of tokenize(title)) {
    if (t.length < 3 || /^\d+$/.test(t) || STOPWORDS.has(t)) continue;
    if (VERB_CATEGORY.has(stem(t)) || PROHIBIT_WORDS.has(t) || REQUIRE_WORDS.has(t)) continue;
    const s = stem(t);
    if (!seen.has(s)) {
      seen.add(s);
      out.push(t);
    }
  }
  return out;
}

/** Keywords to store: user supplied, or derived from the title when none are given. */
export function deriveKeywords(title, supplied) {
  const parsed = parseKeywords(supplied);
  if (parsed.length > 0) return parsed;
  return parseKeywords(titleTokens(title));
}

/** Positions (token indexes) where the stemmed keyword phrase occurs in stemmed tokens. */
function findPhrase(stemmedTokens, keyword) {
  const phrase = tokenize(keyword).map(stem);
  if (phrase.length === 0) return [];
  const positions = [];
  for (let i = 0; i + phrase.length <= stemmedTokens.length; i += 1) {
    if (phrase.every((p, j) => stemmedTokens[i + j] === p)) positions.push(i);
  }
  return positions;
}

/**
 * Overlap between a decision and a piece of issue text.
 * Returns matched keywords, matched title terms, both fractions and the token
 * positions of every match (used to anchor direction detection).
 */
export function scoreOverlap(decision, text) {
  const tokens = tokenize(text);
  const stemmed = tokens.map(stem);

  const keywords = parseKeywords(decision.keywords ?? []);
  const matchedKeywords = [];
  const positions = [];
  for (const k of keywords) {
    const found = findPhrase(stemmed, k);
    if (found.length > 0) {
      matchedKeywords.push(k);
      positions.push(...found);
    }
  }

  const terms = titleTokens(decision.title);
  const matchedTitleTerms = [];
  for (const t of terms) {
    const found = findPhrase(stemmed, t);
    if (found.length > 0) {
      matchedTitleTerms.push(t);
      positions.push(...found);
    }
  }

  return {
    tokens,
    matchedKeywords,
    matchedTitleTerms,
    keywordScore: keywords.length ? matchedKeywords.length / keywords.length : 0,
    titleScore: terms.length ? matchedTitleTerms.length / terms.length : 0,
    positions,
  };
}

/**
 * Relevance of the overlap.
 *   strong  - at least two thirds of the title terms, or 3+ keywords matched
 *   partial - 2+ keywords or at least half of the title terms
 *   weak    - a single title term / keyword
 *   none    - no overlap
 */
export function relevanceLevel(overlap) {
  const { matchedKeywords, matchedTitleTerms, titleScore } = overlap;
  if (matchedKeywords.length + matchedTitleTerms.length === 0) return 'none';
  if (titleScore >= 2 / 3 || matchedKeywords.length >= 3) return 'strong';
  if (matchedKeywords.length >= 2 || titleScore >= 0.5) return 'partial';
  return 'weak';
}

// ---------------------------------------------------------------------------
// Scope inheritance, file guards and rejected options
// ---------------------------------------------------------------------------

/** "payments/checkout" -> ["payments/checkout", "payments"]: a parent scope also governs its children. */
export function scopeChain(scope) {
  const parts = normalizeScope(scope)
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  const chain = [];
  for (let i = parts.length; i > 0; i -= 1) chain.push(parts.slice(0, i).join('/'));
  return chain;
}

function splitList(input) {
  return Array.isArray(input) ? input : String(input ?? '').split(/[\n,;]/);
}

function normalizePath(p) {
  return String(p ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .toLowerCase();
}

/** File paths from an agent: newline, comma or semicolon separated (or an array). */
export function parsePathList(input) {
  const out = [];
  for (const p of splitList(input)) {
    const v = String(p).trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (v && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 50);
}

/** Guards: path globs or identifiers a decision protects. Max 10, 120 chars each. */
export function parseGuards(input) {
  const out = [];
  for (const g of splitList(input)) {
    const v = String(g).trim().replace(/\\/g, '/').slice(0, 120);
    if (v && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 10);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Glob -> regular expression source: ** any depth, * within a segment, ? one character. */
function globSource(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i += 1;
        if (pattern[i + 1] === '/') {
          i += 1;
          out += '(?:.*/)?';
        } else out += '.*';
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else out += escapeRegExp(c);
  }
  return out;
}

/**
 * Which of a decision's guards does this change hit?
 *   pattern with "/"            path glob, matched at a segment boundary (relative or absolute paths)
 *   pattern with * or ? only    glob on the file name
 *   plain identifier            a path segment or file name (extension ignored), or a whole word in the change text
 * Returns [{pattern, target}]; empty when the decision has no guards.
 */
export function matchGuards(decision, { paths = [], text = '' } = {}) {
  const guards = decision.guards ?? [];
  if (guards.length === 0) return [];
  const entries = paths.map((orig) => ({ orig, norm: normalizePath(orig) }));
  const bare = (name) => name.replace(/\.[^.]+$/, '');
  const hits = [];
  for (const raw of guards) {
    const g = normalizePath(raw);
    if (!g) continue;
    let target = null;
    if (g.includes('/')) {
      const re = new RegExp(`(?:^|/)${globSource(g.replace(/^\//, ''))}$`);
      target = entries.find((e) => re.test(e.norm))?.orig ?? null;
    } else if (/[*?]/.test(g)) {
      const re = new RegExp(`^${globSource(g)}$`);
      target = entries.find((e) => re.test(e.norm.split('/').pop()))?.orig ?? null;
    } else {
      target = entries.find((e) => e.norm.split('/').some((seg) => seg === g || bare(seg) === g))?.orig ?? null;
      if (!target && new RegExp(`\\b${escapeRegExp(g)}\\b`, 'i').test(String(text))) target = 'the change description';
    }
    if (target) hits.push({ pattern: raw, target });
  }
  return hits;
}

/** Known scopes whose "/"-segments appear contiguously (extension stripped) in one of the paths. */
export function scopesForPaths(paths, scopes) {
  const segs = paths.map((p) =>
    normalizePath(p)
      .split('/')
      .map((s) => s.replace(/\.[^.]+$/, ''))
      .filter(Boolean),
  );
  const out = [];
  for (const scope of scopes) {
    const want = normalizeScope(scope).split('/').filter(Boolean);
    if (want.length === 0) continue;
    const hit = segs.some((s) => {
      for (let i = 0; i + want.length <= s.length; i += 1) {
        if (want.every((w, j) => s[i + j] === w)) return true;
      }
      return false;
    });
    if (hit && !out.includes(normalizeScope(scope))) out.push(normalizeScope(scope));
  }
  return out;
}

/**
 * Rejected options that the text proposes. An option matches when all of its
 * significant title tokens occur (stemmed) in the text.
 */
export function matchRejectedAlternatives(decision, text) {
  const alternatives = decision.alternatives ?? [];
  if (alternatives.length === 0) return [];
  const tokens = tokenize(text);
  const stemmed = tokens.map(stem);
  const hits = [];
  for (const alt of alternatives) {
    const terms = titleTokens(alt.option);
    if (terms.length === 0) continue;
    const positions = [];
    let all = true;
    for (const t of terms) {
      const found = findPhrase(stemmed, t);
      if (found.length === 0) {
        all = false;
        break;
      }
      positions.push(...found);
    }
    if (all) hits.push({ option: alt.option, reason: alt.reason, positions, tokens });
  }
  return hits;
}

const CONFIDENCE_TABLE = {
  strong: { opposing: 'high', neutral: 'medium', aligned: null },
  partial: { opposing: 'medium', neutral: 'low', aligned: null },
  weak: { opposing: 'low', neutral: null, aligned: null },
};

// ---------------------------------------------------------------------------
// Verdicts and explanations
// ---------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mar 2026" from an ISO timestamp (UTC so output is stable in tests). */
export function formatMonthYear(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown date';
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** First name of an owner ("Maria Chen" -> "Maria"). */
export function ownerShortName(owner) {
  const name = owner?.displayName || owner?.accountId || 'unknown owner';
  return String(name).split(/\s+/)[0];
}

/** Short action phrase for the issue stance. */
const STANCE_PHRASE = {
  remove: 'removing or disabling',
  change: 'changing',
  add: 'adding',
  keep: 'keeping',
};

/** "checkout retry" from ["checkout", "retry", "retries"]: unique by stem, max 2 terms. */
function subjectPhrase(terms, fallback) {
  const seen = new Set();
  const out = [];
  for (const t of terms) {
    const key = tokenize(t).map(stem).join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out.length > 0 ? out.slice(0, 2).join(' ') : fallback;
}

/**
 * Templated, human-readable explanation. Never free-form: the same inputs
 * always produce the same string.
 */
export function buildExplanation({ decision, conflicts, confidence, relation, stance, matchedKeywords, guard = null, deadOption = null }) {
  const cite = `${decision.id} ('${decision.title}', ${ownerShortName(decision.owner)}, ${formatMonthYear(decision.createdAt)})`;
  const owner = ownerShortName(decision.owner);
  if (guard) {
    return `This change touches ${guard.target}, which is guarded by active decision ${cite}. Matched guard: ${guard.pattern}. Confidence: high. Talk to ${owner} or supersede the decision before proceeding.`;
  }
  if (deadOption) {
    const why = deadOption.reason ? `: ${deadOption.reason}` : '';
    return `This issue proposes ${deadOption.option}, which was considered and rejected in active decision ${cite}${why}. Confidence: ${confidence}. Talk to ${owner} or supersede the decision before proceeding.`;
  }
  const terms = matchedKeywords.length > 0 ? matchedKeywords.join(', ') : 'none';
  if (conflicts) {
    const action = STANCE_PHRASE[stance.stance] ?? 'touching';
    const subject = subjectPhrase(matchedKeywords, decision.scope);
    const lead =
      relation === 'opposing'
        ? `This issue proposes ${action} ${subject} behavior, which conflicts with active decision`
        : `This issue touches ${subject}, which overlaps active decision`;
    return `${lead} ${cite}. Matched terms: ${terms}. Confidence: ${confidence}. Talk to ${ownerShortName(decision.owner)} or supersede the decision before proceeding.`;
  }
  if (relation === 'aligned') {
    return `This issue appears consistent with active decision ${cite}. Matched terms: ${terms}.`;
  }
  if (matchedKeywords.length === 0) {
    return `Active decision ${cite} is on file for this scope, but this issue shares no terms with it.`;
  }
  return `Active decision ${cite} is on file for this scope. Overlap with this issue is too weak to flag (matched terms: ${terms}).`;
}

/**
 * Evaluate one decision against one piece of issue text.
 * @returns {{decisionId, conflicts, confidence, matchedKeywords, direction, relevance, explanation}}
 */
export function evaluateDecision(decision, text, ctx = {}) {
  const overlap = scoreOverlap(decision, text);
  const relevance = relevanceLevel(overlap);
  const matchedKeywords = [...new Set([...overlap.matchedKeywords, ...overlap.matchedTitleTerms])];
  const stance = classifyIssueStance(overlap.tokens, overlap.positions);
  let relation = relevance === 'none' ? 'neutral' : directionRelation(decisionStance(decision.title), stance.stance);

  let confidence = relevance === 'none' ? null : (CONFIDENCE_TABLE[relevance]?.[relation] ?? null);
  // A "weak" overlap only counts when the matched term is part of the title.
  if (relevance === 'weak' && overlap.matchedTitleTerms.length === 0) confidence = null;

  // A guarded file is the most precise signal there is, whatever the words say.
  const guard = matchGuards(decision, { paths: ctx.filePaths ?? [], text })[0] ?? null;

  // Proposing an option the decision already rejected. Removing or keeping it is not a re-proposal.
  let deadOption = null;
  let deadConfidence = null;
  for (const hit of matchRejectedAlternatives(decision, text)) {
    const s = classifyIssueStance(hit.tokens, hit.positions);
    if (!['add', 'change', 'neutral'].includes(s.stance)) continue;
    deadOption = { option: hit.option, reason: hit.reason };
    deadConfidence = s.stance === 'neutral' ? 'medium' : 'high';
    break;
  }

  if (guard) {
    confidence = 'high';
    relation = 'opposing';
  } else if (deadOption && (confidence === null || CONFIDENCE_RANK[deadConfidence] > CONFIDENCE_RANK[confidence])) {
    confidence = deadConfidence;
    if (deadConfidence === 'high') relation = 'opposing';
  }

  const conflicts = confidence !== null;
  const explanation = buildExplanation({
    decision,
    conflicts,
    confidence: confidence ?? 'low',
    relation,
    stance,
    matchedKeywords,
    guard,
    deadOption: guard ? null : deadOption,
  });

  return {
    decisionId: decision.id,
    conflicts,
    confidence: confidence ?? 'low',
    matchedKeywords,
    direction: { issue: stance.stance, verb: stance.verb, relation },
    relevance,
    matchedOn: guard ? 'path' : deadOption ? 'rejected-alternative' : 'keyword',
    guard,
    deadOption: guard ? null : deadOption,
    explanation,
  };
}

const CONFIDENCE_RANK = { high: 3, medium: 2, low: 1 };

/** Sort verdict entries: conflicts first, then by confidence, then by DEC number. */
export function compareVerdicts(a, b) {
  if (a.verdict.conflicts !== b.verdict.conflicts) return a.verdict.conflicts ? -1 : 1;
  const c = (CONFIDENCE_RANK[b.verdict.confidence] ?? 0) - (CONFIDENCE_RANK[a.verdict.confidence] ?? 0);
  if (c !== 0) return c;
  return decisionNumber(a.decision.id) - decisionNumber(b.decision.id);
}

export function decisionNumber(id) {
  const m = /^DEC-(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/**
 * Evaluate all given decisions for an issue. Only active decisions are
 * considered; an empty set yields the "no decisions on file" trust message.
 */
export function evaluateAll(decisions, text, scope, ctx = {}) {
  const active = decisions.filter((d) => d.status === 'active');
  if (active.length === 0) {
    return {
      scope: normalizeScope(scope),
      hasDecisions: false,
      conflicts: [],
      others: [],
      message: ctx.filePaths?.length ? 'No decisions on file for this scope or these files.' : 'No decisions on file for this scope.',
    };
  }
  const entries = active
    .map((decision) => ({ decision, verdict: evaluateDecision(decision, text, ctx) }))
    .sort(compareVerdicts);
  const conflicts = entries.filter((e) => e.verdict.conflicts);
  const others = entries.filter((e) => !e.verdict.conflicts);
  const message =
    conflicts.length > 0
      ? `${conflicts.length} active decision${conflicts.length === 1 ? '' : 's'} may conflict with this change.`
      : `${active.length} active decision${active.length === 1 ? '' : 's'} on file for this scope; none appear to conflict.`;
  return { scope: normalizeScope(scope), hasDecisions: true, conflicts, others, message };
}

/** Accept a date or a free-text condition, and keep it short. */
export function sanitizeReviewWhen(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  return raw.slice(0, 200);
}

/** Accept an ISO date (YYYY-MM-DD) and normalize it; empty when unparseable. */
export function sanitizeReviewByDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const d = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : raw;
}

/**
 * Freshness state of an active decision, comparing reviewBy (optional ISO date)
 * against `now` (ISO timestamp). Superseded decisions are never stale: they
 * are history and were deliberately replaced.
 *   fresh  - no review date, or it has not arrived yet
 *   stale  - the review date has passed
 */
export function freshness(decision, now = new Date().toISOString()) {
  if (decision.status !== 'active') return 'fresh';
  const by = decision.reviewBy || '';
  if (!by) return 'fresh';
  return by <= now.slice(0, 10) ? 'stale' : 'fresh';
}

/** Short human phrase for a review condition ("revisit after the Q3 audit"). */
export function reviewWhenPhrase(decision) {
  if (decision.reviewWhen) return `Revisit when: ${decision.reviewWhen}`;
  return '';
}

/** Compact view of superseded decisions, so agents see that a guard was replaced. */
export function supersededHistory(decisions) {
  return decisions
    .filter((d) => d.status === 'superseded')
    .map((d) => ({
      decisionId: d.id,
      title: d.title,
      owner: d.owner?.displayName ?? '',
      rationale: d.rationale,
      supersededBy: d.supersededBy,
      supersededAt: d.supersededAt,
    }));
}

// ---------------------------------------------------------------------------
// Decision record helpers (pure)
// ---------------------------------------------------------------------------

/** Keep only well-formed http(s) evidence links. */
export function sanitizeEvidence(evidence) {
  if (!Array.isArray(evidence)) return [];
  const out = [];
  for (const e of evidence) {
    const url = String(e?.url ?? '').trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url)) continue;
    const label = String(e?.label ?? '').trim() || url;
    out.push({ url, label });
  }
  return out;
}

/**
 * Rejected alternatives: [{option, reason}] kept as-is when given, or parsed
 * from a compact "option: reason" per-line string. Empty entries are dropped.
 */
export function parseAlternatives(input) {
  const list = Array.isArray(input)
    ? input
    : String(input ?? '')
        .split(/\n+/)
        .map((line) => {
          const i = line.indexOf(':');
          return i === -1 ? { option: line, reason: '' } : { option: line.slice(0, i), reason: line.slice(i + 1) };
        });
  const out = [];
  for (const a of list) {
    const option = String(a?.option ?? '').trim();
    if (!option) continue;
    out.push({ option: option.slice(0, 120), reason: String(a?.reason ?? '').trim().slice(0, 300) });
  }
  return out.slice(0, 5);
}

/** Build the evidence array from flat fields (evidence1Url, evidence1Label, ...). */
export function evidenceFromFlat(values, count = 2) {
  const list = [];
  for (let i = 1; i <= count; i += 1) {
    list.push({ url: values?.[`evidence${i}Url`], label: values?.[`evidence${i}Label`] });
  }
  return sanitizeEvidence(list);
}

export function buildDecisionRecord(input, id, now) {
  const title = String(input.title ?? '').trim();
  const scope = normalizeScope(input.scope);
  if (!title) throw new Error('A decision needs a title.');
  if (!scope) throw new Error('A decision needs a scope.');
  const accountId = String(input.owner?.accountId ?? '').trim();
  const displayName = String(input.owner?.displayName ?? '').trim() || accountId || 'Unknown owner';
  return {
    id,
    title,
    scope,
    status: 'active',
    owner: { accountId, displayName },
    rationale: String(input.rationale ?? '').trim(),
    evidence: sanitizeEvidence(input.evidence),
    supersededBy: null,
    createdAt: now,
    supersededAt: null,
    keywords: deriveKeywords(title, input.keywords),
    supersedes: input.supersedes ?? null,
    supersedeReason: input.supersedeReason ?? null,
    alternatives: parseAlternatives(input.alternatives),
    guards: parseGuards(input.guards),
    reviewWhen: sanitizeReviewWhen(input.reviewWhen),
    reviewBy: sanitizeReviewByDate(input.reviewBy),
  };
}

export function markSuperseded(decision, newId, now) {
  if (decision.status !== 'active') {
    throw new Error(`${decision.id} is already superseded (by ${decision.supersededBy}).`);
  }
  return { ...decision, status: 'superseded', supersededBy: newId, supersededAt: now };
}

/** Free-text search used by list-decisions `query`. Every query token must appear somewhere. */
export function matchesQuery(decision, query) {
  const q = tokenize(query).map(stem).filter((t) => t.length > 1 && !STOPWORDS.has(t));
  if (q.length === 0) return true;
  const hay = new Set(
    tokenize([decision.title, decision.rationale, decision.scope, ...(decision.keywords ?? [])].join(' ')).map(stem),
  );
  return q.every((t) => hay.has(t));
}

/** Compact one-line summary an agent can quote. */
export function summarizeDecision(decision) {
  const evidence = (decision.evidence ?? []).map((e) => `${e.label} (${e.url})`).join('; ');
  const status = decision.status === 'active' ? 'active' : `superseded by ${decision.supersededBy}`;
  const alts = (decision.alternatives ?? []).map((a) => `${a.option}${a.reason ? ` (${a.reason})` : ''}`).join('; ');
  const review =
    decision.reviewWhen || decision.reviewBy
      ? `. Review when: ${decision.reviewWhen || decision.reviewBy}${decision.reviewBy ? ` (date ${decision.reviewBy})` : ''}`
      : '';
  const guards = (decision.guards ?? []).join(', ');
  return `${decision.id} [${status}] '${decision.title}' - scope ${decision.scope}, owner ${decision.owner?.displayName}, ${formatMonthYear(decision.createdAt)}. Rationale: ${decision.rationale || 'not recorded'}${alts ? `. Rejected: ${alts}` : ''}${guards ? `. Guards: ${guards}` : ''}${evidence ? `. Evidence: ${evidence}` : ''}${review}.`;
}

/**
 * Machine-readable summary of a conflict check for agents.
 *   block   at least one high-confidence conflict: stop and ask the owner
 *   review  lower-confidence overlap: tell the user and confirm
 *   clear   nothing to flag
 * Inputs are the flattened entries the actions return ({decisionId, owner, confidence}).
 */
export function verdictAndNextActions(flatConflicts, flatOthers, scope) {
  const top = flatConflicts[0];
  if (flatConflicts.some((c) => c.confidence === 'high')) {
    return {
      verdict: 'block',
      nextActions: [
        {
          action: 'stop-and-ask-owner',
          decisionId: top.decisionId,
          owner: top.owner,
          detail: `Do not proceed silently. Raise this with ${top.owner} and show them ${top.decisionId}.`,
        },
        { tool: 'list-decisions', args: { scope }, when: 'you need the full rationale and rejected alternatives' },
        {
          tool: 'supersede-decision',
          args: { decisionId: top.decisionId },
          requires: 'owner agreement and a written reason',
          when: 'only if the change is intended',
        },
      ],
    };
  }
  if (flatConflicts.length > 0) {
    return {
      verdict: 'review',
      nextActions: [
        {
          action: 'tell-the-user',
          decisionId: top.decisionId,
          owner: top.owner,
          detail: `Possible overlap with ${top.decisionId}. Mention it and confirm with the user before proceeding.`,
        },
        { tool: 'list-decisions', args: { scope }, when: 'you need the full rationale' },
      ],
    };
  }
  return { verdict: 'clear', nextActions: [] };
}

// ---------------------------------------------------------------------------
// Jira helpers (pure)
// ---------------------------------------------------------------------------

/** Flatten an Atlassian Document Format node (or plain string) to text. */
export function adfToText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join(' ');
  let out = '';
  if (typeof node.text === 'string') out += node.text;
  if (node.type === 'hardBreak') out += '\n';
  if (Array.isArray(node.content)) out += node.content.map(adfToText).join(node.type === 'doc' ? '\n' : '');
  if (['paragraph', 'heading', 'listItem', 'codeBlock'].includes(node.type)) out += '\n';
  return out;
}

/**
 * Derive a decision scope from issue fields: first component, then a
 * `scope:<name>` label, otherwise empty (the caller decides on a fallback).
 */
export function deriveScope(fields) {
  const component = fields?.components?.[0]?.name;
  if (component) return normalizeScope(component);
  const label = (fields?.labels ?? []).find((l) => /^scope:/i.test(l));
  if (label) return normalizeScope(label.replace(/^scope:/i, ''));
  return '';
}
