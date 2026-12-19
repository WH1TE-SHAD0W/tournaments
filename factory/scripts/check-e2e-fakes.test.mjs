import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { check, fakesApi, findFakers, main, routeMatchers, LIST_PATH } from "./check-e2e-fakes.mjs";

const roots = [];
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

function repo(files, listed = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-fakes-"));
  roots.push(root);
  for (const [file, code] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), code);
  }
  fs.mkdirSync(path.join(root, path.dirname(LIST_PATH)), { recursive: true });
  fs.writeFileSync(path.join(root, LIST_PATH), JSON.stringify({ about: "test", files: listed }));
  return root;
}

const REAL = "test('registers', async ({ page }) => { await page.goto('/register'); await page.waitForResponse('**/api/register'); });";
const FAKE = "test('registers', async ({ page }) => { await page.route('**/api/register', (r) => r.fulfill({ status: 200, body: '{}' })); });";

describe("check-e2e-fakes (#733)", () => {
  it("#733: is red on a new spec file that fakes /api/register, and names the file", () => {
    const errors = main([], repo({ "e2e/new.spec.ts": FAKE }));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^e2e\/new\.spec\.ts fakes an address under \/api\//);
  });

  it("#733: is green on a spec file that uses the real server", () => {
    assert.deepEqual(main([], repo({ "e2e/real.spec.ts": REAL })), []);
  });

  it("#733: allows fakes of other sites, such as Turnstile", () => {
    const code = "await context.route('https://challenges.cloudflare.com/turnstile/**', (r) => r.fulfill({ body: '' }));";
    assert.deepEqual(main([], repo({ "e2e/t.spec.ts": code })), []);
  });

  it("#733: catches regex, predicate, catch-all and helper-file fakes", () => {
    const root = repo({
      "e2e/a.spec.ts": "await page.route(/\\/api\\/register(\\?|$)/, (r) => r.fulfill({}));",
      "e2e/b.spec.ts": "await page.route((url) => url.pathname === '/api/config', (r) => r.fulfill({}));",
      "e2e/c.spec.ts": "await page.route('**/*', (r) => r.fulfill({}));",
      "e2e/helpers/mock.ts": "export const mock = (page) => page.route(API_URL, (r) => r.abort());",
    });
    assert.deepEqual(findFakers(root), ["e2e/a.spec.ts", "e2e/b.spec.ts", "e2e/c.spec.ts", "e2e/helpers/mock.ts"]);
  });

  it("#733: a matcher whose reach cannot be read counts as a fake unless it names a third-party host", () => {
    const fakes = ["page.route(/[/]api[/]register/, h)", "page.route(url, h)", "page.route(/.*/, h)", "page.route('/**', h)", "page.route(() => true, h)"];
    for (const code of fakes) assert.deepEqual(routeMatchers(code).map(fakesApi), [true], code);
    const allowed = ["page.route((u) => u.hostname === 'challenges.cloudflare.com', h)", "page.route('https://challenges.cloudflare.com/**', h)", "page.route('**/*.png', h)"];
    for (const code of allowed) assert.deepEqual(routeMatchers(code).map(fakesApi), [false], code);
  });

  it("#733: any routeFromHAR counts as a fake", () => {
    assert.deepEqual(findFakers(repo({ "e2e/h.spec.ts": "await page.routeFromHAR('e2e/net.har');" })), ["e2e/h.spec.ts"]);
  });

  it("#733: a base ref git cannot read stops the check instead of skipping the shrink rule", () => {
    assert.throws(() => main(["--base", "no-such-ref"], repo({ "e2e/real.spec.ts": REAL })));
  });

  it("#733: a listed exception passes; a stale entry must be removed", () => {
    assert.deepEqual(main([], repo({ "e2e/old.spec.ts": FAKE }, ["e2e/old.spec.ts"])), []);
    const errors = main([], repo({ "e2e/old.spec.ts": REAL }, ["e2e/old.spec.ts"]));
    assert.deepEqual(errors, [`${LIST_PATH} lists e2e/old.spec.ts, which no longer fakes /api/: remove the entry.`]);
  });

  it("#733: the exception list may only get shorter than the base's", () => {
    const errors = check({ fakers: ["e2e/a.spec.ts", "e2e/b.spec.ts"], listed: ["e2e/a.spec.ts", "e2e/b.spec.ts"], baseListed: ["e2e/a.spec.ts"] });
    assert.deepEqual(errors, [`${LIST_PATH} gained e2e/b.spec.ts; the list may only get shorter.`]);
    assert.deepEqual(check({ fakers: [], listed: [], baseListed: ["e2e/a.spec.ts"] }), []);
  });

  it("#733: reads the first argument of each route call", () => {
    assert.deepEqual(routeMatchers("page.route('**/api/x', h); ctx.routeFromHAR(\"api.har\", { url: '**' });"), ["'**/api/x'", '"api.har"']);
    assert.equal(fakesApi("'https://challenges.cloudflare.com/**'"), false);
    assert.equal(fakesApi("'**'"), true);
  });

  it("#733: the repository's e2e/ matches its exception list", () => {
    assert.deepEqual(main(), []);
  });
});
