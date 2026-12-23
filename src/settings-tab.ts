import { PluginSettingTab, Setting, type App, type Plugin } from "obsidian";
import {
  defaultTemplates,
  defaultFolder,
  defaultSettings,
  limits,
  type ExportTemplates,
  type InkSettings,
  type Swatch,
} from "./settings";

/**
 * Tela de configurações do InkLayer PDF.
 *
 * A tela só lê e propõe valores. Validar, gravar em `data.json` e aplicar ao
 * PDF aberto fica com o plugin (`SettingsHost`), para que a mesma regra valha
 * para o que vier da tela, do disco ou de outro aparelho.
 */
export interface SettingsHost {
  readonly settings: InkSettings;
  /** Grava e aplica as mudanças, sem reiniciar o Obsidian. */
  updateSettings(change: Partial<InkSettings>): Promise<void>;
  /**
   * Muda a pasta de tinta e leva os arquivos existentes. Retorna verdadeiro
   * se a pasta foi trocada.
   */
  changeFolder(folder: string): Promise<boolean>;
}

export class InkSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private host: SettingsHost,
  ) {
    super(app, plugin);
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    this.folder(containerEl);
    this.saving(containerEl);
    this.colors(containerEl);
    this.exportTemplates(containerEl);
    this.automatic(containerEl);
  }

  /** Pasta de tinta: só muda ao confirmar, porque move arquivos. */
  private folder(containerEl: HTMLElement) {
    new Setting(containerEl).setName("Arquivos de anotações").setHeading();
    let draft = this.host.settings.folder;
    new Setting(containerEl)
      .setName("Pasta de tinta")
      .setDesc(
        "Onde ficam os arquivos <uuid>.ink.json, um por PDF. Ao mudar, os arquivos existentes vão junto. " +
          "Pastas que começam com ponto, como a padrão (" +
          defaultFolder +
          "), ficam fora do Obsidian Sync: nesse caso, use uma pasta visível. " +
          "Mude a pasta com todos os aparelhos sincronizados e repita a escolha em cada um.",
      )
      .addText((text) =>
        text
          .setPlaceholder(defaultFolder)
          .setValue(draft)
          .onChange((value) => (draft = value)),
      )
      .addButton((button) =>
        button.setButtonText("Mover para esta pasta").onClick(async () => {
          button.setDisabled(true);
          try {
            await this.host.changeFolder(draft);
          } finally {
            this.display();
          }
        }),
      );
  }

  private saving(containerEl: HTMLElement) {
    const { min, max } = limits.saveDelay;
    new Setting(containerEl)
      .setName("Espera para gravar")
      .setDesc(
        "Segundos entre o último traço e a gravação no arquivo de tinta. Até lá, os traços ficam guardados neste aparelho. " +
          "Esperas longas reduzem gravações durante a escrita; esperas curtas levam a tinta mais cedo à sincronização.",
      )
      .addSlider((slider) =>
        slider
          .setLimits(min / 1000, max / 1000, 0.5)
          .setValue(this.host.settings.saveDelay / 1000)
          .setDynamicTooltip()
          .onChange(
            (seconds) =>
              void this.host.updateSettings({
                saveDelay: Math.round(seconds * 1000),
              }),
          ),
      );
  }

  /** Paleta: cada cor tem nome, código e botão para remover. */
  private colors(containerEl: HTMLElement) {
    new Setting(containerEl).setName("Paleta de cores").setHeading();
    const swatches = this.host.settings.palette.map((swatch) => ({
      ...swatch,
    }));
    const save = (next: Swatch[]) =>
      this.host.updateSettings({ palette: next });
    swatches.forEach((swatch, index) => {
      new Setting(containerEl)
        .setName("Cor " + (index + 1))
        .addText((text) =>
          text
            .setPlaceholder("Nome")
            .setValue(swatch.name)
            .onChange((name) => {
              swatch.name = name;
              void save(swatches);
            }),
        )
        .addColorPicker((picker) =>
          picker.setValue(swatch.color).onChange((color) => {
            swatch.color = color;
            void save(swatches);
          }),
        )
        .addExtraButton((button) =>
          button
            .setIcon("trash")
            .setTooltip("Remover cor")
            .setDisabled(swatches.length <= limits.palette.min)
            .onClick(async () => {
              await save(swatches.filter((_, i) => i !== index));
              this.display();
            }),
        );
    });
    new Setting(containerEl)
      .setDesc(
        "Grifos já feitos mantêm a cor original. Uma cor removida aparece pelo código no painel e na exportação.",
      )
      .addButton((button) =>
        button
          .setButtonText("Adicionar cor")
          .setDisabled(swatches.length >= limits.palette.max)
          .onClick(async () => {
            await save([...swatches, { name: "Nova cor", color: "#7a4fd0" }]);
            this.display();
          }),
      )
      .addButton((button) =>
        button.setButtonText("Restaurar padrão").onClick(async () => {
          await save(defaultSettings().palette);
          this.display();
        }),
      );
  }

  /**
   * Modelos da exportação para Markdown. Um modelo apagado volta
   * ao padrão ao gravar, para a exportação nunca sair com blocos vazios.
   */
  private exportTemplates(containerEl: HTMLElement) {
    new Setting(containerEl).setName("Exportação para Markdown").setHeading();
    new Setting(containerEl).setDesc(
      "Variáveis: {{text}} trecho do PDF, {{note}} texto do post-it, {{page}} número da página, {{link}} link de volta ao PDF e {{color}} nome da cor. " +
        "Em linhas que começam com >, textos de várias linhas repetem o > para não quebrar o callout. Um modelo vazio volta ao padrão.",
    );
    const fields: [keyof ExportTemplates, string][] = [
      ["highlight", "Grifo com texto"],
      ["bare", "Grifo sem texto"],
      ["comment", "Post-it"],
    ];
    for (const [key, name] of fields)
      new Setting(containerEl)
        .setName(name)
        .setClass("inklayer-template")
        .addTextArea((area) => {
          area.inputEl.rows = 4;
          area.inputEl.spellcheck = false;
          area
            .setPlaceholder(defaultTemplates[key])
            .setValue(this.host.settings.templates[key])
            .onChange(
              (value) =>
                void this.host.updateSettings({
                  templates: { ...this.host.settings.templates, [key]: value },
                }),
            );
        });
    new Setting(containerEl).addButton((button) =>
      button.setButtonText("Restaurar modelos padrão").onClick(async () => {
        await this.host.updateSettings({ templates: { ...defaultTemplates } });
        this.display();
      }),
    );
  }

  /** Opção experimental, sempre com os modos manuais disponíveis. */
  private automatic(containerEl: HTMLElement) {
    new Setting(containerEl).setName("Caneta (experimental)").setHeading();
    new Setting(containerEl)
      .setName("Caneta escreve, dedo navega")
      .setDesc(
        "No PDF em Ler e nos cadernos, a caneta escreve, e o dedo rola e amplia. No PDF, o dedo também seleciona e abre links. A palma é ignorada enquanto a caneta está por perto. " +
          "Se a palma encostar antes da caneta, a página ainda pode se mover. O cadeado na barra bloqueia a navegação com o dedo.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.host.settings.autoSwitch).onChange(async (on) => {
          await this.host.updateSettings({ autoSwitch: on });
        }),
      );
  }
}
