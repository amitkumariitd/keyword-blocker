// The background worker is the only place that changes the keyword list
// and Chrome's blocking rules. The popup and the blocked page ask it to
// act by message, so a pause is in force before they reopen a page.

importScripts("shared.js");

const RESUME_ALARM = "resume";
const BLOCKED_PAGE = chrome.runtime.getURL("blocked.html");

let queue = Promise.resolve();

// Runs one change at a time, so two quick clicks cannot interleave their
// rule updates.
function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

async function loadState() {
  return chrome.storage.local.get({ keywords: [], pauseAllUntil: 0 });
}

function activeKeywords({ keywords, pauseAllUntil }, now) {
  if (isPaused(pauseAllUntil, now)) return [];
  return keywords.filter((k) => !isPaused(k.pausedUntil, now));
}

function blockedPageFor(keyword, address) {
  return `${BLOCKED_PAGE}?k=${encodeURIComponent(keyword.text)}#${address}`;
}

// Rebuilds Chrome's blocking rules from the keyword list. Called after
// every change and whenever a timed pause ends.
async function applyRules() {
  const state = await loadState();
  const now = Date.now();
  const active = activeKeywords(state, now);

  const addRules = active.map((keyword, i) => ({
    id: i + 1,
    priority: 1,
    action: {
      type: "redirect",
      redirect: { regexSubstitution: blockedPageFor(keyword, "\\0") },
    },
    condition: {
      regexFilter: keywordToRegex(keyword),
      resourceTypes: ["main_frame"],
    },
  }));
  const current = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: current.map((r) => r.id),
    addRules,
  });

  await scheduleNextResume(state, now);
  await blockOpenTabs(active);
}

// Wakes the worker when the soonest timed pause ends. Pauses with no end
// time never set an alarm.
async function scheduleNextResume({ keywords, pauseAllUntil }, now) {
  const ends = [pauseAllUntil, ...keywords.map((k) => k.pausedUntil)]
    .filter((t) => t !== FOREVER && t > now);
  if (ends.length === 0) {
    await chrome.alarms.clear(RESUME_ALARM);
    return;
  }
  await chrome.alarms.create(RESUME_ALARM, { when: Math.min(...ends) });
}

// Chrome's rules only stop new page loads. Tabs already open on a blocked
// site (a pause just ended, or a keyword was just added) are sent to the
// blocked page here.
async function blockOpenTabs(active) {
  if (active.length === 0) return;
  const matchers = active.map((keyword) => {
    try {
      return { keyword, re: new RegExp(keywordToRegex(keyword), "i") };
    } catch {
      return null;
    }
  }).filter(Boolean);

  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  for (const tab of tabs) {
    const hit = matchers.find((m) => m.re.test(tab.url));
    if (hit) {
      await chrome.tabs.update(tab.id, {
        url: blockedPageFor(hit.keyword, tab.url),
      });
    }
  }
}

async function addKeyword({ text, regex }) {
  const clean = (text || "").trim();
  if (!clean) return { ok: false, error: "Type a keyword first." };
  const keyword = {
    text: regex ? clean : clean.toLowerCase(),
    regex: Boolean(regex),
    pausedUntil: 0,
  };

  const { keywords } = await loadState();
  if (keywords.some((k) => k.text === keyword.text)) {
    return { ok: false, error: "That keyword is already in the list." };
  }
  const check = await chrome.declarativeNetRequest.isRegexSupported({
    regex: keywordToRegex(keyword),
  });
  if (!check.isSupported) {
    return { ok: false, error: `Chrome can't use that pattern (${check.reason}).` };
  }

  await chrome.storage.local.set({ keywords: [...keywords, keyword] });
  await applyRules();
  return { ok: true };
}

async function removeKeyword({ text }) {
  const { keywords } = await loadState();
  await chrome.storage.local.set({
    keywords: keywords.filter((k) => k.text !== text),
  });
  await applyRules();
  return { ok: true };
}

// minutes: 2 or 5 for a timed pause, FOREVER for no end, 0 to resume.
async function pauseKeyword({ text, minutes }) {
  const { keywords } = await loadState();
  const until = pauseEnd(minutes);
  await chrome.storage.local.set({
    keywords: keywords.map((k) =>
      k.text === text ? { ...k, pausedUntil: until } : k),
  });
  await applyRules();
  return { ok: true };
}

async function pauseAll({ minutes }) {
  await chrome.storage.local.set({ pauseAllUntil: pauseEnd(minutes) });
  await applyRules();
  return { ok: true };
}

const handlers = {
  add: addKeyword,
  remove: removeKeyword,
  pause: pauseKeyword,
  pauseAll,
};

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const handler = handlers[message.type];
  if (!handler) return false;
  enqueue(() => handler(message)).then(
    reply,
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RESUME_ALARM) enqueue(applyRules);
});

// Pauses may have ended while Chrome was closed.
chrome.runtime.onStartup.addListener(() => enqueue(applyRules));
chrome.runtime.onInstalled.addListener(() => enqueue(applyRules));
