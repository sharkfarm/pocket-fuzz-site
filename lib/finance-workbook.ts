import ExcelJS from "exceljs";
import JSZip from "jszip";

// Quicken writes the spreadsheet namespace with an explicit x: prefix.
// ExcelJS expects unprefixed spreadsheet elements in these parts.
export async function readFinanceWorkbook(bytes: ArrayBuffer) {
  const archive = await JSZip.loadAsync(bytes);
  const workbook = await archive.file("xl/workbook.xml")?.async("string");
  if (!workbook) throw Error("The file does not contain an Excel workbook.");
  const namespace =
    'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const book = new ExcelJS.Workbook();
  if (workbook.includes(namespace)) {
    archive.remove("docProps/app.xml");
    for (const part of archive.file(
      /^xl\/(?:workbook|styles|sharedStrings|worksheets\/sheet\d+)\.xml$/,
    )) {
      const xml = await part.async("string");
      if (xml.includes(namespace))
        archive.file(
          part.name,
          xml
            .replace(namespace, namespace.replace("xmlns:x", "xmlns"))
            .replace(/<(\/?)x:/g, "<$1"),
        );
    }
    await book.xlsx.load(await archive.generateAsync({ type: "arraybuffer" }));
  } else await book.xlsx.load(bytes);
  return book;
}
