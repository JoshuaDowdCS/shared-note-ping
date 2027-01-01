# Vault Chime

Get a phone alert when someone else edits a shared Markdown note. Tap to open it in Obsidian. Everyone can edit and receive alerts, even when their own computer is off.

## Set up your group

Keep using your existing folder sync. Each person follows these steps.

1. [Install Vault Chime](https://community.obsidian.md/plugins/shared-note-ping) on your editing device. In settings, turn on **Group mode** and enter your name, phone’s vault name and one shared folder.
2. **Generate** a personal topic. Subscribe only to your own topic in [ntfy](https://ntfy.sh/) on your phone. Reuse it on all your editing devices.
3. Click **Join group**. Let the shared `Vault Chime.md` member list sync. Turn on **Send local edits on this device** and **Save**.

**Privacy:** Anyone who can edit the list can change who gets alerts. Anyone with a public topic can read or send messages. By default ntfy receives the note title, vault and path, never the note body. **Generic alerts** omit those details and the link. Sharing your name is optional.

[More information](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
