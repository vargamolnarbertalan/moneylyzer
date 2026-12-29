// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { removalSummary } from "../src/removal.ts";

test("removalSummary says exactly what goes", () => {
  assert.equal(
    removalSummary("Example Corp", 3, 500),
    "This permanently deletes Example Corp, its 3 transactions and its 500 stored daily prices.",
  );
  assert.equal(removalSummary("Gold (XAU)", 1, 1), "This permanently deletes Gold (XAU), its 1 transaction and its 1 stored daily price.");
  assert.equal(removalSummary("New one", 0, 0), "This permanently deletes New one.");
});
