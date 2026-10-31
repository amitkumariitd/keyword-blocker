# Keyword Blocker

Blocks sites by keyword. Each keyword can be paused for 2 minutes,
5 minutes, 1 hour, or until you resume it, but only after a wait you pick
when adding it: see "Pausing and removing take a wait" below.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.
3. Turn off the old Keyword Blocker, or both will block.

After editing a file, click the reload arrow on the extension's card.

The popup lists keywords A to Z. Type in the search box above the list
to show only keywords containing that text.

## Block the site you are on

Open the popup on any website and click **Block <site>**. It adds the
site's name (without `www.`) as a keyword and closes the tab.

Tabs already open on a site are closed when you block it, and again when
a pause on it runs out. Opening a blocked site later closes that tab
(a window never closes this way; it gets a new empty tab instead). To
visit the site, pause its keyword from the popup first.

Some sites (x.com) keep an offline copy of themselves in Chrome and can
open without asking the network, which Chrome's blocking rules never see.
The extension also checks every tab whenever its address changes, so
those tabs are closed too.

## Pausing and removing take a wait

Picking a pause length, or clicking remove, only starts a request. The keyword
stays blocked while its wait runs. When the wait is over, an **Accept** button shows for 30 seconds.
Click it and the pause starts, or the keyword is removed. Miss it and
the request is dropped; ask again and wait again. Chrome does not
notify you, so open the popup when the wait is up.

The wait (none, 1 min or 5 min) is picked under the Add box when you add
a keyword, and can be changed later in the keyword's pause menu.
Keywords added before waits existed get 1 min. With none, Accept shows
as soon as you ask. Ending a pause early takes effect at once.

## How keywords match

- `quora.com` blocks quora.com and its subdomains, not notquora.com.
- `xnxx` blocks any address containing that word.
- With "Treat as a regex pattern" ticked, the text is a regular
  expression tested against the full address.

## Files

- `background.js` keeps the list and Chrome's blocking rules in step,
  and closes tabs on a blocked site.
- `popup.*` is the toolbar window.
- `blocked.*` is an empty page a blocked load lands on; it asks for its
  tab to be closed.
- `shared.js` holds the matching and pause rules used by the worker and
  the popup.

## Tests

    node --test test/
