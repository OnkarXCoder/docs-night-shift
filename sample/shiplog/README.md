# Shiplog

Shiplog summarizes release notes for a handover or changelog. Run it from this folder with Node.js.

<!-- docs-night-shift:help:start -->
```text
Usage: node cli.mjs [options]

Summarize release notes from a JSON file.

Options:
  --file <path>     Read release notes inside the working folder (default: notes.json).
  --format <type>   Write text or json (default: json).
  --help           Show this help.
```
<!-- docs-night-shift:help:end -->

Release notes pair a `title` with a boolean `released` field. See `notes.json` for an example.
