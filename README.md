# Keyword Blocker

Blocks sites by keyword. Each keyword can be paused for 2 minutes,
5 minutes, or until you resume it. "Pause all" does the same for
everything at once.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.
3. Turn off the old Keyword Blocker, or both will block.

After editing a file, click the reload arrow on the extension's card.

## How keywords match

- `quora.com` blocks quora.com and its subdomains, not notquora.com.
- `xnxx` blocks any address containing that word.
- With "Treat as a regex pattern" ticked, the text is a regular
  expression tested against the full address.

## Files

- `background.js` keeps the list and Chrome's blocking rules in step,
  and re-blocks open tabs when a pause ends.
- `popup.*` is the toolbar window; `blocked.*` is the page shown
  instead of a blocked site.
- `shared.js` holds the matching and pause rules used by all three.

## Tests

    node --test test/
