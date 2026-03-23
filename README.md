# Swagger Explorer

A Chrome extension that transforms raw Swagger/OpenAPI JSON into an interactive API explorer — no Swagger UI hosting required.

Navigate to any `doc.json` or Swagger JSON endpoint and the extension replaces the raw JSON with a full-featured explorer.

## Features

- **Auto-detection** — activates on any page serving a valid Swagger 2.0 or OpenAPI 3.0 JSON document
- **Endpoint browser** — grouped by tags, filterable, with method badges (GET/POST/PUT/PATCH/DELETE)
- **Live requests** — send requests directly from the browser with parameter inputs and auth headers
- **Response viewer** — syntax-highlighted JSON responses with status code badges
- **Schema explorer** — recursive expansion of nested object and array schemas with depth-based indentation, `allOf`/`oneOf`/`anyOf` resolution, and circular reference detection
- **Request body editor** — auto-generated example bodies from schema definitions
- **Dark theme** — Catppuccin-inspired dark UI

## Install

1. Clone this repo
2. Open `chrome://extensions`
3. Enable **Developer mode**
4. Click **Load unpacked** and select this directory

## How it works

The extension runs as a content script on all pages. When it detects a `<pre>` element or JSON content type containing a valid Swagger/OpenAPI spec, it replaces the page content with the explorer UI. All rendering and request execution happens client-side — no external services or API calls beyond what you explicitly send.

## Files

| File | Purpose |
|------|---------|
| `content.js` | Core logic — spec parsing, schema resolution, UI rendering, request execution |
| `styles.css` | Catppuccin dark theme styles |
| `background.js` | Service worker for CORS proxy and cookie forwarding |
| `manifest.json` | Chrome extension manifest (v3) |
