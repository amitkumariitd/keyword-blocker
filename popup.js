// The popup only shows the list and sends the user's clicks to the
// background worker; the worker changes the list and the blocking rules.

const ICONS = {
  pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 5h3v14H7zM14 5h3v14h-3z"/></svg>',
  resume: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 4l12 8-12 8z"/></svg>',
  cancel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  remove: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12h12l1-12M9 7V4h6v3"/></svg>',
};

const els = {
  form: document.getElementById("add-form"),
  keyword: document.getElementById("keyword"),
  regex: document.getElementById("regex"),
  times: document.getElementById("times"),
  error: document.getElementById("error"),
  currentSite: document.getElementById("current-site"),
  search: document.getElementById("search"),
  list: document.getElementById("list"),
  empty: document.getElementById("empty"),
  noMatch: document.getElementById("no-match"),
};

let state = { keywords: [] };
// The keyword whose pause choices are showing; kept across redraws so the
// menu stays open when the list changes.
let openMenu = null;
// The site in the tab the popup was opened over; "" on pages that are not
// ordinary websites, where there is nothing to block.
let currentSite = "";

async function send(message) {
  const result = await chrome.runtime.sendMessage(message);
  showError(result && !result.ok ? result.error : "");
  return result;
}

function showError(text) {
  els.error.textContent = text;
  els.error.hidden = !text;
}

function button(label, onClick, className) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (className) b.className = className;
  b.addEventListener("click", onClick);
  return b;
}

function iconButton(icon, title, onClick, className) {
  const b = button("", onClick, `icon ${icon} ${className || ""}`);
  b.innerHTML = ICONS[icon];
  b.title = title;
  b.setAttribute("aria-label", title);
  return b;
}

function countdownText(until, prefix, suffix) {
  if (until === FOREVER) return "Paused";
  return prefix + formatLeft(until) + suffix;
}

// Marks an element as a countdown so the once-a-second tick can update
// its text without redrawing the buttons around it.
function showCountdown(el, until, prefix = "", suffix = "") {
  el.dataset.until = until;
  el.dataset.prefix = prefix;
  el.dataset.suffix = suffix;
  el.textContent = countdownText(until, prefix, suffix);
}

function pauseLabel(minutes) {
  if (minutes === FOREVER) return "Until I resume";
  return minutes === 60 ? "1 hour" : `${minutes} min`;
}

// A "Wait [none / 1 min / 5 min]" drop-down.
function waitPicker(value, onChange) {
  const box = document.createElement("label");
  box.className = "wait";
  const select = document.createElement("select");
  for (const minutes of WAIT_CHOICES) {
    select.append(new Option(minutes === 0 ? "none" : `${minutes} min`, minutes));
  }
  select.value = value;
  select.addEventListener("change", () => onChange(Number(select.value)));
  box.append("Wait before pausing or removing ", select);
  return box;
}

// The wait a keyword gets when it is added.
let newWait = DEFAULT_WAIT_MINUTES;

function pill(className) {
  const el = document.createElement("span");
  el.className = `pill ${className}`;
  return el;
}

function renderCurrentSite() {
  const box = els.currentSite;
  box.hidden = !currentSite;
  if (!currentSite) return;

  const listed = state.keywords.some((k) => !k.regex && k.text === currentSite);
  if (listed) {
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = `${currentSite} is in your list.`;
    box.replaceChildren(note);
    return;
  }
  box.replaceChildren(button(`Block ${currentSite}`, async () => {
    const result = await send({
      type: "add", text: currentSite, regex: false, waitMinutes: newWait,
    });
    // The tab behind the popup has just been closed.
    if (result && result.ok) window.close();
  }));
}

// The pill and buttons for a pause or removal that is waiting to be
// accepted.
function renderRequest(row, keyword, stage) {
  const { request } = keyword;
  const what = request.action === "remove"
    ? "Remove"
    : request.minutes === FOREVER
      ? "Pause until resumed"
      : `Pause ${pauseLabel(request.minutes)}`;
  const status = pill(stage);
  if (stage === "waiting") {
    showCountdown(status, request.readyAt, `${what} in `);
    row.append(status);
  } else {
    showCountdown(status, request.readyAt + ACCEPT_WINDOW_MS, "", " to accept");
    row.append(status, button(`Accept`, () =>
      send({ type: "accept", text: keyword.text }), "accept"));
  }
  row.append(iconButton("cancel", "Cancel request", () =>
    send({ type: "cancel", text: keyword.text })));
}

