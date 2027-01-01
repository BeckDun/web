import { test } from "node:test";
import assert from "node:assert/strict";
import { occurrences } from "../server/routes/training.ts";

test("no weekdays means just the start date", () => {
  assert.deepEqual(occurrences("2027-01-06", [], 4), ["2027-01-06"]);
});

test("weekdays repeat for the given weeks, never before the start date", () => {
  // 2027-01-06 is a Wednesday. Tue/Thu for 2 weeks: Tue Jan 5 is before the start.
  assert.deepEqual(occurrences("2027-01-06", [2, 4], 2), ["2027-01-07", "2027-01-12", "2027-01-14"]);
  // Sunday and Saturday, across a month end.
  assert.deepEqual(occurrences("2027-01-31", [0, 6], 2), ["2027-01-31", "2027-02-06", "2027-02-07", "2027-02-13"]);
});
