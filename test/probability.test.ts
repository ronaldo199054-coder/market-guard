import { test } from "node:test";
import assert from "node:assert/strict";
import { annualisedVol, costToMovePool, divergenceRisk, modelProbability, normCdf, probAbove, probTouch } from "../src/checks/probability.js";

const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

test("normal CDF", () => {
  near(normCdf(0), 0.5, 1e-7); near(normCdf(1.96), 0.975, 1e-4); near(normCdf(-1), 0.158655, 1e-5);
});

test("probAbove: at-the-money slightly below 50% (lognormal), monotone in strike", () => {
  const p = probAbove(100, 100, 0.6, 0.1);
  assert.ok(p < 0.5 && p > 0.45);
  assert.ok(probAbove(100, 90, 0.6, 0.1) > p && probAbove(100, 110, 0.6, 0.1) < p);
  assert.equal(probAbove(100, 90, 0.6, 0), 1);
});

test("probTouch is about twice the terminal probability and capped", () => {
  const t = probTouch(100, 120, 0.8, 0.5);
  const a = probAbove(100, 120, 0.8, 0.5);
  assert.ok(t > a && t < 3 * a);
  near(t, 2 * (1 - normCdf(Math.log(1.2) / (0.8 * Math.sqrt(0.5)))), 1e-9);
  assert.equal(probTouch(100, 100, 0.5, 1), 1);
  assert.equal(modelProbability({ kind: "touch-up", strikes: [90], spot: 100, sigma: 0.5, years: 1 }), 1);
});

test("range probability equals difference of tails", () => {
  const r = modelProbability({ kind: "range", strikes: [46000, 48000], spot: 47477, sigma: 0.59, years: 0.0009 })!;
  near(r, probAbove(47477, 46000, 0.59, 0.0009) - probAbove(47477, 48000, 0.59, 0.0009), 1e-9);
  assert.ok(r > 0.4 && r < 0.8);
});

test("annualised vol from daily closes", () => {
  const closes = Array.from({ length: 60 }, (_, i) => 100 * Math.exp((i % 2 ? 1 : -1) * 0.02));
  near(annualisedVol(closes)!, 0.04 * Math.sqrt(365) * Math.sqrt(60 / 59) * 1, 0.05);
  assert.equal(annualisedVol([1, 2]), undefined);
});

test("divergence risk bands", () => {
  assert.equal(divergenceRisk(0.35, 0.33).severity, "info");
  assert.equal(divergenceRisk(0.5, 0.4).severity, "low");
  assert.equal(divergenceRisk(0.5, 0.3).severity, "medium");
  assert.equal(divergenceRisk(0.9, 0.2).severity, "high");
});

test("cost to move a constant-product pool", () => {
  // $1M pool, price x4 => quote reserve 500k * (2-1) = 500k
  near(costToMovePool(1_000_000, 1, 4), 500_000, 1);
  // price /4 => base worth 500k * (1-0.5)/0.5 = 500k
  near(costToMovePool(1_000_000, 1, 0.25), 500_000, 1);
});
