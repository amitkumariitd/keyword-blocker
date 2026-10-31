// Run with: node --test test/
const test = require("node:test");
const assert = require("node:assert");
const s = require("../shared.js");

function blocks(keyword, address) {
  return new RegExp(s.keywordToRegex(keyword), "i").test(address);
}

test("a site keyword blocks the site and its subdomains only", () => {
  const k = { text: "x.com" };
  assert.ok(blocks(k, "https://x.com/home"));
  assert.ok(blocks(k, "https://mobile.x.com/"));
  assert.ok(blocks(k, "https://x.com:8443/a?b#c"));
  assert.ok(blocks(k, "https://x.com"));
  assert.ok(!blocks(k, "https://netflix.com/"));
  assert.ok(!blocks(k, "https://x.com.evil.io/"));
  assert.ok(!blocks(k, "https://example.org/?q=x.com"));
});

test("a plain word blocks any address that contains it", () => {
  const k = { text: "newindianexpress" };
  assert.ok(blocks(k, "https://www.newindianexpress.com/nation"));
  assert.ok(blocks(k, "https://google.com/search?q=NewIndianExpress"));
  assert.ok(!blocks(k, "https://thehindu.com/"));
});

test("special characters in a plain word are taken literally", () => {
  const k = { text: "c++ news" };
  assert.ok(blocks(k, "https://a.com/c++ news"));
  assert.ok(!blocks(k, "https://a.com/cccc news"));
});

test("a regex keyword keeps its own anchors", () => {
  const k = { text: "^https://(www\\.)?quora\\.com/", regex: true };
  assert.ok(blocks(k, "https://www.quora.com/topic"));
  assert.ok(!blocks(k, "https://google.com/?u=https://quora.com/"));
});

test("every pattern matches the whole address", () => {
  for (const k of [{ text: "x.com" }, { text: "xnxx" },
                   { text: "quora", regex: true }]) {
    const url = "https://www.x.com/xnxx/quora?a=1#top";
    const m = url.match(new RegExp(s.keywordToRegex(k), "i"));
    assert.strictEqual(m[0], url);
  }
});

test("pause timing", () => {
  const now = 1_000_000;
  assert.ok(!s.isPaused(0, now));
  assert.ok(s.isPaused(s.FOREVER, now));
  assert.ok(s.isPaused(s.pauseEnd(2, now), now + 119_000));
  assert.ok(!s.isPaused(s.pauseEnd(2, now), now + 120_000));
  assert.strictEqual(s.pauseEnd(0, now), 0);
  assert.strictEqual(s.formatLeft(now + 102_000, now), "1:42");
  assert.strictEqual(s.formatLeft(now - 5, now), "0:00");
  assert.strictEqual(s.formatLeft(s.pauseEnd(60, now), now), "1:00:00");
  assert.strictEqual(s.formatLeft(now + 3599_000, now), "59:59");
});

test("block this site uses the site name without www", () => {
  assert.strictEqual(s.siteFromUrl("https://www.quora.com/topic?x=1"), "quora.com");
  assert.strictEqual(s.siteFromUrl("https://Mobile.X.com/home"), "mobile.x.com");
  assert.strictEqual(s.siteFromUrl("http://127.0.0.1:8080/a"), "127.0.0.1");
  assert.strictEqual(s.siteFromUrl("chrome://extensions"), "");
  assert.strictEqual(s.siteFromUrl("chrome-extension://abc/blocked.html"), "");
  assert.strictEqual(s.siteFromUrl("not a url"), "");
});

test("a request can be accepted only in the 30 seconds after its wait", () => {
  const now = 1_000_000;
  const r = s.requestFor("pause", 5, 2, now);
  assert.strictEqual(s.requestStage(r, now), "waiting");
  assert.strictEqual(s.requestStage(r, now + 119_999), "waiting");
  assert.strictEqual(s.requestStage(r, now + 120_000), "ready");
  assert.strictEqual(s.requestStage(r, now + 149_999), "ready");
  assert.strictEqual(s.requestStage(r, now + 150_000), "none");
  assert.strictEqual(s.requestStage(undefined, now), "none");
});

test("with no wait, a request can be accepted at once", () => {
  const now = 1_000_000;
  assert.strictEqual(s.waitMinutes({ text: "x.com", waitMinutes: 0 }), 0);
  assert.strictEqual(s.requestStage(s.requestFor("remove", undefined, 0, now), now), "ready");
});

test("a keyword waits 1 minute unless set otherwise", () => {
  assert.strictEqual(s.waitMinutes({ text: "x.com" }), 1);
  assert.strictEqual(s.waitMinutes({ text: "x.com", waitMinutes: 10 }), 10);
});
