// The popup only shows the list and sends the user's clicks to the
// background worker; the worker changes the list and the blocking rules.

const ICONS = {
  pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 5h3v14H7zM14 5h3v14h-3z"/></svg>',
  resume: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 4l12 8-12 8z"/></svg>',
  remove: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12h12l1-12M9 7V4h6v3"/></svg>',
};

const PAUSE_CHOICES = [
  { label: "2 min", minutes: 2 },
  { label: "5 min", minutes: 5 },
  { label: "1 hour", minutes: 60 },
  { label: "Until I resume", minutes: FOREVER },
];

const els = {
  form: document.getElementById("add-form"),
  keyword: document.getElementById("keyword"),
  regex: document.getElementById("regex"),
  error: document.getElementById("error"),
  currentSite: document.getElementById("current-site"),
  pauseAll: document.getElementById("pause-all"),
  list: document.getElementById("list"),
  empty: document.getElementById("empty"),
};

let state = { keywords: [], pauseAllUntil: 0 };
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

function pausedLabel(pausedUntil) {
  if (pausedUntil === FOREVER) return "Paused";
  return `${formatLeft(pausedUntil)} left`;
}

// Marks an element as a countdown so the once-a-second tick can update
// its text without redrawing the buttons around it.
function showCountdown(el, pausedUntil, prefix = "") {
  el.dataset.until = pausedUntil;
  el.dataset.prefix = prefix;
  el.textContent = prefix + pausedLabel(pausedUntil);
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
    const result = await send({ type: "add", text: currentSite, regex: false });
    // The tab behind the popup has just been closed.
    if (result && result.ok) window.close();
  }));
}

function renderPauseAll() {
  const box = els.pauseAll;
  box.replaceChildren();
  const label = document.createElement("span");
  label.className = "label";
  box.append(label);

  if (isPaused(state.pauseAllUntil)) {
    showCountdown(label, state.pauseAllUntil, "Everything paused · ");
    box.append(button("Resume", () => send({ type: "pauseAll", minutes: 0 })));
    return;
  }
  label.textContent = "Pause all";
  box.append(
    button("2m", () => send({ type: "pauseAll", minutes: 2 })),
    button("5m", () => send({ type: "pauseAll", minutes: 5 })),
    button("1h", () => send({ type: "pauseAll", minutes: 60 })),
    button("Off", () => send({ type: "pauseAll", minutes: FOREVER })),
  );
}

function renderRow(keyword) {
  const items = [];
  const paused = isPaused(keyword.pausedUntil);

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

  if (paused) {
    const pill = document.createElement("span");
    pill.className = "pill";
    showCountdown(pill, keyword.pausedUntil);
    row.append(pill, iconButton("resume", "Remove pause", () =>
      send({ type: "pause", text: keyword.text, minutes: 0 })));
  } else {
    const isOpen = openMenu === keyword.text;
    row.append(iconButton("pause", "Pause", () => {
      openMenu = isOpen ? null : keyword.text;
      render();
    }, isOpen ? "open" : ""));
  }

  row.append(iconButton("remove", "Remove keyword", () =>
    send({ type: "remove", text: keyword.text })));
  items.push(row);

  if (!paused && openMenu === keyword.text) {
    const menu = document.createElement("li");
    menu.className = "menu";
    for (const choice of PAUSE_CHOICES) {
      menu.append(button(choice.label, () => {
        openMenu = null;
        send({ type: "pause", text: keyword.text, minutes: choice.minutes });
      }));
    }
    items.push(menu);
  }
  return items;
}

// Which pauses are in force; the list is redrawn only when this changes.
function pausedKey() {
  return [state.pauseAllUntil, ...state.keywords.map((k) => k.pausedUntil)]
    .map((until) => isPaused(until)).join();
}

let drawnKey = "";

function render() {
  renderCurrentSite();
  renderPauseAll();
  els.list.replaceChildren(...state.keywords.flatMap(renderRow));
  els.empty.hidden = state.keywords.length > 0;
  drawnKey = pausedKey();
}

// Moves the countdowns on. Redrawing everything each second would swallow
// any click that lands mid-redraw, so the buttons are redrawn only when a
// pause runs out.
function tick() {
  if (pausedKey() !== drawnKey) {
    render();
    return;
  }
  for (const el of document.querySelectorAll("[data-until]")) {
    el.textContent = el.dataset.prefix + pausedLabel(Number(el.dataset.until));
  }
}

async function load() {
  state = await chrome.storage.local.get({ keywords: [], pauseAllUntil: 0 });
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
  });
  if (result && result.ok) {
    els.keyword.value = "";
    els.regex.checked = false;
  }
});

els.keyword.addEventListener("input", () => showError(""));

chrome.storage.onChanged.addListener(load);
setInterval(tick, 1000);
load();
loadCurrentSite();
els.keyword.focus();
