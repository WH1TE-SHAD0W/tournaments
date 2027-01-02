import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { auditPage, plainSummary, share } from "./check-findable.mjs";

const URL_ = "https://site.example.test/work/a/";
const many = (n) => Array(n).fill("word").join(" ");
const PAGE = `<!doctype html><html lang="en"><head><title>Order totals, a case study</title>
<meta name="description" content="How the totals of every order are counted, checked and shown, and why it was done this way.">
<link rel="canonical" href="${URL_}"><meta property="og:title" content="Order totals"><meta property="og:description" content="How they are counted.">
<meta property="og:url" content="${URL_}"><meta property="og:image" content="https://site.example.test/og/a.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Order totals","author":{"@type":"Person","name":"Anna Smith"}}</script></head>
<body><h1>Order totals</h1><h2>Why</h2><p>${many(120)}</p><img src="/a.png" alt="A chart">
<details data-plain-summary><summary>Read as text</summary><div>${many(50)}</div></details></body></html>`;
const SITE = { path: "/work/a/", sitemap: `<loc>${URL_}</loc>`, llms: `- [Order totals](${URL_}): how the totals of an order are counted`, robots: "User-agent: *\nAllow: /", exists: () => true };
const missing = (html, site = {}) => {
  const r = auditPage(html, { ...SITE, ...site });
  return [...r.seo, ...r.ai].filter((c) => !c.ok).map((c) => c.name);
};

describe("check-findable (factory/rules/findable.md)", () => {
  it("passes a page that has everything", () => {
    assert.deepEqual(missing(PAGE), []);
    const r = auditPage(PAGE, SITE);
    assert.equal(share(r.seo), 100);
    assert.equal(share(r.ai), 100);
  });

  it("names each thing that is missing, and only that", () => {
    const cases = [
      [PAGE.replace(/<title>.*?<\/title>/, "<title>Hi</title>"), "title of 10 to 65 characters"],
      [PAGE.replace("<h1>Order totals</h1>", ""), "one h1"],
      [PAGE.replace("<h2>Why</h2>", "<h4>Why</h4>"), "heading levels in order"],
      [PAGE.replace(' alt="A chart"', ""), "every image has alt text"],
      [PAGE.replace(/<meta property="og:image"[^>]*>/, ""), "social preview image that exists"],
      [PAGE.replace(/<script type="application[\s\S]*?<\/script>/, ""), "structured data that says what it is and who made it"],
      [PAGE.replace('{"@context"', '{@context"'), "structured data that says what it is and who made it"],
      [PAGE.replace(" data-plain-summary", ""), "plain summary of 40 to 150 words"],
      [PAGE.replace(' lang="en"', ""), "language named"],
    ];
    for (const [html, name] of cases) assert.deepEqual(missing(html), [name]);
  });

  it("looks at the files beside the page", () => {
    assert.deepEqual(missing(PAGE, { sitemap: "" }), ["in the sitemap"]);
    assert.deepEqual(missing(PAGE, { llms: `- [Order totals](${URL_})` }), ["in llms.txt, with a sentence about it"]);
    assert.deepEqual(missing(PAGE, { exists: () => false }), ["social preview image that exists"]);
    assert.deepEqual(missing(PAGE, { robots: "User-agent: GPTBot\nDisallow: /" }).includes("AI crawlers allowed"), true);
  });

  it("does not count text that only a script would show", () => {
    const empty = PAGE.replace(`<p>${many(120)}</p>`, `<script>const text = "${many(300)}"</script>`);
    assert.deepEqual(missing(empty), ["at least 150 words readable without a script"]);
  });

  it("reads a summary to the end of its own element", () => {
    assert.equal(plainSummary("<div data-plain-summary><div>one</div> two</div> three"), "one two");
    assert.equal(plainSummary("<p>none</p>"), "");
  });
});
