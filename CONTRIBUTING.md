# Contributing to Vault Chime

[Open an issue](https://github.com/JoshuaDowdCS/shared-note-ping/issues) for a reproducible bug or to discuss a larger change. Include Obsidian, plugin and OS versions, expected behavior and minimal steps. Use fictional folders and names. Never post real topics, tokens, member files, vault contents or screenshots that reveal them. Report sensitive security issues privately to the maintainer.

## Develop locally

1. Fork and clone this repository. Use Node.js 22 and npm. Create a branch from main.
2. Run `npm ci` and `npm test`. Tests type-check, build the bundle and simulate editor events and delivery without calling ntfy.
3. Run `npm run build` after edits. Copy only `main.js` and `manifest.json` to `.obsidian/plugins/shared-note-ping/` in a disposable vault. Enable the plugin there. Reload it after rebuilding.
4. Use synthetic notes and a test group. For any live tests, use only subscriptions you control. **Test** can send even when automatic sending is off.

## Review checklist

- Keep routing and validation in `src/core.ts` and `src/group.ts`. Host integration belongs in `src/main.ts`. Preserve mobile compatibility and the existing plugin ID.
- Add regression coverage in `tests/core.ts` or `tests/plugin.cjs`. Check self-exclusion, remote edits, mapped folders, retries after removal and privacy when changing delivery.
- For UI changes, test a new install and an upgrade. Check an existing one-way configuration stays one-way. Verify that a missing group file never falls back to a broadcast.
- Run `npm test` and `git diff --check`. Keep generated bundles, local settings and dependency directories out of commits.
- Open a focused pull request describing the user problem, solution, tests run, and any changes to transmitted data or migration behavior. Update the guide for user-visible changes. Leave version tags and releases to the maintainer.
