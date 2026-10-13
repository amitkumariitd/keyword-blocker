// A blocked page load is sent here instead of to the site. The page shows
// nothing and asks the background worker to close its tab.

chrome.runtime.sendMessage({ type: "closeTab" });
