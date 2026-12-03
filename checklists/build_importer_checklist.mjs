/** XLSForm source for the short importer inspection. Uses @oai/artifact-tool. */
import fs from "node:fs/promises";
import path from "node:path";
import { Workbook, SpreadsheetFile } from "@oai/artifact-tool";

const outputDir = path.resolve(process.argv[2] ?? "checklists");
const previewDir = path.resolve(process.argv[3] ?? "/tmp/mandi-importer-previews");
const headers = ["type", "name", "label::Dari (fa)", "label::Pashto (ps)", "label::English (en)", "required", "appearance", "relevant", "calculation", "choice_filter", "parameters"];
const rows = [];
function row(type, name, labels = [], extra = {}) {
  const record = { type, name, "label::Dari (fa)": labels[0] ?? "", "label::Pashto (ps)": labels[1] ?? "", "label::English (en)": labels[2] ?? "", ...extra };
  rows.push(headers.map((header) => record[header] ?? ""));
}
for (const [type, name] of [["start", "start"], ["end", "end"], ["username", "username"], ["start-geopoint", "start_location"], ["audit", "audit"]]) row(type, name);
row("select_one_from_file establishments.csv", "establishment_id", ["واردکننده را جستجو و انتخاب کنید", "واردوونکی ولټوئ او غوره یې کړئ", "Search and select an importer"], { required: "yes", appearance: "search", choice_filter: "kind = 'importer'" });
row("begin_group", "mandi_est_details", ["معلومات واردکننده", "د واردوونکي معلومات", "Importer details"], { appearance: "field-list", relevant: "${establishment_id} != ''" });
for (const [key, fa, ps, en] of [
  ["label", "نام", "نوم", "Name"], ["license_number", "شماره جواز", "د جواز شمېره", "License number"],
  ["license_expiry_date", "تاریخ انقضای جواز", "د جواز د پای نېټه", "License expiry date"],
  ["province", "ولایت", "ولایت", "Province"], ["district", "ولسوالی", "ولسوالي", "District"],
  ["address", "آدرس", "پته", "Address"], ["owner", "مالک", "مالک", "Owner"],
  ["technical_manager", "مسئول فنی", "تخنیکي مسئول", "Technical manager"],
]) {
  const name = key === "label" ? "mandi_est_name" : `mandi_est_${key}`;
  row("calculate", name, [], { calculation: `pulldata('establishments', '${key}', 'name', \${establishment_id})` });
  row("note", `${name}_note`, [`${fa}: \${${name}}`, `${ps}: \${${name}}`, `${en}: \${${name}}`], { relevant: `string-length(\${${name}}) > 0` });
}
row("end_group", "");
const sections = [
  { key: "documents", labels: ["بخش ۱: اسناد", "لومړۍ برخه: اسناد", "Section 1: Documents"], questions: [
    ["آیا جواز معتبر واردکننده موجود است؟", "ایا د واردوونکي معتبر جواز شته؟", "Is a current importer license available?"],
    ["آیا اسناد واردات محموله بررسی‌شده موجود است؟", "ایا د کتل شوې محمولې د وارداتو اسناد شته؟", "Are import documents available for the shipment checked?"],
    ["آیا شماره بچ و تاریخ انقضای محصولات قابل پیگیری است؟", "ایا د محصولاتو د بچ شمېره او د پای نېټه د تعقیب وړ دي؟", "Can the products be traced by batch number and expiry date?"],
  ] },
  { key: "storage", labels: ["بخش ۲: ذخیره و محل", "دویمه برخه: زېرمه او ځای", "Section 2: Storage and premises"], questions: [
    ["آیا محل نگهداری پاک و منظم است؟", "ایا د ساتنې ځای پاک او منظم دی؟", "Is the storage area clean and organized?"],
    ["آیا شرایط حرارت مناسب فراهم و ثبت می‌شود؟", "ایا مناسبه تودوخه برابره او ثبتېږي؟", "Are suitable storage temperatures maintained and recorded?"],
    ["آیا محصولات آسیب‌دیده یا تاریخ‌گذشته جدا نگهداری می‌شوند؟", "ایا خراب یا تېرمهاله محصولات جلا ساتل کېږي؟", "Are damaged or expired products kept separately?"],
  ] },
];
for (const section of sections) {
  row("begin_group", section.key, section.labels, { appearance: "field-list" });
  section.questions.forEach((labels, index) => row("select_one compliance", `q_${section.key}_${index + 1}`, labels, { required: "yes" }));
  row("end_group", "");
}
row("begin_group", "photos", ["عکس‌های اختیاری", "اختیاري انځورونه", "Optional photos"], { appearance: "field-list" });
row("image", "photo_1", ["عکس ۱: نمای واردکننده (اختیاری)", "انځور ۱: د واردوونکي ځای (اختیاري)", "Photo 1: Importer premises (optional)"], { parameters: "max-pixels=1600" });
row("image", "photo_2", ["عکس ۲: محل نگهداری (اختیاری)", "انځور ۲: د ساتنې ځای (اختیاري)", "Photo 2: Storage area (optional)"], { parameters: "max-pixels=1600" });
row("end_group", "");
sections.forEach((section, index) => {
  const names = section.questions.map((_, i) => `\${q_${section.key}_${i + 1}}`);
  row("calculate", `score_${section.key}`, [], { calculation: names.map((name) => `if(${name} = '1', 1, 0)`).join(" + ") });
  row("calculate", `max_${section.key}`, [], { calculation: names.map((name) => `if(${name} = 'na', 0, 1)`).join(" + ") });
  row("calculate", `pct_${section.key}`, [], { calculation: `if(\${max_${section.key}} > 0, round(100 * \${score_${section.key}} div \${max_${section.key}}, 1), '')` });
  row("calculate", `title_${section.key}`, [], { calculation: `'${section.labels[0]}'` });
  row("calculate", `order_${section.key}`, [], { calculation: String(index + 1) });
});
row("calculate", "score_total", [], { calculation: "${score_documents} + ${score_storage}" });
row("calculate", "max_total", [], { calculation: "${max_documents} + ${max_storage}" });
row("calculate", "result_pct", [], { calculation: "if(${max_total} > 0, round(100 * ${score_total} div ${max_total}, 1), '')" });

