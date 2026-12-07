import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function loadEngineFromIndexHtml() {
  const html = fs.readFileSync("index.html", "utf8");
  // Verify self-contained constraints: no external script src or stylesheet link
  assert.doesNotMatch(html, /<script[^>]+src=/i, "index.html must not load external scripts");
  assert.doesNotMatch(html, /<link[^>]+href=/i, "index.html must not load external stylesheets");

  const match = html.match(/<script id="briefing-engine">([\s\S]*?)<\/script>/);
  assert.ok(match, "briefing-engine inline script must exist in index.html");

  const sandbox = { window: {} };
  vm.runInNewContext(match[1], sandbox);
  assert.ok(sandbox.window.BriefingEngine, "BriefingEngine must attach to window");
  return sandbox.window.BriefingEngine;
}

const E = loadEngineFromIndexHtml();

function makeValidValues() {
  return {
    data_timestamp: "08:15",
    orders: "42",
    revenue: "18.450.000",
    top_product: "Trà sen hộp 250g",
    ch_fb: "2",
    ch_zalo: "1",
    ch_tiktok: "3",
    ch_ig: "1",
    ch_shopee: "2",
    incidents: "Không có",
    today_tasks: "Gói 15 đơn sỉ giao trước 11h; kiểm kho trà nhài",
    owner_decisions: "Duyệt nhập thêm 30kg trà sen & giá combo cuối tuần",
    free_notes: "",
  };
}

test("parseCurrencyVN handles Vietnamese currency formats and rejects invalid text", () => {
  assert.equal(E.parseCurrencyVN("18.450.000").value, 18450000);
  assert.equal(E.parseCurrencyVN("18,450,000đ").value, 18450000);
  assert.equal(E.parseCurrencyVN("18,5tr").value, 18500000);
  assert.equal(E.parseCurrencyVN("18tr5").value, 18500000);
  assert.equal(E.parseCurrencyVN("850k").value, 850000);
  assert.equal(E.parseCurrencyVN("0").value, 0);
  assert.equal(E.parseCurrencyVN("-500.000").value, -500000);
  assert.equal(E.parseCurrencyVN("khoảng 10tr").valid, false);
  assert.equal(E.parseCurrencyVN("abc").valid, false);
});

test("parseIntegerStrict accepts integers and rejects decimals or words", () => {
  assert.equal(E.parseIntegerStrict("42").value, 42);
  assert.equal(E.parseIntegerStrict("0").value, 0);
  assert.equal(E.parseIntegerStrict("-3").value, -3);
  assert.equal(E.parseIntegerStrict("12.5").valid, false);
  assert.equal(E.parseIntegerStrict("12,5").valid, false);
  assert.equal(E.parseIntegerStrict("42 đơn").valid, false);
});

test("parseRawText extracts Vietnamese fields without guessing missing ones", () => {
  const fields = E.createDefaultFields();
  const raw =
    "Chốt số lúc: 08:20\n" +
    "Hôm qua 35 đơn hàng, doanh thu 12,5tr\n" +
    "Bán chạy nhất: Cà phê rang mộc 500g\n" +
    "Bài đăng: FB 2, Zalo 1, TikTok 0\n" +
    "Sự cố: Không có\n" +
    "Việc hôm nay: Giao 8 đơn nội thành\n" +
    "Cần anh quyết: Nhập thêm túi giấy";

  const { parsed } = E.parseRawText(raw, fields);
  assert.equal(parsed.data_timestamp, "08:20");
  assert.equal(parsed.orders, "35");
  assert.equal(parsed.revenue, "12,5tr");
  assert.equal(parsed.top_product, "Cà phê rang mộc 500g");
  assert.equal(parsed.ch_fb, "2");
  assert.equal(parsed.ch_zalo, "1");
  assert.equal(parsed.ch_tiktok, "0");
  // Instagram and Shopee were absent -> must NOT be guessed!
  assert.equal(parsed.ch_ig, undefined);
  assert.equal(parsed.ch_shopee, undefined);
  assert.equal(parsed.incidents, "Không có");
  assert.equal(parsed.today_tasks, "Giao 8 đơn nội thành");
  assert.equal(parsed.owner_decisions, "Nhập thêm túi giấy");
});

test("validateBriefing passes complete valid data with <= 8 lines and proper one-line log", () => {
  const fields = E.createDefaultFields();
  const tpl = E.createDefaultTemplates()[0];
  const res = E.validateBriefing(fields, tpl, makeValidValues(), "07/12/2026");

  assert.equal(res.isPass, true);
  assert.equal(res.verdict, "ĐẠT");
  assert.equal(res.missingCount, 0);
  assert.ok(res.briefing.lines.length <= 8);
  assert.match(res.briefing.plainText, /SỐ LIỆU/);
  assert.match(res.briefing.plainText, /VIỆC HÔM NAY/);
  assert.match(res.briefing.plainText, /CẦN ANH QUYẾT/);
  assert.match(res.briefing.plainText, /18\.450\.000đ/);
  assert.equal(res.oneLineLog, "BẢN TIN · 07/12/2026 · ĐẠT · không thiếu");
});

