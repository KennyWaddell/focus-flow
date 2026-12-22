const CHUNK_BYTES = 96 * 1024;
const WHITESPACE_BYTES = new Set([0x20, 0x09, 0x0a, 0x0d]);

const utf8Fatal = new TextDecoder('utf-8', { fatal: true });
const win1252 = new TextDecoder('windows-1252');

let jsZipLoaded = false;
let activeEpub = null;

function ensureJSZip() {
  if (jsZipLoaded) return;
  importScripts('../lib/jszip.min.js');
  jsZipLoaded = true;
}

function resolveZipPath(baseDir, relPath) {
  const cleanRel = decodeURIComponent(String(relPath || '').split('#')[0].split('?')[0]);
  const combined = baseDir ? `${baseDir}/${cleanRel}` : cleanRel;
  const parts = combined.split('/');
  const out = [];
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i];
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function parseXmlAttrs(tagStr) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(tagStr)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3];
  }
  return attrs;
}

function parseEpubOpf(opfXml, opfPath, zip) {
  const lastSlash = opfPath.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? opfPath.slice(0, lastSlash) : '';

  const titleMatch = opfXml.match(/<(?:dc:)?title\b[^>]*>([\s\S]*?)<\/(?:dc:)?title>/i);
  const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';

  const manifest = new Map();
  let navPath = '';
  let ncxPath = '';
  const spineTagMatch = opfXml.match(/<spine\b([^>]*)>/i);
  const spineTocId = spineTagMatch ? (parseXmlAttrs(spineTagMatch[1]).toc || '') : '';

  const itemRe = /<item\b[^>]*>/gi;
  let itemMatch;
  while ((itemMatch = itemRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttrs(itemMatch[0]);
    if (attrs.id && attrs.href) {
      const mediaType = (attrs['media-type'] || '').toLowerCase();
      const props = (attrs.properties || '').toLowerCase().split(/\s+/);
      const resolved = resolveZipPath(baseDir, attrs.href);
      manifest.set(attrs.id, {
        href: attrs.href,
        mediaType,
        resolved
      });
      if (!navPath && props.includes('nav')) {
        navPath = resolved;
      }
      if (!ncxPath && (mediaType === 'application/x-dtbncx+xml' || (spineTocId && attrs.id === spineTocId))) {
        ncxPath = resolved;
      }
    }
  }

  const spinePaths = [];
  const pathToIndex = new Map();
  const spineMatch = opfXml.match(/<spine\b[^>]*>([\s\S]*?)<\/spine>/i);
  if (spineMatch) {
    const refRe = /<itemref\b[^>]*>/gi;
    let refMatch;
    while ((refMatch = refRe.exec(spineMatch[1])) !== null) {
      const attrs = parseXmlAttrs(refMatch[0]);
      if (!attrs.idref || attrs.linear === 'no') continue;
      const item = manifest.get(attrs.idref);
      if (!item) continue;
      const fullPath = item.resolved;
      if (zip.file(fullPath)) {
        pathToIndex.set(fullPath, spinePaths.length);
        spinePaths.push(fullPath);
      }
    }
  }

  return { title, spinePaths, pathToIndex, navPath, ncxPath };
}

function decodeBasicEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTocFromNav(navXml, navPath, pathToIndex) {
  const lastSlash = navPath.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? navPath.slice(0, lastSlash) : '';
  const tocNavMatch = navXml.match(/<nav\b[^>]*epub:type\s*=\s*["'][^"']*toc[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i)
    || navXml.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/i);
  const scope = tocNavMatch ? tocNavMatch[1] : navXml;

  const toc = [];
  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRe.exec(scope)) !== null) {
    const attrs = parseXmlAttrs(m[1]);
    if (!attrs.href) continue;
    const label = decodeBasicEntities(m[2].replace(/<[^>]+>/g, ''));
    if (!label) continue;
    const target = resolveZipPath(baseDir, attrs.href);
    const idx = pathToIndex.get(target);
    if (idx !== undefined) {
      toc.push({ title: label, chapterIndex: idx });
    }
  }
  return toc;
}

