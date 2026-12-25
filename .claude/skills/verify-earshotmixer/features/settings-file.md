# Export and import of settings

All settings out to a file and back (issue #60).

- `settings-file`: a refused export says why, a good one names the file and Downloads and stays until the next one (issue #68). Then it exports, changes the preset, then imports: Escape and Cancel change nothing, a wrong file is refused, "Replace settings" brings the old preset back and says so on the same page. The popover doesn't widen the page.

## How to get to it (user POV)

- Settings, "Export and import".

## Gotchas

- The journey catches the download instead of saving it, and puts the file into the hidden field: neither the real file in Downloads (`save_export` in the shell) nor the file picker is covered.
