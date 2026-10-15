import { Notice, Plugin, PluginSettingTab, Setting, type App, type Editor, type MarkdownFileInfo, type MarkdownView } from "obsidian";
import { DEFAULT_SETTINGS, findCli, formatSelection, formatText, runCli, type Settings } from "./core.ts";

export default class ClaudeFormatter extends Plugin {
	settings: Settings = { ...DEFAULT_SETTINGS };
	busy = false;
	status!: HTMLElement;

	async onload() {
		this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData()) };
		this.status = this.addStatusBarItem();
		this.addCommand({
			id: "format-selection",
			name: "Format Selected Text with Claude",
			hotkeys: [{ modifiers: ["Mod", "Shift"], key: "F" }],
			editorCallback: (ed, ctx) => this.format(ed, ctx),
		});
		this.addSettingTab(new FormatterSettingTab(this.app, this));
	}

	async format(ed: Editor, ctx: MarkdownView | MarkdownFileInfo) {
		if (this.busy) { new Notice("Already formatting a selection. Please wait."); return; }
		const file = ctx.file;
		this.busy = true;
		this.status.setText("Claude: formatting…");
		try {
			await formatSelection(ed, {
				maxChars: this.settings.maxChars,
				stillValid: () => ctx.file === file && this.app.workspace.activeEditor?.editor === ed,
				format: (t) => formatText(t, this.settings),
			});
		} catch (e) {
			new Notice(e instanceof Error ? e.message : String(e), 8000);
		} finally {
			this.busy = false;
			this.status.setText("");
		}
	}

	async save() { await this.saveData(this.settings); }
}

class FormatterSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: ClaudeFormatter) { super(app, plugin); }

	display() {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		const num = (name: string, desc: string, key: "timeoutSec" | "maxChars", min: number) =>
			new Setting(containerEl).setName(name).setDesc(desc).addText((t) => t.setValue(String(s[key])).onChange(async (v) => {
				const n = Number(v);
				if (Number.isInteger(n) && n >= min) { s[key] = n; await this.plugin.save(); }
			}));

		new Setting(containerEl).setName("Claude Code CLI path")
			.setDesc(`Leave blank to auto-detect (currently: ${findCli("")}).`)
			.addText((t) => t.setPlaceholder("C:\\Users\\you\\.local\\bin\\claude.exe").setValue(s.cliPath)
				.onChange(async (v) => { s.cliPath = v; await this.plugin.save(); }));
		num("Request timeout (seconds)", "Give up and leave the note unchanged after this long.", "timeoutSec", 10);
		num("Maximum selection size (characters)", "Larger selections are refused.", "maxChars", 100);
		new Setting(containerEl).setName("Preserve existing heading numbering")
			.setDesc("Keep numbers on headings that are already numbered.")
			.addToggle((t) => t.setValue(s.preserveHeadingNumbers).onChange(async (v) => { s.preserveHeadingNumbers = v; await this.plugin.save(); }));
		new Setting(containerEl).setName("Enable key-idea callouts")
			.setDesc("Allow `> **Key idea:**` blockquotes when the text states a central takeaway.")
			.addToggle((t) => t.setValue(s.keyIdeaCallouts).onChange(async (v) => { s.keyIdeaCallouts = v; await this.plugin.save(); }));
		new Setting(containerEl).setName("Test connection")
			.setDesc("Checks that Claude Code runs and is signed in with your Claude subscription. Sends no note text.")
			.addButton((b) => b.setButtonText("Test").onClick(async () => {
				try {
					const r = await runCli(findCli(s.cliPath), ["auth", "status"], "", 30000);
					const st = JSON.parse(r.stdout);
					new Notice(st.loggedIn
						? `Claude Code OK: signed in via ${st.authMethod}${st.authMethod === "claude.ai" ? " (subscription)" : ""}.`
						: "Claude Code runs but is not signed in. Run `claude` in a terminal and use /login.", 8000);
				} catch (e) {
					new Notice(e instanceof Error ? e.message : "Could not read Claude Code status.", 8000);
				}
			}));
	}
}
