# React Grab Chrome Side Panel Agent

Chrome MV3 extension with a side panel chatbot and on-demand DOM element capture.

## Features

- Side panel chat UI built with React + TypeScript.
- One-click element picker from side panel.
- React Grab integration with native picker fallback.
- Structured, sanitized element snapshot payloads.
- Direct OpenAI streaming chat integration (`/v1/chat/completions`).
- Per-tab session history in `chrome.storage.session`.

## Run

1. Install dependencies:

   ```bash
   npm install
   ```

2. Build extension:

   ```bash
   npm run build
   ```

3. Load unpacked extension from `dist/` in Chrome.

## Configure

In side panel settings:

- `OpenAI Model` (for example: `gpt-4.1-mini`)
- `OpenAI API Key`

## OpenAI Request Shape

The extension calls:

- `POST https://api.openai.com/v1/chat/completions`

With:

- `Authorization: Bearer <api-key>`
- `stream: true`
- `messages` converted from the sidebar chat history
- selected element snapshot appended as structured JSON context to the latest user turn

## Test

```bash
npm test
```
