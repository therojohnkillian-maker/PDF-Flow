/**
 * EPUB 2/3 parser. Reads the OPF package, follows the spine, and turns each XHTML document
 * into headings and paragraphs. The table of contents (EPUB 3 nav or EPUB 2 NCX) names chapters.
 */
import JSZip from 'jszip';
import type { Block, BlockType, Chapter } from '../../types';
import { cleanText, splitSentences } from '../../utils/text';

export interface EpubResult {
  title: string;
  author: string;
  chapters: Chapter[];
  coverUrl?: string;
}

const BLOCK_TAGS: Record<string, BlockType> = {
  h1: 'h1',
  h2: 'h2',
  h3: 'h3',
  h4: 'h3',
  h5: 'h3',
  h6: 'h3',
  p: 'p',
  li: 'li',
  dt: 'p',
  dd: 'p',
  pre: 'p',
  figcaption: 'p',
  caption: 'p',
  blockquote: 'quote',
  address: 'p',
};
const SKIP_TAGS = new Set(['script', 'style', 'head', 'svg', 'math', 'img', 'audio', 'video', 'object', 'iframe', 'noscript', 'rt', 'rp', 'sup', 'table']);
const CONTAINER_HINT = new Set(['div', 'section', 'article', 'main', 'body', 'aside', 'header', 'footer', 'ul', 'ol', 'dl', 'figure', 'nav', 'blockquote', 'span', 'a']);

function resolvePath(base: string, href: string): string {
  const clean = decodeURIComponent(href.split('#')[0]);
  if (clean.startsWith('/')) return clean.slice(1);
  const parts = base.split('/');
  parts.pop();
  for (const seg of clean.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

function parseXml(text: string, type: DOMParserSupportedType = 'application/xml'): Document {
  const doc = new DOMParser().parseFromString(text, type);
  if (doc.getElementsByTagName('parsererror').length && type !== 'text/html') {
    return new DOMParser().parseFromString(text, 'text/html');
  }
  return doc;
}

const byLocal = (root: Document | Element, name: string) =>
  Array.from(root.getElementsByTagName('*')).filter((el) => (el.localName || el.nodeName).toLowerCase() === name);

function hasBlockDescendant(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    const tag = child.localName.toLowerCase();
    if (BLOCK_TAGS[tag] || (CONTAINER_HINT.has(tag) && tag !== 'span' && tag !== 'a') || hasBlockDescendant(child)) return true;
  }
  return false;
}

function extractBlocks(body: Element): Block[] {
  const blocks: Block[] = [];
  let inline = '';
  const flush = () => {
    const t = cleanText(inline);
    if (t) blocks.push({ type: 'p', sentences: splitSentences(t) });
    inline = '';
  };
  const push = (type: BlockType, text: string) => {
    const t = cleanText(text);
    if (!t) return;
    const sentences = type.startsWith('h') ? [t] : splitSentences(t);
    if (sentences.length) blocks.push({ type, sentences });
  };
  const walk = (el: Element) => {
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        inline += node.textContent ?? '';
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const child = node as Element;
      const tag = child.localName.toLowerCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (tag === 'br') {
        inline += ' ';
        continue;
      }
      const type = BLOCK_TAGS[tag];
      if (type && !(tag === 'blockquote' || tag === 'li') ) {
        flush();
        push(type, child.textContent ?? '');
      } else if ((tag === 'blockquote' || tag === 'li') && !hasBlockDescendant(child)) {
        flush();
        push(type, child.textContent ?? '');
      } else if (hasBlockDescendant(child)) {
        flush();
        walk(child);
        flush();
      } else if (CONTAINER_HINT.has(tag) && tag !== 'span' && tag !== 'a') {
        flush();
        push('p', child.textContent ?? '');
      } else {
        inline += child.textContent ?? '';
      }
    }
  };
  walk(body);
  flush();
  return blocks;
}

async function readText(zip: JSZip, path: string): Promise<string | null> {
  const file = zip.file(path) ?? zip.file(decodeURIComponent(path));
  return file ? file.async('text') : null;
}

