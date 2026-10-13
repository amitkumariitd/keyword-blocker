// The background worker is the only place that changes the keyword list
// and Chrome's blocking rules. The popup asks it to act by message.

importScripts("shared.js");

const RESUME_ALARM = "resume";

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

// Rebuilds Chrome's blocking rules from the keyword list. Called after
// every change and whenever a timed pause ends.
async function applyRules() {
  const state = await loadState();
  const now = Date.now();
  const active = activeKeywords(state, now);

  // The rule sends a blocked page load to an empty extension page, which
  // asks to have its tab closed. The site itself is never fetched.
  const addRules = active.map((keyword, i) => ({
    id: i + 1,
    priority: 1,
    action: {
      type: "redirect",
      redirect: { extensionPath: "/blocked.html" },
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
  await closeOpenTabs(active);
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

function isWebAddress(address) {
  return /^https?:\/\//i.test(address || "");
}

// The first active keyword that blocks this address, or null. Only web
// addresses are checked, so the blocked page itself is never blocked.
function keywordBlocking(active, address) {
  if (!isWebAddress(address)) return null;
  return active.find((keyword) => {
    try {
      return new RegExp(keywordToRegex(keyword), "i").test(address);
    } catch {
      return false;
    }
  }) || null;
}

// Tabs already asked to close. A blocked load can be seen twice (the
// address change and the empty page), and the second must not open a
// second new tab.
const closing = new Set();

chrome.tabs.onRemoved.addListener((tabId) => closing.delete(tabId));

async function closeTabs(tabs) {
  const fresh = tabs.filter((tab) => !closing.has(tab.id));
  if (fresh.length === 0) return;
  fresh.forEach((tab) => closing.add(tab.id));

  // Closing every tab in a window would close the window too, so such a
  // window first gets a new empty tab to stay open with.
  const windowIds = new Set(fresh.map((tab) => tab.windowId));
  for (const windowId of windowIds) {
    const all = await chrome.tabs.query({ windowId });
    if (all.every((tab) => closing.has(tab.id))) {
      await chrome.tabs.create({ windowId });
    }
  }
  // Not awaited: a page that asks "Leave site?" keeps Chrome from
  // finishing the close until the user answers, and waiting here would
  // hold up every change and check queued behind this one.
  chrome.tabs.remove(fresh.map((tab) => tab.id)).catch(() => {});
}

// Chrome's rules only stop new page loads. Tabs already open on a blocked
// site (a keyword was just added, or a pause just ended) are closed here.
async function closeOpenTabs(active) {
  if (active.length === 0) return;
  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  await closeTabs(tabs.filter((tab) => keywordBlocking(active, tab.url)));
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

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // The empty page a blocked load lands on asks for its tab to be closed.
  // It changes no list or rule, so it does not wait in the queue.
  if (message.type === "closeTab") {
    if (sender.tab) closeTabs([sender.tab]).catch(() => {});
    return false;
  }
  const handler = handlers[message.type];
  if (!handler) return false;
  enqueue(() => handler(message)).then(
    reply,
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});

// Chrome's rules only see pages fetched from the network. A site can also
// show a page from its own offline copy (x.com does), or change its
// address without loading a new page. Any tab whose address changes to a
// blocked one is closed here. The check only reads the list, so it runs
// at once rather than waiting behind queued changes.
async function closeTabIfListed(tab, address) {
  const active = activeKeywords(await loadState(), Date.now());
  if (keywordBlocking(active, address)) await closeTabs([tab]);
}

chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (isWebAddress(change.url)) {
    closeTabIfListed(tab, change.url).catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RESUME_ALARM) enqueue(applyRules);
});

// Pauses may have ended while Chrome was closed.
chrome.runtime.onStartup.addListener(() => enqueue(applyRules));
chrome.runtime.onInstalled.addListener(() => enqueue(applyRules));
