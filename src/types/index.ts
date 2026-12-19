export type BookFormat = 'pdf' | 'epub';

export type BlockType = 'h1' | 'h2' | 'h3' | 'p' | 'quote' | 'li';

/** A reflowable unit of text. Sentences are the unit of narration and highlighting. */
export interface Block {
  type: BlockType;
  sentences: string[];
  /** Zero-based PDF page this block starts on (PDF only). */
  page?: number;
}

export interface Chapter {
  title: string;
  blocks: Block[];
  /** Zero-based first PDF page of the chapter (PDF only). */
  page?: number;
}

export interface BookContent {
  id: string;
  chapters: Chapter[];
}

export interface BookMeta {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  fileName: string;
  size: number;
  addedAt: number;
  lastOpenedAt?: number;
  coverUrl?: string;
  pageCount?: number;
  chapterCount: number;
  sentenceCount: number;
  /** False when a PDF has no extractable text (usually a scan). */
  hasText: boolean;
  /** The text was read from a scanned PDF with OCR on this device. */
  ocr?: boolean;
  /** Pages OCR found no readable text on (blank, or too faint), which were left out. */
  ocrSkippedPages?: number;
  /** 0..1 */
  progress: number;
  /** Was the book last used for listening rather than reading? */
  lastMode?: 'read' | 'listen';
}

/** A sentence address inside a book. */
export interface Loc {
  chapter: number;
  block: number;
  sentence: number;
}

export interface Position extends Loc {
  bookId: string;
  pdfPage?: number;
  viewMode?: 'reading' | 'original';
  /** Seconds into the current sentence's audio, for resuming narration. */
  audioOffset?: number;
  updatedAt: number;
}

export interface Bookmark extends Loc {
  id: string;
  bookId: string;
  pdfPage?: number;
  chapterTitle: string;
  excerpt: string;
  createdAt: number;
}

export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export interface Highlight extends Loc {
  id: string;
  bookId: string;
  excerpt: string;
  /** Missing on highlights saved before colours existed; treat as yellow. */
  color?: HighlightColor;
  createdAt: number;
}

/** A note attached to a passage (one or more consecutive sentences). */
export interface Note extends Loc {
  id: string;
  bookId: string;
  /** Sentence keys ("c:b:s") the note covers, in reading order. */
  keys: string[];
  quote: string;
  text: string;
  color: HighlightColor;
  chapterTitle: string;
  pdfPage?: number;
  createdAt: number;
  updatedAt: number;
}

export interface SummaryPoint extends Loc {
  text: string;
}

export interface ChapterSummary {
  chapter: number;
  title: string;
  sentences: SummaryPoint[];
  keyTerms: string[];
  wordCount: number;
}

export interface BookSummary {
  bookId: string;
  version: number;
  createdAt: number;
  wordCount: number;
  keyTopics: { term: string; count: number }[];
  keyPoints: SummaryPoint[];
  chapters: ChapterSummary[];
}

export type ReadingTheme = 'light' | 'sepia' | 'dark';
export type FontChoice = 'literata' | 'lora' | 'inter' | 'georgia';
export type EngineChoice = 'auto' | 'kokoro' | 'webspeech' | 'piper' | 'kitten';
export type DeviceChoice = 'auto' | 'webgpu' | 'wasm';

export interface Settings {
  userName: string;
  theme: ReadingTheme;
  fontFamily: FontChoice;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  contentWidth: number;
  margins: number;
  align: 'left' | 'justify';
  engine: EngineChoice;
  kokoroDevice: DeviceChoice;
  kokoroVoice: string;
  /** Piper voice (each is its own model download). */
  piperVoice: string;
  kittenVoice: string;
  webVoiceURI: string;
  speed: number;
  volume: number;
  autoScroll: boolean;
  continuousPlayback: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  userName: '',
  theme: 'light',
  fontFamily: 'literata',
  fontSize: 19,
  lineHeight: 1.7,
  paragraphSpacing: 0.9,
  contentWidth: 68,
  margins: 48,
  align: 'left',
  engine: 'auto',
  kokoroDevice: 'auto',
  kokoroVoice: 'af_heart',
  piperVoice: 'en_US-hfc_female-medium',
  kittenVoice: 'Bella',
  webVoiceURI: '',
  speed: 1,
  volume: 1,
  autoScroll: true,
  continuousPlayback: true,
};

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3] as const;

export interface VoiceInfo {
  id: string;
  name: string;
  /** e.g. "American English" */
  accent: string;
  gender: 'Female' | 'Male' | 'Unknown';
  engine: 'kokoro' | 'webspeech' | 'piper' | 'kitten';
  grade?: string;
}
