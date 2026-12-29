// ExcelJS's document-only module omits the unused streaming reader and its unzipper dependencies.
declare module 'exceljs/lib/doc/workbook.js' {
  const Workbook: typeof import('exceljs').Workbook
  export default Workbook
}
