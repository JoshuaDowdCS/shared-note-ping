# More information

Vault Chime was previously called Shared Note Ping. Its ID remains `shared-note-ping`. Updates preserve existing one-way settings. Obsidian 1.11.4 or newer is required. The plugin runs on the editing device. Each phone needs ntfy, notification permission and a synced copy of the notes for links to work. The default server is https://ntfy.sh and needs no account or payment for public topics.

## How a group works

One shared folder represents one trusted group. Each member uses one distinct inbox topic. When Pat edits a note, the plugin sends a separate message to each eligible inbox except Pat’s. If three people participate, that costs two messages per edit batch. Members do not need to follow one another’s topics. Anyone who subscribes to another member’s inbox may see alerts for their own edits.

- **First member** — Choose the folder relative to your local vault, such as `Projects`. Use your phone’s vault name and the folder path you use on that phone. Generate a topic, subscribe in ntfy and click **Join group**. Joining saves settings with sending off. Enable sending and save once ready.
- **Next member** — Wait until the member note appears, then join with a different name and personal topic. Use the same ntfy server for everyone. Leave Token secret ID blank for the free service. The shared file contains no server or token settings.
- **Second editing device** — Use the same name and topic as your first device. Set its local shared folder. If the name and topic already match, joining leaves your original phone destination intact. You can also just enable and save. Never generate another identity for the same person.
- **Upgrading a pair** — The person already subscribed keeps the original topic. The other person generates a new one. Switch both devices to Group mode before re-enabling sending. Switching modes clears the draft topic so a previous destination cannot accidentally become your own inbox.

## Membership and removal

Join creates or updates `Vault Chime.md` at the shared folder root. Each bullet has four fields separated by vertical bars. Keep the heading intact. Use unique names and unique topics. Avoid vertical bars in field values. For example, the following **fictional** rows describe two different vault layouts. Never subscribe to these example topics.

```md
# Vault Chime members

- Pat | example-pat | Home | Projects
- Lee | example-lee | Work | Team/Projects
```

If Pat edits `Projects/Plan.md`, Lee gets a link to `Team/Projects/Plan.md` in Work. To update a phone path, edit the row once. To remove someone, delete their entire bullet once. Turn off sending on a departing device. Check the merged list after simultaneous joins. Resolve conflicting or duplicate rows before testing.

Membership changes take effect when the note syncs to each sender. The plugin rereads it on delivery and retries. A missing or invalid list, or a missing local identity, stops that batch. The list itself never triggers alerts. Someone joining before a queued alert is first sent may receive it. In-flight requests and offline devices with outdated lists cannot be recalled.

**Trust boundary:** Anyone with write access can add a destination. Names identify configured devices, not verified accounts. Removing a row does not revoke access to shared files or known topics. Revoke folder access separately and rotate remaining public topics after someone leaves. Use protected ntfy topics if you need stronger controls. Generic alerts hide metadata from ntfy but the member file still contains each member’s name, topic, vault and folder. The file does not enable sending, select new local folders, or change the server.

## Controls and troubleshooting

