import Archive from "adm-zip";
import type { FinancialTotal, LedgerEntry } from "@cundangqi/contracts";

const heading = [
  "日期",
  "收支类型",
  "分类",
  "名称",
  "金额",
  "币种",
  "方式",
  "档期",
  "备注",
  "状态",
];
const methods = {
  wechat: "微信",
  alipay: "支付宝",
  agency: "经纪机构代结算",
  credit_card: "信用卡",
  platform: "平台自动结算",
  bank: "银行",
};
function fields(row: LedgerEntry) {
  return [
    row.occurred_on,
    row.kind === "income" ? "收入" : "支出",
    row.category,
    row.title,
    row.amount,
    row.currency,
    methods[row.method],
    row.schedule_title ?? "",
    row.notes,
    row.reversed_at ? "已冲正" : "已确认",
  ];
}
export function csvCell(value: string) {
  const cell = /^[\s\u0000-\u001f\uFEFF]*[=@+\-＋－＝＠]/u.test(value)
    ? "'" + value
    : value;
  return '"' + cell.replaceAll('"', '""') + '"';
}
function xml(text: string) {
  return text
    .replace(/_x([\da-f]{4})_/gi, "_x005F_x$1_")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");
}
const packageNs = "http://schemas.openxmlformats.org/package/2006";
const relNs =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const sheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
function worksheet(values: string[][], amountColumns: number[]) {
  const rows = values.map((row, r) => {
    const cells = row.map((v, c) => {
      const address = String.fromCharCode(65 + c) + (r + 1);
      // Longer decimal strings must stay text to avoid Excel's 15-digit precision limit.
      if (
        r > 0 &&
        amountColumns.includes(c) &&
        /^-?\d+\.\d{2}$/.test(v) &&
        v.replace(/\D/g, "").length <= 15
      )
        return '<c r="' + address + '"><v>' + v + "</v></c>";
      return (
        '<c r="' +
        address +
        '" t="inlineStr"><is><t xml:space="preserve">' +
        xml(v) +
        "</t></is></c>"
      );
    });
    return '<row r="' + (r + 1) + '">' + cells.join("") + "</row>";
  });
  return (
    '<worksheet xmlns="' +
    sheetNs +
    '"><sheetData>' +
    rows.join("") +
    "</sheetData></worksheet>"
  );
}
export function statementFile(
  format: "csv" | "xlsx",
  entries: LedgerEntry[],
  totals: FinancialTotal[],
) {
  const data = [heading, ...entries.map(fields)];
  if (format === "csv")
    return Buffer.from(
      "\ufeff" +
        data.map((row) => row.map(csvCell).join(",")).join("\r\n") +
        "\r\n",
    );
  const archive = new Archive();
  function part(name: string, body: string) {
    archive.addFile(
      name,
      Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' + body),
    );
  }
  part(
    "[Content_Types].xml",
    `<Types xmlns="${packageNs}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${mime}.worksheet+xml"/></Types>`,
  );
  part(
    "_rels/.rels",
    `<Relationships xmlns="${packageNs}/relationships"><Relationship Id="rId1" Type="${relNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  part(
    "xl/workbook.xml",
    `<workbook xmlns="${sheetNs}" xmlns:r="${relNs}"><sheets><sheet name="汇总" sheetId="1" r:id="rId1"/><sheet name="明细" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  );
  part(
    "xl/_rels/workbook.xml.rels",
    `<Relationships xmlns="${packageNs}/relationships"><Relationship Id="rId1" Type="${relNs}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${relNs}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
  );
  part(
    "xl/worksheets/sheet1.xml",
    worksheet(
      [
        ["币种", "实收", "支出", "净现金流"],
        ...totals.map((t) => [t.currency, t.income, t.expense, t.net]),
      ],
      [1, 2, 3],
    ),
  );
  part("xl/worksheets/sheet2.xml", worksheet(data, [4]));
  return archive.toBuffer();
}
