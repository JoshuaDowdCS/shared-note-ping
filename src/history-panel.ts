import { Modal, Setting, Notice } from "obsidian";
import type Ping from "./main";
export class HistoryPanel extends Modal {
  constructor(private plugin: Ping) {
    super(plugin.app);
  }
  onOpen() {
    const p = this.plugin;
    p.pruneHistory();
    this.setTitle("Delivery history");
    this.contentEl.empty();
    this.contentEl.createEl("p", {
      text: "Latest 100 edit attempts on this device within 24 hours. Automatic retries run separately. Accepted means the server acknowledged the alert.",
    });
    new Setting(this.contentEl)
      .addButton((b) =>
        b
          .setButtonText("Retry failed")
          .setDisabled(!p.settings.enabled || !p.history.some((e) => e.path))
          .onClick(async () => {
            b.setDisabled(true);
            try {
              await p.retryFailed();
            } catch (e) {
              new Notice(String(e));
            }
            this.onOpen();
          }),
      )
      .addButton((b) =>
        b.setButtonText("Clear").onClick(() => {
          p.history = [];
          p.persist();
          this.onOpen();
        }),
      );
    if (!p.history.length)
      this.contentEl.createEl("p", { text: "No recent deliveries." });
    for (const entry of p.history)
      new Setting(this.contentEl)
        .setName(entry.outcome + " · " + entry.recipient.slice(0, 8))
        .setDesc(new Date(entry.time).toLocaleString());
  }
}
