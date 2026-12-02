/**
 * On-device extractive summariser. No network, no model download.
 *
 * Each sentence becomes a TF-IDF vector. A chapter's summary is the set of sentences closest to the
 * chapter's centroid (what the chapter is "about"), chosen with Maximal Marginal Relevance so the
 * picks don't repeat each other, then put back in reading order. Book-level key points do the same
 * against the whole book. Key topics are the most distinctive words and two-word phrases.
 */
import type { BookContent, BookSummary, ChapterSummary, SummaryPoint } from '../../types';

export const SUMMARY_VERSION = 1;

const STOP = new Set(
  `a about above after again against all almost also although am among an and another any are around as at away back be became because become been before being below between both but by can cannot could did do does doing done down during each either else enough even ever every few for from further get gets getting give given go goes going gone got had has have having he her here hers herself him himself his how however i if in into is it its itself just know known last least less let like made make makes making many may me might mine more most much must my myself near need neither never new next no nor not nothing now of off often oh ok on once one only onto or other others otherwise our ours ourselves out over own per perhaps put quite rather really said same say says see seem seemed seems seen shall she should since so some something sometimes still such than that the their theirs them themselves then there therefore these they thing things this those though through thus to together too took toward towards under until up upon us use used using very via was way we well went were what whatever when where whether which while who whole whom whose why will with within without would yes yet you your yours yourself yourselves first second third two three four five six seven eight nine ten chapter part page section figure table et al`.split(
    /\s+/,
  ),
);

function stem(w: string): string {
  if (w.length <= 4) return w;
  if (w.endsWith('ies') && w.length > 5) return `${w.slice(0, -3)}y`;
  if (w.endsWith('sses')) return w.slice(0, -2);
  for (const suf of ['ational', 'ization', 'fulness', 'iveness', 'ments', 'ingly', 'ement', 'ment', 'ness', 'ings', 'edly', 'ing', 'ers', 'ies', 'ed', 'er', 'ly', 'es', 's']) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) return w.slice(0, -suf.length);
  }
  return w;
}

interface Sent {
  text: string;
  chapter: number;
  block: number;
  sentence: number;
  stems: string[];
  firstInBlock: boolean;
  firstInChapter: boolean;
  words: number;
  vec?: Map<string, number>;
  norm?: number;
}

