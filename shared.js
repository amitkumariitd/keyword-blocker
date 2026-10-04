// Rules shared by the background worker, the popup and the blocked page.

// A pause with no end time; it lasts until the user removes it.
const FOREVER = -1;

function isPaused(pausedUntil, now = Date.now()) {
  return pausedUntil === FOREVER || now < (pausedUntil || 0);
}

function pauseEnd(minutes, now = Date.now()) {
  if (minutes === FOREVER) return FOREVER;
  if (minutes === 0) return 0;
  return now + minutes * 60000;
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// "quora.com" is treated as a site: it blocks quora.com and its
// subdomains, but not an unrelated site like notquora.com.
function looksLikeDomain(text) {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(text);
}

// Every pattern matches the whole address, so the blocked page is handed
// the full address it replaced and can reopen it after a pause.
function keywordToRegex(keyword) {
  if (keyword.regex) return `^.*(?:${keyword.text}).*$`;
  if (looksLikeDomain(keyword.text)) {
    const site = escapeRegex(keyword.text);
    return `^https?://([^/?#]*\\.)?${site}([/?#:].*)?$`;
  }
  return `^.*${escapeRegex(keyword.text)}.*$`;
}

// The keyword to add for "Block this site": the site's name without a
// leading "www.", so the whole site and its subdomains are blocked.
// Returns "" for pages that are not ordinary websites (chrome://, files).
function siteFromUrl(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

// "1:42" for the time left on a timed pause; "1:00:00" once it is an
// hour or more.
function formatLeft(pausedUntil, now = Date.now()) {
  const seconds = Math.max(0, Math.ceil((pausedUntil - now) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const ss = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

if (typeof module !== "undefined") {
  module.exports = {
    FOREVER, isPaused, pauseEnd, looksLikeDomain, keywordToRegex,
    siteFromUrl, formatLeft,
  };
}
