import { defineConfig, devices } from "@playwright/test";

import { ADDRESS, FIRST, usedBy } from "./tests/who.js";

/**
 * End-to-end tests: a real browser against the production image.
 *
 * Not the dev servers. What these tests are for is "the thing that would be
 * shipped works", and the dev servers are not that thing — the two problems
 * Step 7 found never showed up on them (docs/06-testing.md).
 */
export default defineConfig({
  testDir: "./tests",

  // There is one database, and in it one save for each who plays, and nearly
  // every test plays as the same person. Tests that ran side by side would
  // move each other's player, so they take turns.
  workers: 1,
  fullyParallel: false,

  // A test that passes on the second try has not passed. Fix it or delete it.
  retries: 0,
  // `test.only` left in by accident would silently skip everything else.
  forbidOnly: process.env.CI !== undefined && process.env.CI !== "",

  reporter: [["list"]],
  timeout: 30_000,
  expect: { timeout: 5_000 },

  use: {
    // Both SPAs and the API are one origin in production, so this is the only
    // address the tests need.
    baseURL: ADDRESS,

    // Every browser here says that it is used by the first person. While there
    // is nobody else it would not have to. The tests of who plays add others
    // (people.spec.ts), who are there from then on, and a browser that says
    // nothing is then asked before it is shown anything.
    storageState: usedBy(FIRST),

    // What a failed test leaves behind, in test-results/: the page as it
    // looked, and a recording of everything up to that point. Neither is kept
    // for a test that passes. The pictures a test asks for are, in
    // test-results/pictures/ (`keepPicture` in tests/helpers.ts).
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },

  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