function renderMenu(keyword) {
  const menu = document.createElement("li");
  menu.className = "menu";
  const choices = document.createElement("div");
  choices.className = "choices";
  for (const minutes of PAUSE_CHOICES) {
    choices.append(button(pauseLabel(minutes), () => {
      openMenu = null;
      send({ type: "request", text: keyword.text, action: "pause", minutes });
    }));
  }
  menu.append(choices, waitPicker(waitMinutes(keyword), (minutes) =>
    send({ type: "setWait", text: keyword.text, minutes })));
  return menu;
}

function renderRow(keyword) {
  const items = [];
  const paused = isPaused(keyword.pausedUntil);
  const stage = requestStage(keyword.request);

  const row = document.createElement("li");
  row.className = paused ? "row paused" : "row";
  const text = document.createElement("span");
  text.className = "text";
  text.textContent = keyword.text;
  text.title = keyword.text;
  row.append(text);

  if (keyword.regex) {
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = "regex";
    row.append(tag);
  }

  if (stage !== "none") {
    renderRequest(row, keyword, stage);
    items.push(row);
    return items;
  }

  if (paused) {
    const status = pill("paused");
    showCountdown(status, keyword.pausedUntil, "", " left");
    row.append(status, iconButton("resume", "Remove pause", () =>
      send({ type: "resume", text: keyword.text })));
  } else {
    const isOpen = openMenu === keyword.text;
    row.append(iconButton("pause", "Pause", () => {
      openMenu = isOpen ? null : keyword.text;
      render();
    }, isOpen ? "open" : ""));
  }

  row.append(iconButton("remove", "Remove keyword", () =>
    send({ type: "request", text: keyword.text, action: "remove" })));
  items.push(row);

  if (!paused && openMenu === keyword.text) items.push(renderMenu(keyword));
  return items;
}

// Which pauses are in force and where each request stands; the list is
// redrawn only when this changes.
function drawKey() {
  return state.keywords
    .map((k) => `${isPaused(k.pausedUntil)}:${requestStage(k.request)}`)
    .join();
}

let drawnKey = "";

// The keywords to show: those containing the search text, A to Z.
function shownKeywords() {
  const query = els.search.value.trim().toLowerCase();
  return state.keywords
    .filter((k) => k.text.toLowerCase().includes(query))
    .sort((a, b) => a.text.localeCompare(b.text));
}

function render() {
  renderCurrentSite();
  const shown = shownKeywords();
  els.list.replaceChildren(...shown.flatMap(renderRow));
  els.empty.hidden = state.keywords.length > 0;
  els.noMatch.hidden = state.keywords.length === 0 || shown.length > 0;
  drawnKey = drawKey();
}

// Moves the countdowns on. Redrawing everything each second would swallow
// any click that lands mid-redraw, so the buttons are redrawn only when a
// pause runs out or a request moves on.
function tick() {
  if (drawKey() !== drawnKey) {
    render();
    return;
  }
  for (const el of document.querySelectorAll("[data-until]")) {
    const { until, prefix, suffix } = el.dataset;
    el.textContent = countdownText(Number(until), prefix, suffix);
  }
}

async function load() {
  state = await chrome.storage.local.get({ keywords: [] });
  render();
}

async function loadCurrentSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentSite = tab ? siteFromUrl(tab.url || "") : "";
  render();
}

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const result = await send({
    type: "add",
    text: els.keyword.value,
    regex: els.regex.checked,
    waitMinutes: newWait,
  });
  if (result && result.ok) {
    els.keyword.value = "";
    els.regex.checked = false;
  }
});

els.keyword.addEventListener("input", () => showError(""));
els.search.addEventListener("input", render);

chrome.storage.onChanged.addListener(load);
setInterval(tick, 1000);
els.times.append(waitPicker(newWait, (minutes) => { newWait = minutes; }));
load();
loadCurrentSite();
els.keyword.focus();
