# Testing

Applies to `tests/`.

- **Isolate `HOME` before importing Pi.** `@earendil-works/pi-coding-agent` reads `HOME` at module import time. In integration tests (`tests/package.test.ts`), set `process.env.HOME`, `process.env.PI_CODING_AGENT_DIR`, `process.env.PI_OFFLINE = "1"`, and `process.chdir(tempCwd)` *before* dynamically `await import(...)`-ing Pi packages, construct `ModelRuntime.create({ refreshOnCreate: false })`, and clean up in `after(...)`. Never convert those dynamic imports into static top-level imports.
- **Test file placement.** Put pure scanner and highlighter tests in `tests/mentions.test.ts` and Pi loader/runner/editor/mode tests in `tests/package.test.ts`.
