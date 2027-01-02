import api from './api';

const MOST_PAGES = 100;
const WIDE = 1600; // enough for the class screen

// Each page of a PDF becomes a slide at the end of the lesson. The browser draws the
// pages, so the PDF itself never leaves the computer.
// onStep(done, of). Gives the new slides; `problem` says why some are missing.
export async function slidesFromPdf(file, lessonId, onStep) {
  const [pdfjs, { default: Worker }] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.mjs?worker')]);
  const port = new Worker();
  pdfjs.GlobalWorkerOptions.workerPort = port;
  const slides = [];
  let pdf;
  try {
    try { pdf = await pdfjs.getDocument({ data: await file.arrayBuffer(), useWasm: false, isEvalSupported: false }).promise; } catch (e) {
      throw new Error(e.name === 'PasswordException' ? 'This PDF has a password. Save a copy without one first.' : 'This file can’t be read as a PDF.', { cause: e });
    }
    if (pdf.numPages > MOST_PAGES) throw new Error(`This PDF has ${pdf.numPages} pages, and ${MOST_PAGES} is the most. Split it into parts.`);
    const canvas = document.createElement('canvas');
    for (let n = 1; n <= pdf.numPages; n += 1) {
      onStep(n, pdf.numPages);
      const page = await pdf.getPage(n);
      const one = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: WIDE / Math.max(one.width, one.height) });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;
      const picture = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.9));
      page.cleanup();
      try {
        const slide = await api.post(`/classpulse/lessons/${lessonId}/pages`, {});
        slides.push(slide);
        const form = new FormData();
        form.append('file', picture, `page-${n}.jpg`);
        Object.assign(slide, await api.post(`/classpulse/pages/${slide.id}/image`, form));
      } catch (e) {
        if (!slides.length) throw e;
        return { slides, problem: `Page ${n} wasn’t added: ${e.message}` };
      }
    }
    return { slides };
  } finally {
    await pdf?.destroy?.();
    port.terminate();
  }
}