test("missing required fields produce CHƯA ĐẠT and show CHƯA CÓ SỐ in briefing", () => {
  const fields = E.createDefaultFields();
  const tpl = E.createDefaultTemplates()[0];
  const vals = makeValidValues();
  delete vals.revenue;
  delete vals.ch_zalo;

  const res = E.validateBriefing(fields, tpl, vals, "07/12/2026");
  assert.equal(res.isPass, false);
  assert.equal(res.verdict, "CHƯA ĐẠT");
  assert.equal(res.missingCount, 2);
  assert.match(res.briefing.plainText, /DT CHƯA CÓ SỐ/);
  assert.match(res.briefing.plainText, /Zalo CHƯA CÓ SỐ/);
  assert.match(res.oneLineLog, /^BẢN TIN · 07\/12\/2026 · CHƯA ĐẠT · thiếu: .*Doanh thu.*Zalo/);
});

test("negative revenue and non-integer counts fail plausibility checks", () => {
  const fields = E.createDefaultFields();
  const tpl = E.createDefaultTemplates()[0];
  const vals = makeValidValues();
  vals.revenue = "-150000";
  vals.orders = "12.5";

  const res = E.validateBriefing(fields, tpl, vals, "07/12/2026");
  assert.equal(res.isPass, false);
  assert.ok(res.checks.some((c) => c.status === "fail" && /không được âm/i.test(c.message)));
  assert.ok(res.checks.some((c) => c.status === "fail" && /số nguyên/i.test(c.message)));
});

test("secrets & key-like strings trigger explicit 64-character warning and block copy", () => {
  const fields = E.createDefaultFields();
  const tpl = E.createDefaultTemplates()[0];

  // Case 1: short / wrong-length key-like string (must deduplicate to 1 hit, not 3)
  const vals1 = makeValidValues();
  vals1.free_notes = "API_KEY=sk-proj-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c";
  const res1 = E.validateBriefing(fields, tpl, vals1, "07/12/2026");
  assert.equal(res1.isPass, false);
  assert.equal(res1.secretFindings.length, 1);
  assert.equal(res1.secretFindings[0].length, 40);
  assert.ok(
    res1.checks.some(
      (c) => c.status === "fail" && /64 ký tự/.test(c.message) && /KHÔNG BAO GIỜ/.test(c.message)
    )
  );

  // Case 2: exact 64-character hex key
  const vals2 = makeValidValues();
  vals2.owner_decisions = "Dùng khóa " + "a1b2c3d4".repeat(8);
  const res2 = E.validateBriefing(fields, tpl, vals2, "07/12/2026");
  assert.equal(res2.isPass, false);
  assert.equal(res2.secretFindings.length, 1);
  assert.equal(res2.secretFindings[0].length, 64);
  assert.equal(res2.secretFindings[0].exact64, true);
});

test("parseRawText preserves negative revenue and negative counts so validator flags them", () => {
  const fields = E.createDefaultFields();
  const raw = "Hôm qua: -5 đơn hàng, doanh thu -500.000đ\nBài đăng: Facebook -1, TikTok 2";
  const { parsed } = E.parseRawText(raw, fields);
  assert.equal(parsed.orders, "-5");
  assert.equal(parsed.revenue, "-500.000đ");
  assert.equal(parsed.ch_fb, "-1");
  assert.equal(parsed.ch_tiktok, "2");
});

test("internal links and Vietnamese phone numbers fail, while normal revenues do NOT false-positive", () => {
  const fields = E.createDefaultFields();
  const tpl = E.createDefaultTemplates()[0];

  const valsClean = makeValidValues();
  valsClean.revenue = "84.500.000";
  const resClean = E.validateBriefing(fields, tpl, valsClean, "07/12/2026");
  assert.equal(resClean.isPass, true, "84.500.000 revenue must not false-positive as phone");

  const valsLeak = makeValidValues();
  valsLeak.incidents = "Xem sheet ở https://docs.google.com/spreadsheets/d/123";
  valsLeak.today_tasks = "Gọi khách 0912 345 678 giao hàng";
  const resLeak = E.validateBriefing(fields, tpl, valsLeak, "07/12/2026");
  assert.equal(resLeak.isPass, false);
  assert.ok(resLeak.checks.some((c) => c.id === "links" && c.status === "fail"));
  assert.ok(resLeak.checks.some((c) => c.id === "phones" && c.status === "fail"));
});

test("emoji rule enforces max 1 emoji per section", () => {
  const fields = E.createDefaultFields();
  const tpl = E.createDefaultTemplates()[0];
  const vals = makeValidValues();
  vals.today_tasks = "Gói đơn 🚀 giao ngay 🔥";
  const res = E.validateBriefing(fields, tpl, vals, "07/12/2026");
  assert.equal(res.isPass, false);
  assert.ok(res.checks.some((c) => c.status === "fail" && /emoji/i.test(c.message)));
});

test("history caps strictly at 14 briefings and JSON import validates payload", () => {
  let hist = [];
  for (let i = 1; i <= 20; i++) {
    hist = E.pushHistoryItem(hist, { id: "h_" + i, missingCount: i % 3 });
  }
  assert.equal(hist.length, 14);
  assert.equal(hist[0].id, "h_20");
  assert.equal(hist[13].id, "h_7");

  const badImport = E.validateImportPayload("{broken json");
  assert.equal(badImport.ok, false);

  const goodImport = E.validateImportPayload(
    JSON.stringify({
      fields: E.createDefaultFields(),
      templates: E.createDefaultTemplates(),
      activeTemplateId: "tpl_default",
      history: hist,
    })
  );
  assert.equal(goodImport.ok, true);
  assert.equal(goodImport.payload.fields.length, 13);
  assert.equal(goodImport.payload.history.length, 14);
});