const WORD_RE = /[\p{L}][\p{L}'’-]*/gu;

function tokenize(text: string, surface: Map<string, Map<string, number>>) {
  const stems: string[] = [];
  const seq: (string | null)[] = []; // null marks a stopword gap (for phrase detection)
  let words = 0;
  for (const m of text.matchAll(WORD_RE)) {
    words++;
    const raw = m[0].replace(/[’']s$/i, '').replace(/[’'-]+$/, '');
    const w = raw.toLowerCase();
    if (w.length < 3 || STOP.has(w)) {
      seq.push(null);
      continue;
    }
    const st = stem(w);
    stems.push(st);
    seq.push(st);
    let forms = surface.get(st);
    if (!forms) surface.set(st, (forms = new Map()));
    forms.set(raw, (forms.get(raw) ?? 0) + 1);
  }
  return { stems, seq, words };
}

function cosine(a: Map<string, number>, an: number, b: Map<string, number>, bn: number) {
  if (!an || !bn) return 0;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  let dot = 0;
  small.forEach((v, k) => {
    const o = big.get(k);
    if (o) dot += v * o;
  });
  return dot / (an * bn);
}

const normOf = (v: Map<string, number>) => Math.sqrt([...v.values()].reduce((n, x) => n + x * x, 0));

/** Penalties for sentences that read badly out of context. */
function quality(s: Sent): number {
  let q = 1;
  if (s.words < 7) q *= 0.35;
  else if (s.words < 11) q *= 0.75;
  if (s.words > 55) q *= 0.75;
  if (/^(this|that|these|those|it|he|she|they|but|and|so|or|then|also|however|here|there|such)\b/i.test(s.text)) q *= 0.82;
  if (/\?$/.test(s.text)) q *= 0.8;
  if (/^\(?[a-z0-9ivx]{1,3}[).]\s/i.test(s.text) || /^[a-z]/.test(s.text)) q *= 0.6; // list fragment or mid-sentence
  if ((s.text.match(/\d/g)?.length ?? 0) > s.text.length * 0.15) q *= 0.6;
  if (/^[“"'‘]/.test(s.text)) q *= 0.75; // dialogue
  if (!/[.!?…"”')\]]$/.test(s.text)) q *= 0.85; // fragment
  return q;
}

/** Maximal Marginal Relevance: balance relevance against similarity to what's already picked. */
function mmr(cands: { s: Sent; score: number }[], k: number, lambda = 0.72): Sent[] {
  const picked: Sent[] = [];
  const pool = [...cands];
  const max = Math.max(...pool.map((c) => c.score), 1e-9);
  while (picked.length < k && pool.length) {
    let bestI = 0;
    let best = -Infinity;
    pool.forEach((c, i) => {
      const red = picked.length ? Math.max(...picked.map((p) => cosine(c.s.vec!, c.s.norm!, p.vec!, p.norm!))) : 0;
      const v = lambda * (c.score / max) - (1 - lambda) * red;
      if (v > best) {
        best = v;
        bestI = i;
      }
    });
    const [c] = pool.splice(bestI, 1);
    // Skip near-duplicates outright.
    if (!picked.some((p) => cosine(c.s.vec!, c.s.norm!, p.vec!, p.norm!) > 0.8)) picked.push(c.s);
  }
  return picked;
}

const point = (s: Sent): SummaryPoint => ({ chapter: s.chapter, block: s.block, sentence: s.sentence, text: s.text });
const byPosition = (a: Sent, b: Sent) => a.chapter - b.chapter || a.block - b.block || a.sentence - b.sentence;

export function summarize(bookId: string, content: BookContent, onProgress?: (f: number) => void): BookSummary {
  const surface = new Map<string, Map<string, number>>();
  const sents: Sent[] = [];
  const chapterSents: Sent[][] = content.chapters.map(() => []);
  const chapterWords: number[] = content.chapters.map(() => 0);
  const chapterTf: Map<string, number>[] = content.chapters.map(() => new Map());
  const bookTf = new Map<string, number>();
  const df = new Map<string, number>(); // sentences containing the stem
  const chapterDf = new Map<string, number>(); // chapters containing the stem
  const bigrams = new Map<string, number>();
  const titleStems = content.chapters.map((c) => new Set(tokenize(c.title, new Map()).stems));

  content.chapters.forEach((ch, ci) => {
    let first = true;
    ch.blocks.forEach((b, bi) => {
      b.sentences.forEach((text, si) => {
        const { stems, seq, words } = tokenize(text, surface);
        chapterWords[ci] += words;
        if (b.type.startsWith('h')) return; // headings are not summary candidates
        for (let i = 1; i < seq.length; i++) if (seq[i] && seq[i - 1] && seq[i] !== seq[i - 1]) bigrams.set(`${seq[i - 1]} ${seq[i]}`, (bigrams.get(`${seq[i - 1]} ${seq[i]}`) ?? 0) + 1);
        const s: Sent = { text, chapter: ci, block: bi, sentence: si, stems, firstInBlock: si === 0, firstInChapter: first, words };
        first = false;
        sents.push(s);
        chapterSents[ci].push(s);
        new Set(stems).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1));
        stems.forEach((t) => {
          chapterTf[ci].set(t, (chapterTf[ci].get(t) ?? 0) + 1);
          bookTf.set(t, (bookTf.get(t) ?? 0) + 1);
        });
      });
    });
    chapterTf[ci].forEach((_, t) => chapterDf.set(t, (chapterDf.get(t) ?? 0) + 1));
    onProgress?.(((ci + 1) / content.chapters.length) * 0.4);
  });

  const N = Math.max(sents.length, 1);
  const C = content.chapters.length;
  const idf = (t: string) => Math.log((N + 1) / ((df.get(t) ?? 0) + 1)) + 0.5;
  for (const s of sents) {
    const v = new Map<string, number>();
    s.stems.forEach((t) => v.set(t, (v.get(t) ?? 0) + 1));
    v.forEach((tf, t) => v.set(t, (1 + Math.log(tf)) * idf(t)));
    s.vec = v;
    s.norm = normOf(v);
  }

  const centroid = (tf: Map<string, number>) => {
    const v = new Map<string, number>();
    tf.forEach((n, t) => {
      if ((df.get(t) ?? 0) >= 2 || tf.size < 60) v.set(t, (1 + Math.log(n)) * idf(t));
    });
    return { v, n: normOf(v) };
  };

  const display = (st: string) => {
    const forms = surface.get(st);
    if (!forms) return st;
    let best = st;
    let bestN = -1;
    forms.forEach((n, f) => {
      // Prefer lowercase unless the word is mostly capitalised (a name).
      const adj = n + (f === f.toLowerCase() ? 0.5 : 0);
      if (adj > bestN) {
        bestN = adj;
        best = f;
      }
    });
    return best;
  };

  // ---------- Chapter summaries ----------
  const scored = new Map<Sent, number>();
  const chapters: ChapterSummary[] = content.chapters.map((ch, ci) => {
    const list = chapterSents[ci];
    const { v, n } = centroid(chapterTf[ci]);
    const cands = list
      .map((s) => {
        let score = cosine(s.vec!, s.norm!, v, n) * quality(s);
        if (s.firstInChapter) score *= 1.15;
        else if (s.firstInBlock) score *= 1.04;
        if (s.stems.some((t) => titleStems[ci].has(t))) score *= 1.1;
        scored.set(s, score);
        return { s, score };
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);
    const k = list.length <= 3 ? list.length : Math.min(7, Math.max(2, Math.round(Math.sqrt(list.length) * 0.6)));
    const picks = mmr(cands.slice(0, 80), k).sort(byPosition);

    // Distinctive terms: frequent here, rare in other chapters.
    const terms = [...chapterTf[ci].entries()]
      .filter(([t, f]) => f >= 2 && t.length > 3)
      .map(([t, f]) => ({ t, w: f * (C > 1 ? Math.log((C + 1) / (chapterDf.get(t) ?? 1)) + 0.2 : idf(t)) }))
      .sort((a, b) => b.w - a.w)
      .slice(0, 6)
      .map((x) => display(x.t));

    onProgress?.(0.4 + ((ci + 1) / C) * 0.45);
    return { chapter: ci, title: ch.title, sentences: picks.map(point), keyTerms: terms, wordCount: chapterWords[ci] };
  });

  // ---------- Book key points ----------
  const book = centroid(bookTf);
  const pool: { s: Sent; score: number }[] = [];
  chapterSents.forEach((list) => {
    const local = list
      .map((s) => ({ s, score: (0.55 * (scored.get(s) ?? 0) + 0.45 * cosine(s.vec!, s.norm!, book.v, book.n)) * quality(s) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    pool.push(...local);
  });
  // Weight chapters by size so a one-line chapter can't dominate.
  const maxWords = Math.max(...chapterWords, 1);
  pool.forEach((c) => (c.score *= 0.6 + 0.4 * Math.sqrt(chapterWords[c.s.chapter] / maxWords)));
  pool.sort((a, b) => b.score - a.score);
  const kp = Math.min(10, Math.max(Math.min(5, sents.length), Math.round(Math.sqrt(C) * 2.5)));
  const keyPoints = mmr(pool.slice(0, 150), kp, 0.65).map(point);

  // ---------- Key topics (words and two-word phrases) ----------
  const minDf = sents.length > 40 ? 3 : 2;
  const uni = [...bookTf.entries()]
    .filter(([t, f]) => f >= minDf && (df.get(t) ?? 0) >= minDf && t.length > 3)
    .map(([t, f]) => ({ key: t, label: display(t), count: f, w: f * Math.log(1 + N / (df.get(t) ?? 1)) * (C > 1 ? 0.6 + 0.4 * ((chapterDf.get(t) ?? 1) / C) : 1) }));
  const bi = [...bigrams.entries()]
    .filter(([, f]) => f >= Math.max(2, minDf))
    .map(([k, f]) => {
      const [a, b] = k.split(' ');
      return { key: k, label: `${display(a)} ${display(b)}`, count: f, w: f * 1.6 * ((Math.log(1 + N / (df.get(a) ?? 1)) + Math.log(1 + N / (df.get(b) ?? 1))) / 2), parts: [a, b] };
    })
    .sort((x, y) => y.w - x.w)
    .slice(0, 6);
  const covered = new Set<string>();
  bi.forEach((b) => b.parts.forEach((p) => {
    if ((bookTf.get(p) ?? 0) < b.count * 1.8) covered.add(p);
  }));
  const keyTopics = [...bi, ...uni.filter((u) => !covered.has(u.key))]
    .sort((x, y) => y.w - x.w)
    .slice(0, 14)
    .map((x) => ({ term: x.label, count: x.count }));

  onProgress?.(1);
  return {
    bookId,
    version: SUMMARY_VERSION,
    createdAt: Date.now(),
    wordCount: chapterWords.reduce((a, b) => a + b, 0),
    keyTopics,
    keyPoints,
    chapters,
  };
}
