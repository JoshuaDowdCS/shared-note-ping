import { Modal, Notice, Setting, TFile } from "obsidian";
import type Ping from "./main";
import { parseMembers, peers, removeMember, rosterPath } from "./group";

export class Members extends Modal {
  constructor(
    private plugin: Ping,
    private onLeave: () => void,
  ) {
    super(plugin.app);
  }
  async onOpen() {
    try {
      const p = this.plugin,
        s = p.settings;
      if (!s.group) throw Error("Join a group first.");
      const file = p.app.vault.getAbstractFileByPath(rosterPath(s));
      if (!(file instanceof TFile))
        throw Error("Group note missing. Wait for sync or join first.");
      const source = await p.app.vault.read(file);
      peers(source, s);
      const members = parseMembers(source);
      this.setTitle("Group members (" + members.length + ")");
      this.contentEl.createEl("p", {
        text: "Changes sync through the member note. Removing someone does not revoke their folder or topic access.",
      });
      for (const m of members) {
        const self = m.topic === s.topic;
        new Setting(this.contentEl)
          .setName(m.name + (self ? " (you)" : ""))
          .setDesc(m.vault + " / " + m.folder)
          .addButton((b) => {
            let armed = false;
            b.setButtonText(self ? "Leave" : "Remove").onClick(async () => {
              if (!armed) {
                armed = true;
                b.setButtonText(
                  self ? "Confirm leave" : "Confirm removal",
                ).setWarning();
                return;
              }
              b.setDisabled(true);
              try {
                if (p.settings !== s) throw Error("Reopen group settings.");
                await p.app.vault.process(file, (text) =>
                  removeMember(text, s, m),
                );
                if (self) {
                  s.enabled = false;
                  p.jobs.clear();
                  p.arm();
                  p.persist();
                  this.onLeave();
                }
                new Notice(
                  self ? "Left group. Sending disabled." : "Member removed.",
                );
                this.close();
              } catch (e) {
                new Notice(String(e));
                b.setDisabled(false);
              }
            });
          });
      }
    } catch (e) {
      new Notice(String(e));
      this.close();
    }
  }
}
