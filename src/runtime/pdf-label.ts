export async function labelPdf(image: Blob): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const pointPerMm = 72 / 25.4;
  const width = 70 * pointPerMm;
  const height = 38 * pointPerMm;
  const page = pdf.addPage([width, height]);
  page.drawImage(await pdf.embedPng(await image.arrayBuffer()), { x: 0, y: 0, width, height });
  return pdf.save();
}