const workbook = Workbook.create();
const sheets = {
  survey: [headers, ...rows],
  choices: [
    ["list_name", "name", "label::Dari (fa)", "label::Pashto (ps)", "label::English (en)"],
    ["compliance", "1", "بلی", "هو", "Yes"], ["compliance", "0", "نخیر", "نه", "No"],
    ["compliance", "na", "قابل تطبیق نیست", "د تطبیق وړ نه دی", "Not applicable"],
  ],
  settings: [
    ["form_title", "form_id", "version", "default_language", "style", "instance_name", "mandi_establishment_filter"],
    ["Simple importer inspection", "importer_simple_inspection", "2026112901", "Dari (fa)", "pages", "concat('Importer: ', ${mandi_est_name})", "kind = 'importer'"],
  ],
};
for (const [name, values] of Object.entries(sheets)) {
  const sheet = workbook.worksheets.add(name);
  sheet.showGridLines = false;
  sheet.getRange("A1").write(values);
  const last = String.fromCharCode(64 + values[0].length);
  sheet.getRange(`A1:${last}${values.length}`).format = { font: { name: "Arial", size: 10 }, verticalAlignment: "center", rowHeight: 30, columnWidth: 24, wrapText: true };
  sheet.getRange(`A1:${last}1`).format = { fill: "#243746", font: { name: "Arial", size: 10, color: "#ffffff", bold: true }, rowHeight: 42 };
  if (name === "survey") {
    sheet.getRange(`A2:${last}${values.length}`).format.rowHeight = 54;
    sheet.getRange(`C1:E${values.length}`).format.columnWidth = 42;
    sheet.getRange(`I1:I${values.length}`).format.columnWidth = 58;
    for (let i = 1; i < values.length; i++) {
      if (values[i][0] === "begin_group") sheet.getRange(`A${i + 1}:${last}${i + 1}`).format.fill = "#e7eef3";
    }
  }
  sheet.freezePanes.freezeRows(1);
}
workbook.recalculate();
await fs.mkdir(outputDir, { recursive: true });
await fs.mkdir(previewDir, { recursive: true });
const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(path.join(outputDir, "simple_importer_checklist.xlsx"));
console.log(JSON.stringify({ file: path.join(outputDir, "simple_importer_checklist.xlsx"), questions: 6, optionalPhotos: 2 }));
for (const [sheetName, range] of process.argv.includes("--render") ? [["settings", "A1:C2"], ["choices", "A1:E4"], ["survey", "A6:E13"]] : []) {
  const preview = await workbook.render({ sheetName, range, scale: 1, format: "png" });
  await fs.writeFile(path.join(previewDir, `${sheetName}.png`), new Uint8Array(await preview.arrayBuffer()));
}