- **Test** sends one test per other member even when automatic sending is off. It opens the vault. To check a note link, type in a synced note, pause for 20 seconds and tap the resulting alert. Retry after the note syncs if it cannot be found. No link is included with Generic alerts.
- **Excluded notes and folders** takes local paths, one per line. Use `Projects/Drafts` to omit a subtree or `Projects/Private.md` to omit a file. Exclusions override watched folders. Keep paths up to date after moving files.
- **One-way mode** sends to one destination topic and vault. Enter watched folders one per line, using `Shared/Projects => Projects` if paths differ. The most specific mapping wins.
- **Pause** by turning off sending and pressing Save. Saving clears queued alerts. Disabling only the plugin leaves pending work available on re-enable.
- **Show delivery status** in the command palette reports pending notes, retries and the latest request. Server acceptance cannot confirm a phone received an alert. Check the exact subscription, permissions, connectivity and Focus mode. Try opening ntfy to refresh.
- **Delivery timing** is per note, 3–300 seconds after the last edit. Continuous edits trigger after 120 seconds or the configured delay if longer. Suspending the editing app can delay sending until it resumes. Jobs expire after 24 hours. A detected rename or deletion cancels the queued note. Network errors, 408, 429 and server errors retry after 15 seconds, 1 minute, 5 minutes, 15 minutes and 1 hour. Successful inboxes are skipped on retries. Lost acknowledgements can cause duplicates. For 401/403 check permissions. For 429 check [service limits](https://docs.ntfy.sh/publish/#limitations) and increase the quiet time.

## Privacy and compatibility

The topic generator uses four random English words. Keep topics private. The default HTTPS service can cache messages and uses push infrastructure. A tap link includes the mapped path and vault name. Encoding is not encryption. The plugin sends no note body, excerpt, Relay credentials or telemetry. Local settings and queued paths can be read by other trusted plugins. For a private server enter its HTTPS origin and a publish token’s Obsidian secret ID. Clear that ID before switching servers. See [ntfy’s iOS forwarding instructions](https://docs.ntfy.sh/config/#ios-instant-notifications).

Local editor events include typing, pasting, deleting, moving text, undo and redo. The plugin ignores remote and untagged changes, including normal Relay sync. Other plugins can mark changes as user input. External writes, metadata panels, Canvas and untagged commands may not alert. The plugin cannot verify sync completion or folder membership. [Relay’s public API](https://github.com/No-Instructions/Relay/blob/ec0219943c0e1cd07ae31c2c83da8a5a89b1e567/src/PublicAPI.ts) lacks per-edit author events, so Vault Chime relies on CodeMirror rather than private Relay objects.

The bundled English word list from @scure/bip39 is MIT licensed. Its notice appears in [the generator](../src/topic.ts) and the distributed JavaScript.

## Manage group members

After joining, open **Manage group → Members** to review the synced list. Choose **Remove** or **Leave** and confirm with a second click. Leaving stops this device and clears its pending sends. Joining remains voluntary on each member’s device.

## Editor identification

Enable **Include my name** to add your group name to outgoing note alerts. This sends the name to ntfy and may show it on lock screens. It defaults off. Generic alerts, one-way sends and tests omit it. Names are self-selected.

## My group alerts

After joining, open **My group alerts → Edit filters**. List editor names and subfolders one per line. An empty list accepts everyone or every folder. Both filters must match when set. Names ignore case even when editors hide their names in notifications. Paths match case and include descendants. For example, enter `Plan` for `Projects/Plan` on Pat’s device and `Team/Projects/Plan` on Lee’s. This excludes `Plans` and notes directly at the shared root. Sender exclusions still win. Tests and one-way sends ignore these filters.

Everyone with shared access can see and edit **Vault Chime Preferences.md**. It stores rules by member name separately from the four-field roster. Review old rules before reusing names. Update every sending device because older versions ignore preferences and may announce edits to this note. Updated senders ignore edits to both configuration notes. A missing preferences note means no filters. An unreadable or invalid one stops the edit batch. Changes apply after sync, including to pending retries.

## Temporarily mute a note

In a group, use the note’s context menu or open the command palette with the note active. Choose **Mute this note for one hour**, **Mute this note until tomorrow** (midnight on this device), or **Unmute this note** to end early. This affects only your incoming edit alerts for that exact relative path. Moving the note changes its path.

The shared preferences note records the path and UTC expiration, visible and editable by the group. Updated senders check at delivery time, including after restarts and on retries. They discard muted deliveries without a catch-up queue. A delayed attempt first checked after expiry can still arrive. Allow time for sync.

## Delivery history and manual retry

Open **Delivery history → History** in settings or run **Show delivery history**. This device keeps the latest 100 edit attempts for up to 24 hours, pruning expired entries while running and on startup. Each entry shows local time, a short recipient reference and the attempt outcome. **Accepted** means ntfy acknowledged the request. **Retrying** means an automatic retry was scheduled at that time. **Failed** means that attempt has no automatic retry left.

**Retry failed** makes one attempt per outstanding failure while sending is enabled. It skips destinations already queued, rechecks the file, current settings, exclusions, membership, filters and mutes, and uses current privacy settings. A newer edit supersedes older failures for that note. Rejected or muted destinations do not accumulate a backlog. A lost server acknowledgement can still result in duplicate notifications.

Only outstanding manual failures retain the local note path in history. Recipient references are derived from routing information. The log stores no raw inbox topics, message bodies, tokens or requests. Other trusted plugins may access device storage. **Clear** removes history and manual retry data. It leaves settings and the automatic queue intact.