function extractTocFromNcx(ncxXml, ncxPath, pathToIndex) {
  const lastSlash = ncxPath.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? ncxPath.slice(0, lastSlash) : '';
  const toc = [];
  const pointRe = /<navPoint\b[^>]*>([\s\S]*?)(?=<navPoint\b|<\/navPoint>)/gi;
  let m;
  while ((m = pointRe.exec(ncxXml)) !== null) {
    const block = m[1];
    const labelMatch = block.match(/<text\b[^>]*>([\s\S]*?)<\/text>/i);
    const contentMatch = block.match(/<content\b([^>]*)>/i);
    if (!labelMatch || !contentMatch) continue;
    const label = decodeBasicEntities(labelMatch[1].replace(/<[^>]+>/g, ''));
    const attrs = parseXmlAttrs(contentMatch[1]);
    if (!label || !attrs.src) continue;
    const target = resolveZipPath(baseDir, attrs.src);
    const idx = pathToIndex.get(target);
    if (idx !== undefined) {
      toc.push({ title: label, chapterIndex: idx });
    }
  }
  return toc;
}

async function handleEpubOpen(msg) {
  const { requestId, file } = msg;
  ensureJSZip();
  activeEpub = null;

  const zip = await self.JSZip.loadAsync(file);
  if (zip.file('META-INF/encryption.xml') || zip.file('META-INF/rights.xml')) {
    const encFile = zip.file('META-INF/encryption.xml');
    if (encFile) {
      const encText = await encFile.async('string');
      if (/EncryptedData/i.test(encText)) {
        throw new Error('EPUB_DRM');
      }
    }
  }

  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('EPUB_INVALID');
  }
  const containerXml = await containerFile.async('string');
  const rootMatch = containerXml.match(/<rootfile\b[^>]*>/i);
  if (!rootMatch) throw new Error('EPUB_INVALID');
  const rootAttrs = parseXmlAttrs(rootMatch[0]);
  const opfPath = rootAttrs['full-path'];
  if (!opfPath || !zip.file(opfPath)) throw new Error('EPUB_INVALID');

  const opfXml = await zip.file(opfPath).async('string');
  const { title, spinePaths, pathToIndex, navPath, ncxPath } = parseEpubOpf(opfXml, opfPath, zip);
  if (!spinePaths.length) throw new Error('EPUB_EMPTY');

  let toc = [];
  if (navPath && zip.file(navPath)) {
    const navXml = await zip.file(navPath).async('string');
    toc = extractTocFromNav(navXml, navPath, pathToIndex);
  }
  if (!toc.length && ncxPath && zip.file(ncxPath)) {
    const ncxXml = await zip.file(ncxPath).async('string');
    toc = extractTocFromNcx(ncxXml, ncxPath, pathToIndex);
  }

  activeEpub = { zip, spinePaths };
  self.postMessage({
    type: 'epubMeta',
    requestId,
    title,
    totalChapters: spinePaths.length,
    toc
  });
}

async function handleEpubReadChapter(msg) {
  const { requestId, chapterIndex } = msg;
  if (!activeEpub) throw new Error('EPUB_NOT_OPEN');
  const idx = Number(chapterIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= activeEpub.spinePaths.length) {
    throw new Error('EPUB_CHAPTER_OOB');
  }
  const path = activeEpub.spinePaths[idx];
  const entry = activeEpub.zip.file(path);
  if (!entry) throw new Error('EPUB_INVALID');
  const xhtml = await entry.async('string');
  self.postMessage({
    type: 'epubChapter',
    requestId,
    chapterIndex: idx,
    totalChapters: activeEpub.spinePaths.length,
    xhtml
  });
}

function decodeChunk(bytes, preferredEncoding) {
  if (preferredEncoding === 'windows-1252') {
    return { text: win1252.decode(bytes), encoding: 'windows-1252' };
  }
  try {
    return { text: utf8Fatal.decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: win1252.decode(bytes), encoding: 'windows-1252' };
  }
}