export async function parseEpub(data: ArrayBuffer, onProgress?: (f: number) => void): Promise<EpubResult> {
  const zip = await JSZip.loadAsync(data);
  const container = await readText(zip, 'META-INF/container.xml');
  if (!container) throw new Error('This EPUB is missing META-INF/container.xml, so it cannot be opened.');
  const rootPath = byLocal(parseXml(container), 'rootfile')[0]?.getAttribute('full-path');
  if (!rootPath) throw new Error('This EPUB does not say where its package file is.');
  const opfText = await readText(zip, rootPath);
  if (!opfText) throw new Error('The EPUB package file could not be read.');
  const opf = parseXml(opfText);

  const title = cleanText(byLocal(opf, 'title')[0]?.textContent ?? '') || 'Untitled';
  const author = byLocal(opf, 'creator').map((c) => cleanText(c.textContent ?? '')).filter(Boolean).join(', ') || 'Unknown author';

  const manifest = new Map<string, { href: string; type: string; props: string }>();
  for (const item of byLocal(opf, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) manifest.set(id, { href: resolvePath(rootPath, href), type: item.getAttribute('media-type') ?? '', props: item.getAttribute('properties') ?? '' });
  }

  // Cover image
  let coverUrl: string | undefined;
  try {
    let coverItem = [...manifest.values()].find((m) => m.props.split(/\s+/).includes('cover-image'));
    if (!coverItem) {
      const metaCover = byLocal(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
      if (metaCover) coverItem = manifest.get(metaCover);
    }
    if (!coverItem) coverItem = [...manifest.values()].find((m) => m.type.startsWith('image/') && /cover/i.test(m.href));
    if (coverItem) {
      const f = zip.file(coverItem.href);
      if (f) coverUrl = await downscaleImage(await f.async('blob'), coverItem.type || 'image/jpeg');
    }
  } catch {
    /* cover optional */
  }

  // Table of contents → title per spine file
  const tocTitles = new Map<string, string>();
  const navItem = [...manifest.values()].find((m) => m.props.split(/\s+/).includes('nav'));
  const spineEl = byLocal(opf, 'spine')[0];
  if (navItem) {
    const navText = await readText(zip, navItem.href);
    if (navText) {
      const navDoc = parseXml(navText, 'application/xhtml+xml');
      const tocNav = byLocal(navDoc, 'nav').find((n) => (n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? '').includes('toc')) ?? byLocal(navDoc, 'nav')[0];
      if (tocNav) {
        for (const a of byLocal(tocNav, 'a')) {
          const href = a.getAttribute('href');
          const text = cleanText(a.textContent ?? '');
          if (href && text) {
            const path = resolvePath(navItem.href, href);
            if (!tocTitles.has(path)) tocTitles.set(path, text);
          }
        }
      }
    }
  }
  if (!tocTitles.size) {
    const ncxId = spineEl?.getAttribute('toc');
    const ncx = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find((m) => m.type === 'application/x-dtbncx+xml');
    if (ncx) {
      const ncxText = await readText(zip, ncx.href);
      if (ncxText) {
        for (const np of byLocal(parseXml(ncxText), 'navPoint')) {
          const label = cleanText(byLocal(np, 'text')[0]?.textContent ?? '');
          const src = byLocal(np, 'content')[0]?.getAttribute('src');
          if (label && src) {
            const path = resolvePath(ncx.href, src);
            if (!tocTitles.has(path)) tocTitles.set(path, label);
          }
        }
      }
    }
  }

  const spine = spineEl ? byLocal(spineEl, 'itemref').filter((r) => r.getAttribute('linear') !== 'no') : [];
  if (!spine.length) throw new Error('This EPUB has no readable chapters in its spine.');

  const chapters: Chapter[] = [];
  for (let i = 0; i < spine.length; i++) {
    const item = manifest.get(spine[i].getAttribute('idref') ?? '');
    onProgress?.((i + 1) / spine.length);
    if (!item || !/html|xml/.test(item.type)) continue;
    const text = await readText(zip, item.href);
    if (!text) continue;
    const doc = parseXml(text, 'application/xhtml+xml');
    const body = byLocal(doc, 'body')[0];
    if (!body) continue;
    const blocks = extractBlocks(body);
    if (!blocks.length) continue;
    const firstHeading = blocks.find((b) => b.type.startsWith('h'))?.sentences[0];
    chapters.push({ title: tocTitles.get(item.href) ?? firstHeading ?? `Section ${chapters.length + 1}`, blocks });
  }
  if (!chapters.length) throw new Error('No text was found in this EPUB. It may contain only images.');
  return { title, author, chapters, coverUrl };
}

async function downscaleImage(blob: Blob, type: string): Promise<string> {
  const url = URL.createObjectURL(new Blob([blob], { type }));
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = url;
    });
    const scale = Math.min(1, 360 / img.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}
