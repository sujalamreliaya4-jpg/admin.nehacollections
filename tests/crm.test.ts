import test from "node:test";
import assert from "node:assert/strict";
import { crmCurrency, defaultCrmFilters, formatCrmMoney, getCrmDemoData, getCrmStages, toggleCrmStage } from "../lib/crm.ts";

const now = new Date("2026-11-24T12:00:00Z");

test("CRM default demo matches the reference pipeline, regions, risks and win rate", () => {
  const data = getCrmDemoData("month", "all", now);
  assert.deepEqual(data.pipeline.map((stage) => [stage.stage, stage.count, stage.value]), [
    ["Prospecting", 150, 450000], ["Qualified", 100, 600000], ["Negotiation", 60, 480000], ["Closed Won", 30, 450000],
  ]);
  assert.equal(data.atRisk.reduce((sum, reason) => sum + reason.count, 0), 25);
  assert.equal(data.atRisk.reduce((sum, reason) => sum + reason.percentage, 0), 100);
  assert.equal(data.winRate.winRate, 68.5);
  assert.equal(data.winRate.target, 70);
  assert.equal(data.leadVelocity.total, 84);
  assert.equal(data.actions.length, 8);
  assert.equal(data.geographic[0].region, "North America");
  assert.equal(data.geographic[0].revenue, 450000);
  assert.ok(data.geographic.every((region, index) => !index || region.revenue <= data.geographic[index - 1].revenue));
});

test("all time horizons have the reference number of finite revenue and lead samples", () => {
  for (const [period, revenueCount, leadCount] of [["week", 7, 7], ["month", 15, 10], ["quarter", 13, 3]] as const) {
    const data = getCrmDemoData(period, "all", now);
    assert.equal(data.revenue.length, revenueCount);
    assert.equal(data.leadVelocity.trend.length, leadCount);
    assert.ok(data.revenue.every((row) => Number.isFinite(row.actual) && Number.isFinite(row.forecast) && row.period));
  }
  assert.equal(getCrmDemoData("quarter", "all", now).revenue[0].period, "Week 1");
});

test("team filters reproduce reference scaling without mutating the full-team data", () => {
  const all = getCrmDemoData("month", "all", now);
  const member = getCrmDemoData("month", "3", now);
  assert.equal(member.pipeline[0].count, 23);
  assert.equal(member.pipeline[0].value, 67500);
  assert.equal(member.revenue[0].actual, Math.round(all.revenue[0].actual * .15));
  assert.equal(member.leadVelocity.total, 13);
  assert.equal(member.winRate.winRate, 65.2);
  assert.equal(all.pipeline[0].count, 150);
});

test("configuration enforces two stages and recalculates filtered conversion rates", () => {
  const first = toggleCrmStage(defaultCrmFilters, "prospecting");
  const second = toggleCrmStage(first, "qualified");
  assert.equal(Object.values(second.pipelineStages).filter(Boolean).length, 2);
  assert.throws(() => toggleCrmStage(second, "negotiation"), /At least 2/);
  assert.equal(Object.values(defaultCrmFilters.pipelineStages).filter(Boolean).length, 4);
  const stages = getCrmStages(getCrmDemoData("month", "all", now), second);
  assert.deepEqual(stages.map((stage) => stage.stage), ["Negotiation", "Closed Won"]);
  assert.equal(stages[0].conversionRate, 50);
  assert.equal(stages[1].conversionRate, 100);
  assert.ok(stages.every((stage) => !/NaN|Infinity/.test(stage.color)));
});

test("probability, currency and stalled highlighting affect the intended displayed values", () => {
  const data = getCrmDemoData("month", "all", now);
  const stages = getCrmStages(data, { ...defaultCrmFilters, applyProbabilityWeighting: true, currency: "EUR", highlightStalledDeals: true });
  assert.equal(stages[0].value, 82800);
  assert.match(stages[2].color, /234, 88, 12/);
  assert.match(stages[0].color, /rgba\(40, 108, 240/);
  assert.equal(data.pipeline[0].value, 450000);
  assert.equal(crmCurrency(100, "EUR"), 92);
  assert.equal(formatCrmMoney(450000), "$450,000");
  assert.equal(formatCrmMoney(414000, "EUR"), "€414,000");
});
