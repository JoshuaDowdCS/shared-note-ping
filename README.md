# Shared Note Ping 1.0.3

Get iPhone alerts for local Markdown edits on a consenting collaborator’s device. The recipient’s Mac can stay off. Only the editor needs the plugin. No server of your own, account, or payment is required for the basic setup.

## Installation

If available in **Settings → Community plugins → Browse**, search for **Shared Note Ping**, install and enable it on the editing device, then skip step 2 below.

For early access, use [BRAT](https://obsidian.md/plugins?id=obsidian42-brat) with repository `JoshuaDowdCS/shared-note-ping` or download [the release ZIP](https://github.com/JoshuaDowdCS/shared-note-ping/releases/latest/download/Shared-Note-Ping.zip) for manual installation.

## Set up together

1. **Recipient** — Install [ntfy for iPhone](https://apps.apple.com/us/app/ntfy/id1625396347), allow notifications, and confirm the shared notes open in Obsidian on that phone. Check the exact vault name and shared folder path there.
2. **Editor** — Review what is shared below. With your agreement, unzip the install archive and put the entire `shared-note-ping` folder in the editing vault’s `.obsidian/plugins/` directory. On a Mac press Command–Shift–Period in Finder to show hidden folders. The result should be `.obsidian/plugins/shared-note-ping/main.js` with `manifest.json` alongside it. Use the vault’s custom config directory if applicable. For an iPhone use a computer with access to that device’s synced vault files to copy the folder, or sync community plugins via your existing configuration sync. Relay sharing a notes folder alone does not install plugins.
3. Restart Obsidian (1.11.4 or newer). In Settings → Community plugins enable Shared Note Ping. Open its settings. Keep sending off initially. Leave the server at `https://ntfy.sh` and Token secret ID blank. Click **Generate** once. Share the four words privately. Use lowercase and keep the hyphens. Generating a new name does not change an existing subscription.
4. **Recipient** — In ntfy subscribe to that exact topic on ntfy.sh. No login is needed. Keep it private.
5. **Editor** — Enter the recipient’s iPhone vault name without quotes. Under Watched folders enter one local vault-relative path per line, without a leading slash. If both use `Projects`, enter just `Projects`. If yours is `Shared/Projects` and theirs is `Projects`, enter `Shared/Projects => Projects`. Subfolders are included. The longest matching folder wins. Match spelling and case. Only choose shared folders. The plugin cannot verify Relay membership.
6. Press **Test** to send a generic alert that opens the recipient vault. Then enable **Send local edits on this device** and press **Save**. Settings are local to this device and vault. Leave sending off on all recipient devices.
7. **Verify** — With the recipient’s Mac closed, type into a harmless existing shared test note. Pause for 20 seconds with the editor open. Tap the alert on the iPhone and check the note opens. Edit the note from the recipient side and confirm there is no return alert. Also check an unshared note. Repeat after significant Relay or Obsidian upgrades.

To stop, turn sending off and press Save. Saving clears pending alerts. A request already in flight may still arrive. Clear the fields and save while off to remove the topic from settings. Then disable or remove the plugin if desired. Simply disabling the plugin leaves queued alerts available on re-enable.

## Privacy and cost

The free [ntfy.sh service](https://docs.ntfy.sh/faq/) has a [daily limit of 250 messages](https://docs.ntfy.sh/publish/#limitations). The generator picks four words independently from 2,048 English words using device randomness (44 bits). This is easier to guess than a long random token. Free topics have no access control. Anyone who learns it can read or post alerts. Generate a replacement and resubscribe if exposed. Avoid guessable names. Hide notification previews on the lock screen if needed.

The server receives the topic, filename without .md as title, fixed message and [Obsidian link](https://help.obsidian.md/Extending+Obsidian/Obsidian+URI) containing the recipient vault and mapped path without the final `.md` extension. These can be sensitive. URL encoding provides no secrecy. The service may cache messages and use third-party push infrastructure. No note body, excerpt, edit diff, author, or Relay credential is included. Settings and pending paths are in local Obsidian storage, accessible to other trusted plugins. No telemetry.

For access control, use a trusted HTTPS ntfy server with a protected topic, a subscriber account in ntfy, and a publish token stored in Obsidian Keychain/Secret storage. Enter only the secret ID. Clear it before switching servers. Self-hosting requires a reachable server and [iOS push forwarding](https://docs.ntfy.sh/config/#ios-instant-notifications). If the title or path must remain private from the hosted service, avoid the public setup.

## Behavior and troubleshooting

- The sender detects local CodeMirror input, paste, delete, move, undo and redo, not a verified individual. Use a device only the intended partner edits on. Plugins that label changes as user input can also trigger it. File imports, metadata panels, task clicks outside the editor, untagged commands, renames, Canvas and other external writes may not alert. A notification signals editing, not successful Relay sync.
- Each note gets a separate quiet timer (3–300 seconds, default 20). Continuous edits send after 120 seconds or the configured delay if longer. Closing or suspending the sender can delay alerts until it reopens. Pending paths expire after 24 hours. Moving or deleting a queued file or parent cancels that alert while running.
- Reopen settings for session status. Network errors, HTTP 408/429 and server errors retry after 15 seconds, 1 minute, 5 minutes, 15 minutes and 1 hour. A lost acknowledgement may cause a duplicate. For 401/403 check permissions. For 429 check usage and increase the quiet time. For missing alerts verify the topic, iOS Focus and permissions. Server acceptance does not confirm delivery. If a link fails, check the vault name, folder mapping and sync progress. Use the latest ntfy app.
- Relay 0.8.13’s [public API](https://github.com/No-Instructions/Relay/blob/ec0219943c0e1cd07ae31c2c83da8a5a89b1e567/src/PublicAPI.ts) lacks per-edit author events. Its [sync annotations](https://github.com/No-Instructions/Relay/blob/ec0219943c0e1cd07ae31c2c83da8a5a89b1e567/src/merge-hsm/integration/annotations.ts) include CodeMirror remote when single-user history is on. Both sync modes lack a local user event. The plugin filters both cases and uses no private Relay objects.

## Development

In the source package use Node 22 and run `npm ci`, then `npm test` to type-check, bundle and run the offline tests. `npm run build` rebuilds main.js. Obsidian supplies CodeMirror at runtime. Install only main.js and manifest.json.

## License

MIT. See [LICENSE](LICENSE). The bundled English word list from @scure/bip39 is used under its MIT license. Its notice is included in [the generator](src/topic.ts) and the distributed JavaScript.
