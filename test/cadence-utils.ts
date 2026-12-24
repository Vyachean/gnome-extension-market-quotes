import assert from "node:assert/strict";
import test from "node:test";
import {
  CADENCE_UNITS,
  chosenCadenceUnit,
  convertCadenceAmount,
  parseCadenceAmount,
} from "../src/prefs/cadence-utils.js";

await test("cadence amount parsing enforces integer bounds for every unit", () => {
  for (const [index, unit] of CADENCE_UNITS.entries()) {
    const minimum = Math.ceil(5 / unit.seconds);
    const maximum = Math.floor(86_400 / unit.seconds);
    assert.equal(parseCadenceAmount(String(minimum), index), minimum * unit.seconds);
    assert.equal(parseCadenceAmount(String(maximum), index), maximum * unit.seconds);
    assert.equal(parseCadenceAmount(String(maximum + 1), index), undefined);
    assert.equal(parseCadenceAmount("1.5", index), undefined);
    assert.equal(parseCadenceAmount("999999999999999999999", index), undefined);
  }
  assert.equal(parseCadenceAmount("4", 0), undefined);
  assert.equal(parseCadenceAmount("0", 0), undefined);
});

await test("common cadence values round trip using the largest exact unit", () => {
  for (const seconds of [90, 120, 3600, 86_400]) {
    const unit = chosenCadenceUnit(seconds);
    const amount = convertCadenceAmount(seconds, unit);
    assert.notEqual(amount, undefined);
    assert.equal(parseCadenceAmount(amount ?? "", unit), seconds);
  }
});

await test("unit conversion returns only exact amounts", () => {
  assert.equal(convertCadenceAmount(120, 1), "2");
  assert.equal(convertCadenceAmount(90, 1), undefined);
  assert.equal(convertCadenceAmount(120, 2), undefined);
  assert.equal(parseCadenceAmount("2", 1), 120);
});
