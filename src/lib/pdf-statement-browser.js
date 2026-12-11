// v55.83-VG — reads the words of a PDF IN THE BROWSER (nothing is uploaded) and hands them to the statement reader.
// Kept in its own file so the Egypt Bank screen and the browser check run exactly the same code.
// pdfjs-dist is loaded only when a PDF is actually picked (its own lazy chunk); the worker runs on the main thread.
import { statementFromTextItems } from './pdf-statement';

export async function readPdfPagesInBrowser(arrayBuffer, statementArchive = false) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.entry');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default || worker;
  const task = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer), isEvalSupported: false,
    ...(statementArchive ? { verbosity: 0, stopAtErrors: true, enableXfa: false, disableAutoFetch: true,
      disableFontFace: true, useSystemFonts: false } : {}) });
  const pages = [];
  try {
    const doc = await task.promise;
    if (statementArchive && (doc.numPages > 32 || await doc.getAttachments() || await doc.getJSActions() ||
      await doc.getFieldObjects() || (await doc.getOptionalContentConfig()).getGroups())) throw new Error('Unsupported statement');
    const unsafeOperators = statementArchive ? new Set(Object.keys(pdfjs.OPS)
      .filter(name => /image|shading|paintForm|constructPath|beginGroup|setGState|beginMarkedContent|endMarkedContent/i.test(name))
      .map(name => pdfjs.OPS[name])) : null;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      if (statementArchive) {
        if ((await page.getAnnotations()).length || await page.getJSActions()) throw new Error('Unsupported statement');
        const ops = await page.getOperatorList();
        if (ops.fnArray.some((key, i) => unsafeOperators.has(key) ||
          (key === pdfjs.OPS.setTextRenderingMode && ops.argsArray[i][0] !== 0))) throw new Error('Unsupported statement');
      }
      const viewport = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      if (statementArchive && (!tc.items.length || tc.items.length > 12000 || tc.items.some(item => typeof item.str !== 'string'))) throw new Error('Unsupported statement');
      pages.push(tc.items.map(i => {
        const [x, y] = viewport.convertToViewportPoint(i.transform[4], i.transform[5]);
        return { str: i.str, x, y: -y, w: i.width };
      }));
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
export async function readPdfStatementInBrowser(arrayBuffer) { return statementFromTextItems(await readPdfPagesInBrowser(arrayBuffer)); }
