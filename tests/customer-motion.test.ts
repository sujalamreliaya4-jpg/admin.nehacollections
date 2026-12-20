import test from "node:test";
import assert from "node:assert/strict";
import { customerChartEase, customerCurve, interpolateCustomerSeries } from "../lib/customer-motion.ts";

test("chart timing matches CSS ease and clamps frame progress", () => {
  assert.equal(customerChartEase(-1), 0);
  assert.equal(customerChartEase(2), 1);
  assert.ok(Math.abs(customerChartEase(.5) - .802403) < .00001);
  const frames = Array.from({ length: 101 }, (_, index) => customerChartEase(index / 100));
  assert.ok(frames.every((value, index) => value >= 0 && value <= 1 && (!index || value >= frames[index - 1])));
});

test("period changes and interrupted transitions preserve endpoints without invalid frames", () => {
  const from = [0, .5, 1];
  const to = [1, 0];
  assert.deepEqual(interpolateCustomerSeries(from, to, 0), [0, 1]);
  assert.deepEqual(interpolateCustomerSeries(from, to, .5), [.5, .5]);
  assert.deepEqual(interpolateCustomerSeries(from, to, 1), to);
  assert.deepEqual(interpolateCustomerSeries([], to, 0), to);
  assert.deepEqual(interpolateCustomerSeries(from, [], .5), []);
  const interrupted = interpolateCustomerSeries(from, to, .3);
  const continued = interpolateCustomerSeries(interrupted, [.2, .4, .6, .8], .5);
  assert.equal(continued.length, 4);
  assert.ok(continued.every((value) => Number.isFinite(value) && value >= 0 && value <= 1));
  assert.deepEqual(from, [0, .5, 1]);
});

test("natural lines and monotone funnel curves preserve coordinates for sparse and empty periods", () => {
  for (const type of ["natural", "monotone"] as const) {
    assert.equal(customerCurve([], 800, 200, type), "");
    assert.equal(customerCurve([.5], 800, 200, type), "M0,100");
    for (const values of [[0, 0], [1, 1, 1], [0, 1, 0], [1, .7, .3, 0]]) {
      const path = customerCurve(values, 800, 200, type);
      assert.ok(path.startsWith(`M0,${200 * (1 - values[0])}`));
      assert.ok(path.endsWith(`800,${200 * (1 - values.at(-1)!)}`));
      assert.doesNotMatch(path, /NaN|Infinity|undefined/);
    }
  }
  const coordinates = customerCurve([0, 1, 0], 600, 200).match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const expected = [0, 200, 100, 100, 200, 0, 300, 0, 400, 0, 500, 100, 600, 200];
  assert.equal(coordinates.length, expected.length);
  assert.ok(coordinates.every((coordinate, index) => Math.abs(coordinate - expected[index]) < 1e-8));
});
