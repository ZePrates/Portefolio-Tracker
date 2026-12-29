/**
 * Texto de um PDF, linha a linha, pela ordem em que se lê na página. O leitor
 * (pdf.js) só é descarregado quando se escolhe um PDF; corre no browser.
 */

export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
}

/** Diferença de altura (em pontos) até à qual dois textos são da mesma linha. */
const SAME_LINE = 3;

/**
 * Junta os textos soltos de uma página em linhas. Num PDF impresso do browser
 * a ordem interna não é a visual (ex.: as datas vêm todas no fim da página).
 */
export function linesFromItems(items: PdfTextItem[]): string[] {
  const sorted = items.filter((i) => i.str.trim() !== "").sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Array<{ y: number; items: PdfTextItem[] }> = [];
  for (const item of sorted) {
    const line = lines.at(-1);
    if (line && line.y - item.y <= SAME_LINE) line.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines.map((l) =>
    l.items
      .sort((a, b) => a.x - b.x)
      .map((i) => i.str.trim())
      .join(" ")
      .replace(/\s+/g, " "),
  );
}

/** Lê todas as páginas de um PDF no browser. */
export async function readPdfText(bytes: Uint8Array): Promise<string> {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes });
  try {
    const pdf = await task.promise;
    const lines: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      lines.push(
        ...linesFromItems(
          items.flatMap((i) =>
            "str" in i
              ? [{ str: i.str, x: Number(i.transform[4]), y: Number(i.transform[5]) }]
              : [],
          ),
        ),
      );
    }
    return lines.join("\n");
  } finally {
    await task.destroy();
  }
}
