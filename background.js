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
  return chrome.storage.local.get({ keywords: [] });
}

function activeKeywords({ keywords }, now) {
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
async function scheduleNextResume({ keywords }, now) {
  const ends = keywords.map((k) => k.pausedUntil)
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

const WAIT_ERROR = "The wait must be none, 1 min or 5 min.";

async function addKeyword({ text, regex, waitMinutes: wait = DEFAULT_WAIT_MINUTES }) {
  const clean = (text || "").trim();
  if (!clean) return { ok: false, error: "Type a keyword first." };
  if (!WAIT_CHOICES.includes(wait)) return { ok: false, error: WAIT_ERROR };
  const keyword = {
    text: regex ? clean : clean.toLowerCase(),
    regex: Boolean(regex),
    pausedUntil: 0,
    waitMinutes: wait,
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

// Saves a change to one keyword. Returns an error message if the keyword
// is gone, else "".
async function updateKeyword(text, change) {
  const { keywords } = await loadState();
  const keyword = keywords.find((k) => k.text === text);
  if (!keyword) return "That keyword is no longer in the list.";
  await chrome.storage.local.set({
    keywords: keywords.map((k) => (k === keyword ? change(k) : k)),
  });
  return "";
}

// action: "pause" (with minutes from PAUSE_CHOICES) or "remove". Starts
// the wait; nothing changes until the request is accepted. A new request
// replaces any earlier one.
async function requestChange({ text, action, minutes }) {
  const valid = action === "remove"
    || (action === "pause" && PAUSE_CHOICES.includes(minutes));
  if (!valid) return { ok: false, error: "Unknown request." };
  const error = await updateKeyword(text, (k) => ({
    ...k,
    request: requestFor(action, minutes, waitMinutes(k)),
  }));
  return error ? { ok: false, error } : { ok: true };
}

async function cancelRequest({ text }) {
  await updateKeyword(text, ({ request, ...k }) => k);
  return { ok: true };
}

async function acceptRequest({ text }) {
  const { keywords } = await loadState();
  const keyword = keywords.find((k) => k.text === text);
  if (!keyword) return { ok: false, error: "That keyword is no longer in the list." };
  const { request, ...rest } = keyword;
  const stage = requestStage(request);
  if (stage === "waiting") return { ok: false, error: "The wait isn't over yet." };
  if (stage === "none") return { ok: false, error: "Too late. Ask again." };

  const next = request.action === "remove"
    ? keywords.filter((k) => k !== keyword)
    : keywords.map((k) => (k === keyword
      ? { ...rest, pausedUntil: pauseEnd(request.minutes) }
      : k));
  await chrome.storage.local.set({ keywords: next });
  await applyRules();
  return { ok: true };
}

// Ending a pause early blocks again, so it needs no wait.
async function resumeKeyword({ text }) {
  await updateKeyword(text, (k) => ({ ...k, pausedUntil: 0 }));
  await applyRules();
  return { ok: true };
}

async function setWait({ text, minutes }) {
  if (!WAIT_CHOICES.includes(minutes)) return { ok: false, error: WAIT_ERROR };
  const error = await updateKeyword(text, (k) => ({ ...k, waitMinutes: minutes }));
  return error ? { ok: false, error } : { ok: true };
}

const handlers = {
  add: addKeyword,
  request: requestChange,
  cancel: cancelRequest,
  accept: acceptRequest,
  resume: resumeKeyword,
  setWait,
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
chrome.runtime.onInstalled.addListener(() => enqueue(async () => {
  // Left over from the removed "Pause all".
  await chrome.storage.local.remove("pauseAllUntil");
  await applyRules();
}));