function stripMarkdownLine(line) {
  let s = line;
  s = s.replace(/^\s{0,3}#{1,6}\s+/, '');
  s = s.replace(/^\s{0,3}>\s?/, '');
  s = s.replace(/^\s{0,3}[-*+]\s+/, '');
  s = s.replace(/^\s{0,3}\d+[.)]\s+/, '');
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/`([^`]+)`/g, '$1');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/__([^_]+)__/g, '$1');
  s = s.replace(/\*([^*]+)\*/g, '$1');
  s = s.replace(/~~([^~]+)~~/g, '$1');
  return s;
}

function tokenizeText(rawText, isMarkdown) {
  const normalized = rawText.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const tokens = [];
  const paraStarts = [];

  let inFence = false;
  let newParagraph = true;

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];

    if (isMarkdown && /^\s*```/.test(line)) {
      inFence = !inFence;
      newParagraph = true;
      continue;
    }

    if (isMarkdown && inFence) {
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      newParagraph = true;
      continue;
    }

    if (isMarkdown && !inFence) {
      if (/^\s*[-*_]{3,}\s*$/.test(trimmed)) {
        newParagraph = true;
        continue;
      }
      line = stripMarkdownLine(line);
    }

    const words = line.trim().split(/\s+/);
    let addedInLine = false;
    for (let j = 0; j < words.length; j += 1) {
      const w = words[j];
      if (!w) continue;
      if (newParagraph && !addedInLine) {
        paraStarts.push(tokens.length);
        newParagraph = false;
      }
      tokens.push(w);
      addedInLine = true;
    }
  }

  if (paraStarts.length === 0 && tokens.length > 0) {
    paraStarts.push(0);
  }

  return { tokens, paraStarts };
}

function findChunkEnd(bytes, isEOF) {
  if (isEOF || bytes.length === 0) return bytes.length;
  for (let i = bytes.length - 1; i >= Math.floor(bytes.length * 0.5); i -= 1) {
    if (WHITESPACE_BYTES.has(bytes[i])) {
      return i + 1;
    }
  }
  return bytes.length;
}

async function handleReadSegment(msg) {
  const { requestId, file, offset, isMarkdown, preferredEncoding } = msg;
  const start = Math.max(0, Number(offset) || 0);
  const totalSize = file.size;

  if (start >= totalSize) {
    self.postMessage({
      type: 'segment',
      requestId,
      startOffset: start,
      nextOffset: totalSize,
      isEOF: true,
      encoding: preferredEncoding || 'utf-8',
      tokens: [],
      paraStarts: []
    });
    return;
  }

  const end = Math.min(totalSize, start + CHUNK_BYTES);
  const isEOF = end >= totalSize;
  const buffer = await file.slice(start, end).arrayBuffer();
  const fullBytes = new Uint8Array(buffer);
  const cut = findChunkEnd(fullBytes, isEOF);
  const chunkBytes = cut < fullBytes.length ? fullBytes.subarray(0, cut) : fullBytes;

  const { text, encoding } = decodeChunk(chunkBytes, preferredEncoding);
  const { tokens, paraStarts } = tokenizeText(text, Boolean(isMarkdown));

  self.postMessage({
    type: 'segment',
    requestId,
    startOffset: start,
    nextOffset: start + cut,
    isEOF: start + cut >= totalSize,
    encoding,
    tokens,
    paraStarts
  });
}

function handleParseText(msg) {
  const { requestId, text, isMarkdown } = msg;
  const { tokens, paraStarts } = tokenizeText(String(text || ''), Boolean(isMarkdown));
  self.postMessage({
    type: 'segment',
    requestId,
    startOffset: 0,
    nextOffset: String(text || '').length,
    isEOF: true,
    encoding: 'utf-8',
    tokens,
    paraStarts
  });
}

self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  try {
    if (msg.type === 'readSegment') {
      await handleReadSegment(msg);
    } else if (msg.type === 'parseText') {
      handleParseText(msg);
    } else if (msg.type === 'epubOpen') {
      await handleEpubOpen(msg);
    } else if (msg.type === 'epubReadChapter') {
      await handleEpubReadChapter(msg);
    } else if (msg.type === 'epubClose') {
      activeEpub = null;
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : 'Parser error'
    });
  }
});
