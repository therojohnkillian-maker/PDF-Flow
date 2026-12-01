/** Text clean-up and sentence segmentation shared by the PDF and EPUB pipelines. */

const LIGATURES: Record<string, string> = {
  'ﬀ': 'ff',
  'ﬁ': 'fi',
  'ﬂ': 'fl',
  'ﬃ': 'ffi',
  'ﬄ': 'ffl',
  'ﬅ': 'st',
  'ﬆ': 'st',
};

export function cleanText(input: string): string {
  return input
    .replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c)
    .replace(/­/g, '') // soft hyphen
    .replace(/[​-‍﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const MAX_SENTENCE = 320;

type SegmenterLike = { segment(input: string): Iterable<{ segment: string }> };
let segmenter: SegmenterLike | null | undefined;
function getSegmenter(): SegmenterLike | null {
  if (segmenter !== undefined) return segmenter;
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: object) => SegmenterLike }).Segmenter;
  segmenter = Seg ? new Seg('en', { granularity: 'sentence' }) : null;
  return segmenter;
}

const ABBREV = /\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No|Vol|pp|cf|Inc|Ltd|Co)\.$/i;

function regexSplit(text: string): string[] {
  const parts = text.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)/g) ?? [text];
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Split long sentences at clause boundaries so narration chunks stay manageable. */
function splitLong(sentence: string): string[] {
  if (sentence.length <= MAX_SENTENCE) return [sentence];
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_SENTENCE) {
    const window = rest.slice(0, MAX_SENTENCE);
    let cut = Math.max(window.lastIndexOf('; '), window.lastIndexOf(': '), window.lastIndexOf(', '), window.lastIndexOf(' — '));
    if (cut < MAX_SENTENCE * 0.4) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = MAX_SENTENCE;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function splitSentences(text: string): string[] {
  const clean = cleanText(text);
  if (!clean) return [];
  const seg = getSegmenter();
  let raw: string[] = seg ? Array.from(seg.segment(clean), (s) => s.segment.trim()).filter(Boolean) : regexSplit(clean);
  // Re-join splits caused by common abbreviations ("Dr. Okafor").
  const merged: string[] = [];
  for (const s of raw) {
    const prev = merged[merged.length - 1];
    if (prev && (ABBREV.test(prev) || /^[a-z]/.test(s) || prev.length < 3)) merged[merged.length - 1] = `${prev} ${s}`;
    else merged.push(s);
  }
  raw = merged;
  return raw.flatMap(splitLong);
}

export function excerpt(text: string, max = 140): string {
  const t = cleanText(text);
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
