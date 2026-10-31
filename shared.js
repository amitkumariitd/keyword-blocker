// Rules shared by the background worker and the popup.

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

// Pausing or removing a keyword is a request first. It can be accepted only
// once the keyword's wait has passed, and only for 30 seconds after that;
// a request not accepted in time has to be made again.
// Each keyword's wait is picked when it is added and can be changed later.
// The pause length is picked when pausing.
const DEFAULT_WAIT_MINUTES = 1;
const WAIT_CHOICES = [0, 1, 5];
const PAUSE_CHOICES = [2, 5, 60, FOREVER];
const ACCEPT_WINDOW_MS = 30000;

function waitMinutes(keyword) {
  return keyword.waitMinutes ?? DEFAULT_WAIT_MINUTES;
}

function requestFor(action, minutes, wait, now = Date.now()) {
  return { action, minutes, readyAt: now + wait * 60000 };
}

// "waiting" until the wait is over, "ready" for the 30 seconds after it,
// and "none" when there is no request or it ran out unaccepted.
function requestStage(request, now = Date.now()) {
  if (!request) return "none";
  if (now < request.readyAt) return "waiting";
  if (now < request.readyAt + ACCEPT_WINDOW_MS) return "ready";
  return "none";
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// "quora.com" is treated as a site: it blocks quora.com and its
// subdomains, but not an unrelated site like notquora.com.
function looksLikeDomain(text) {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(text);
}

// Every pattern matches the whole address.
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
    siteFromUrl, formatLeft, DEFAULT_WAIT_MINUTES, ACCEPT_WINDOW_MS,
    WAIT_CHOICES, PAUSE_CHOICES, waitMinutes, requestFor, requestStage,
  };
}
