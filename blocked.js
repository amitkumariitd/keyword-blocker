// The page shown in place of a blocked site. The blocking rule passes the
// keyword in the query string and the original address after the "#".

const keyword = new URLSearchParams(location.search).get("k") || "";
const address = location.hash.slice(1);

// Any web page can link to this page, so only reopen ordinary web
// addresses after a pause.
function safeAddress(text) {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

const target = safeAddress(address);

document.getElementById("keyword").textContent = keyword;
document.getElementById("address").textContent = target;
document.title = `Blocked: ${keyword}`;

const choices = [
  { label: "Pause 2 min", minutes: 2 },
  { label: "Pause 5 min", minutes: 5 },
  { label: "Pause 1 hour", minutes: 60 },
  { label: "Pause until I resume", minutes: FOREVER },
];

const actions = document.getElementById("actions");
for (const choice of choices) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = choice.label;
  b.addEventListener("click", async () => {
    const result = await chrome.runtime.sendMessage({
      type: "pause",
      text: keyword,
      minutes: choice.minutes,
    });
    if (result && result.ok && target) location.replace(target);
  });
  actions.append(b);
}
