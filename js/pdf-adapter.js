let pdfjsLibPromise = null;
let activePdf = null;
let activeObjectUrl = null;

async function ensurePdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('../lib/pdfjs/pdf.min.mjs').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = './lib/pdfjs/pdf.worker.min.mjs';
      return mod;
    });
  }
  return pdfjsLibPromise;
}

export async function closePdf() {
  if (activePdf) {
    try {
      await activePdf.destroy();
    } catch {
      // Ignore destroy error
    }
    activePdf = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

export async function openPdf(file) {
  await closePdf();
  const pdfjsLib = await ensurePdfJs();
  activeObjectUrl = URL.createObjectURL(file);

  try {
    const loadingTask = pdfjsLib.getDocument({
      url: activeObjectUrl,
      disableAutoFetch: true,
      disableStream: false
    });
    activePdf = await loadingTask.promise;

    let title = '';
    try {
      const meta = await activePdf.getMetadata();
      title = meta && meta.info && meta.info.Title ? String(meta.info.Title).trim() : '';
    } catch {
      title = '';
    }

    return {
      title,
      totalPages: activePdf.numPages || 0
    };
  } catch (err) {
    await closePdf();
    if (err && err.name === 'PasswordException') {
      throw new Error('PDF_ENCRYPTED');
    }
    throw new Error('PDF_INVALID');
  }
}

function extractTokensFromTextContent(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { tokens: [], paraStarts: [] };
  }

  // Group items into visual lines using Y coordinate (transform[5])
  const lines = [];
  const Y_TOLERANCE = 3;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const str = item && typeof item.str === 'string' ? item.str : '';
    if (!str.trim()) continue;
    const x = Array.isArray(item.transform) ? Number(item.transform[4]) || 0 : 0;
    const y = Array.isArray(item.transform) ? Number(item.transform[5]) || 0 : 0;
    const h = Math.abs(Number(item.height) || (Array.isArray(item.transform) ? Number(item.transform[3]) : 0)) || 12;

    let targetLine = null;
    for (let j = lines.length - 1; j >= 0; j -= 1) {
      if (Math.abs(lines[j].y - y) <= Y_TOLERANCE) {
        targetLine = lines[j];
        break;
      }
    }
    if (!targetLine) {
      targetLine = { y, height: h, chunks: [] };
      lines.push(targetLine);
    }
    targetLine.chunks.push({ x, str });
  }

  lines.sort((a, b) => b.y - a.y);

  const tokens = [];
  const paraStarts = [];
  let prevY = null;
  let prevHeight = 12;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    line.chunks.sort((a, b) => a.x - b.x);
    const lineText = line.chunks.map((c) => c.str).join(' ').trim();
    if (!lineText) continue;

    const isNewPara = prevY === null || (prevY - line.y) > prevHeight * 1.65;
    if (isNewPara) {
      paraStarts.push(tokens.length);
    }

    const words = lineText.split(/\s+/);
    for (let k = 0; k < words.length; k += 1) {
      if (words[k]) tokens.push(words[k]);
    }
    prevY = line.y;
    prevHeight = line.height;
  }

  if (paraStarts.length === 0 && tokens.length > 0) {
    paraStarts.push(0);
  }

  return { tokens, paraStarts };
}

export async function readPdfPage(pageIndexZeroBased) {
  if (!activePdf) throw new Error('PDF_NOT_OPEN');
  const pageNum = pageIndexZeroBased + 1;
  if (pageNum < 1 || pageNum > activePdf.numPages) {
    throw new Error('PDF_PAGE_OOB');
  }

  const page = await activePdf.getPage(pageNum);
  try {
    const content = await page.getTextContent();
    return extractTokensFromTextContent(content.items);
  } finally {
    page.cleanup();
  }
}
