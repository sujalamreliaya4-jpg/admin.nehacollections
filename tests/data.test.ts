import test from "node:test";
import assert from "node:assert/strict";
import {
  chartPoints,
  categoryArcPath,
  filterProducts,
  getCategorySales,
  getChartLabels,
  getPeriodSeries,
  initialProducts,
  isProduct,
  orders,
  toCsv,
} from "../lib/data.ts";

test("product filters compose and ignore surrounding whitespace", () => {
  assert.deepEqual(
    filterProducts(initialProducts, " floral ", "Hotfix", "Published").map(
      (p) => p.id,
    ),
    ["MT-1001"],
  );
  assert.equal(filterProducts(initialProducts, "", "All", "Draft").length, 2);
  assert.equal(
    filterProducts(initialProducts, "missing", "All", "All").length,
    0,
  );
});

test("category totals use paid order amounts and stable product IDs", () => {
  const products = initialProducts.map((p) => ({
    ...p,
    name: "Renamed product",
    price: 1,
  }));
  const rows = getCategorySales(
    products,
    orders,
    "year",
    new Date("2026-11-09T12:00:00Z"),
  );
  assert.deepEqual(
    rows.map(({ category, sales, revenue }) => ({ category, sales, revenue })),
    [
      { category: "Hotfix", sales: 3, revenue: 3097 },
      { category: "Embroidery", sales: 1, revenue: 1299 },
      { category: "Beads", sales: 1, revenue: 599 },
      { category: "Jacquard", sales: 0, revenue: 0 },
    ],
  );
  assert.equal(
    rows.reduce((sum, row) => sum + row.share, 0),
    1,
  );
});

test("category dates respect calendar month, year and Monday week boundaries", () => {
  const now = new Date("2026-11-02T12:00:00Z");
  const rows = [
    { ...orders[0], date: "2026-11-01", amount: 10 },
    { ...orders[0], date: "2026-11-02", amount: 20 },
    { ...orders[0], date: "2026-10-31", amount: 30 },
    { ...orders[0], date: "2025-11-01", amount: 40 },
    { ...orders[0], date: "2026-11-03", amount: 50 },
  ];
  for (const [period, count, revenue] of [
    ["week", 1, 20],
    ["month", 2, 30],
    ["quarter", 3, 60],
    ["year", 3, 60],
  ] as const) {
    const [top] = getCategorySales(initialProducts, rows, period, now);
    assert.equal(top.sales, count);
    assert.equal(top.revenue, revenue);
    assert.equal(top.share, 1);
  }
  const [top] = getCategorySales(
    initialProducts,
    [
      { ...orders[0], date: "2026-10-26" },
      { ...orders[0], date: "2026-10-25" },
    ],
    "week",
    new Date("2026-11-01T12:00:00Z"),
  );
  assert.equal(top.sales, 1);
});

test("chart periods keep samples and labels aligned without losing endpoints", () => {
  const values = Array.from({ length: 30 }, (_, i) => i + 1);
  for (const period of ["week", "month", "quarter", "year"] as const) {
    const samples = getPeriodSeries(values, period);
    assert.equal(samples.length, getChartLabels(period).length);
    assert.equal(samples.at(-1), 30);
    assert.ok(samples.every(Number.isFinite));
  }
  assert.equal(getPeriodSeries(values, "week")[0], 24);
  assert.deepEqual(
    getChartLabels("month", 15).filter((_, i) => i % 2 === 0),
    [
      "Nov 01",
      "Nov 05",
      "Nov 09",
      "Nov 13",
      "Nov 17",
      "Nov 21",
      "Nov 25",
      "Nov 29",
    ],
  );
  assert.deepEqual(getPeriodSeries([], "year"), []);
});

test("empty sales, missing products and invalid amounts never invent category sales", () => {
  const rows = getCategorySales(
    initialProducts,
    [
      { ...orders[0], productId: "missing" },
      { ...orders[0], amount: -1 },
      { ...orders[0], amount: NaN },
      { ...orders[0], date: "invalid" },
      { ...orders[0], status: "Pending" },
      { ...orders[0], status: "Refunded" },
    ],
    "month",
    new Date("2026-11-09T12:00:00Z"),
  );
  assert.ok(
    rows.every(
      (row) => row.sales === 0 && row.revenue === 0 && row.share === 0,
    ),
  );
  assert.deepEqual(getCategorySales([], orders, "month"), []);
});

test("category revenue sums payments in paise and supports categories from products", () => {
  const rows = getCategorySales(
    [{ ...initialProducts[0], category: "New category" }],
    [
      { ...orders[0], amount: 0.1 },
      { ...orders[0], amount: 0.2 },
    ],
    "month",
    new Date("2026-11-09T12:00:00Z"),
  );
  assert.equal(rows[0].category, "New category");
  assert.equal(rows[0].revenue, 0.3);
});

test("rounded category arcs handle tiny slices, empty sales and a complete ring", () => {
  assert.equal(categoryArcPath(0, 0), "");
  assert.equal(categoryArcPath(0, NaN), "");
  for (const [start, end] of [
    [0, 0.001],
    [0, 178],
    [180, 359.9],
    [0, 360],
  ]) {
    const path = categoryArcPath(start, end);
    assert.ok(path.startsWith("M"));
    assert.ok(path.endsWith("Z"));
    assert.doesNotMatch(path, /NaN|Infinity/);
    assert.match(path, /A85,85/);
    assert.match(path, /A65,65/);
  }
  assert.equal((categoryArcPath(0, 360).match(/M/g) ?? []).length, 2);
});
test("CSV preserves quotes and newlines and neutralizes spreadsheet formulas", () => {
  assert.equal(
    toCsv([["a,b", 'a"b', '=HYPERLINK("x")', 25]]),
    '"a,b","a""b","\'=HYPERLINK(""x"")","25"',
  );
});
test("chart points map to known endpoints, including one data point", () => {
  assert.equal(chartPoints([2000, 5500]), "0,240 800,0");
  assert.equal(chartPoints([2000]), "0,240");
});
test("restored product data must have valid prices, categories and statuses", () => {
  assert.ok(initialProducts.every(isProduct));
  assert.equal(isProduct({ ...initialProducts[0], price: -5 }), false);
  assert.equal(
    isProduct({ ...initialProducts[0], status: "unexpected" }),
    false,
  );
  assert.equal(isProduct(null), false);
});
