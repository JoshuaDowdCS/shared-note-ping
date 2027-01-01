import { Modal, Notice, Setting } from "obsidian";
import type Ping from "./main";
import { findPreference } from "./preferences";
export class Filters extends Modal {
  constructor(private plugin: Ping) {
    super(plugin.app);
  }
  async onOpen() {
    const p = this.plugin,
      s = p.settings;
    try {
      if (!s.group) throw Error("Join a group first.");
      const others = await p.destinations(s);
      const row = findPreference(await p.preferences(s), s.member);
      this.setTitle("My group alerts");
      this.contentEl.createEl("p", {
        text: "Enter one per line. Leave either list empty to allow all. Everyone in the group can see and edit these lists. Update every sender to apply filters.",
      });
      let editors = row?.editors.join("\n") ?? "",
        folders = row?.folders.join("\n") ?? "";
      new Setting(this.contentEl)
        .setName("Only these editors")
        .setDesc(others.map((m) => m.name).join(", "))
        .addTextArea((t) =>
          t.setValue(editors).onChange((v) => {
            editors = v;
          }),
        );
      new Setting(this.contentEl)
        .setName("Only these subfolders")
        .setDesc("Relative to the shared folder, e.g. Plans/Weekly")
        .addTextArea((t) =>
          t.setValue(folders).onChange((v) => {
            folders = v;
          }),
        );
      const lines = (v: string) =>
        v
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean);
      new Setting(this.contentEl).addButton((b) =>
        b
          .setButtonText("Save filters")
          .setCta()
          .onClick(async () => {
            b.setDisabled(true);
            try {
              await p.changePreference(s, (r) => {
                r.editors = lines(editors);
                r.folders = lines(folders);
              });
              this.close();
            } catch (e) {
              new Notice(String(e));
              b.setDisabled(false);
            }
          }),
      );
    } catch (e) {
      new Notice(String(e));
      this.close();
    }
  }
}
