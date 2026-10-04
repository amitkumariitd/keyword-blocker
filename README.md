# Keyword Blocker

Blocks sites by keyword. Each keyword can be paused for 2 minutes,
5 minutes, 1 hour, or until you resume it. "Pause all" does the same for
everything at once.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.
3. Turn off the old Keyword Blocker, or both will block.

After editing a file, click the reload arrow on the extension's card.

## Block the site you are on

Open the popup on any website and click **Block <site>**. It adds the
site's name (without `www.`) as a keyword and closes the tab.

Tabs already open on a site are closed when you block it, and again when
a pause on it runs out. Opening the site later shows the blocked page,
where you can pause it.

Some sites (x.com) keep an offline copy of themselves in Chrome and can
open without asking the network, which Chrome's blocking rules never see.
The extension also checks every tab whenever its address changes, so
those pages are blocked too.

## How keywords match

- `quora.com` blocks quora.com and its subdomains, not notquora.com.
- `xnxx` blocks any address containing that word.
- With "Treat as a regex pattern" ticked, the text is a regular
  expression tested against the full address.

## Files

- `background.js` keeps the list and Chrome's blocking rules in step,
  and closes open tabs on a site once it is blocked.
- `popup.*` is the toolbar window; `blocked.*` is the page shown
  instead of a blocked site.
- `shared.js` holds the matching and pause rules used by all three.

## Tests

    node --test test/
