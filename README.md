# InkLayer PDF

Escreva em cadernos e anote PDFs com caneta no Obsidian, no computador ou no tablet. O PDF original nunca é alterado.

> **In English:** InkLayer PDF adds pen-first handwriting to Obsidian. Write in `.ink` notebooks, or draw, highlight and add sticky notes on top of PDFs in the native viewer. Annotations are stored as JSON files in your vault and the original PDF is never modified. No account, no telemetry, no network services. The interface is currently in Brazilian Portuguese.

![PDF em modo Escrever, com o nome de cada ferramenta na barra e o painel de cor e espessura aberto](images/barra-leitor.png)

| Quero… | Veja |
|---|---|
| Escrever à mão em folhas | [Cadernos](#cadernos) |
| Riscar, grifar e comentar um PDF | [Anotar PDFs](#anotar-pdfs) |
| Levar trechos para minhas notas | [Do PDF para as notas](#do-pdf-para-as-notas) |
| Imprimir ou compartilhar o PDF anotado | [Exportar cópia com a tinta](#exportar-uma-cópia-do-pdf-com-a-tinta) |
| Usar em mais de um aparelho | [Arquivos e sincronização](#arquivos-e-sincronização) |

## Instalação

Requer Obsidian 1.15.1 ou posterior.

1. Baixe `main.js`, `manifest.json` e `styles.css` da [versão mais recente](https://github.com/cmsdutra/inklayer-pdf/releases/latest).
2. Coloque os três arquivos em `<cofre>/.obsidian/plugins/inklayer-pdf/`.
3. Reabra o Obsidian e ative **InkLayer PDF** em **Configurações → Plugins da comunidade**.

Também é possível instalar pelo [BRAT](https://github.com/TfTHacker/obsidian42-brat), com o endereço deste repositório.

## Cadernos

Toque no ícone de caderno com caneta na barra lateral. O InkLayer cria **Novo Caderno 1.ink** na pasta de novas notas e abre a primeira folha A4. Para escolher a pasta, clique nela com o botão direito e use **Novo caderno de escrita**. Para escolher o nome, use o comando de mesmo nome na paleta.

![Caderno com o menu Mais opções aberto](images/mais-opcoes.png)

| Na barra | Função |
|---|---|
| **Mão** | Rola com um dedo e amplia com dois. Volte a um instrumento para escrever. |
| **Caneta, Tinteiro, Pincel, Lápis** | Escolhe o instrumento dos próximos traços. |
| **Borracha** | Apaga. Toque de novo para alternar entre **Traço inteiro** e **Só o trecho tocado**. |
| **Formas** | Insere uma [forma pronta](#formas-prontas). |
| **Círculo colorido** | Escolhe a cor e a espessura. |
| **Setas curvas** | Desfazem e refazem ações da folha ativa. |
| **− 100% +** | Zoom de 50% a 300%. Toque na porcentagem para ajustar à largura. |
| **Salvo** | Mostra o estado da gravação. Toque para salvar agora. |
| **⋯ Mais opções** | Papel, ajustes de escrita, duas folhas, vínculos e organização. |
| **Setas diagonais** | Recolhem as barras. O botão flutuante as traz de volta. |

Na barra inferior, use **+** para acrescentar uma folha com o mesmo papel e as setas para mudar de folha.

### Instrumentos

| Instrumento | Característica |
|---|---|
| Caneta | Traço uniforme, com leve variação pela pressão. |
| Tinteiro | Maior contraste entre subidas e descidas, com pontas afinadas. |
| Pincel | Grande variação de largura. |
| Lápis | Largura quase constante. A pressão muda o tom. |

![Os mesmos gestos com Caneta, Tinteiro, Pincel e Lápis](images/instrumentos.png)

- Em **⋯ → Ajustes de escrita**, regule a **estabilização** e a **sensibilidade à pressão**. Os ajustes valem para novos traços e ficam no aparelho. O mouse tem pressão fixa.
- Para mudar um traço já feito, escolha o instrumento, toque em **⋯ → Aplicar instrumento a um traço** e depois no traço.

### Formas prontas

1. Escolha o instrumento, a cor e a espessura.
2. Toque em **Formas** e escolha linha, seta, retângulo, círculo ou elipse, razonete, callout ou chave.
3. Arraste na folha, de um canto ao outro. Ao levantar, o instrumento volta a escrever.

![Sete formas prontas desenhadas com Lápis, Caneta, Tinteiro e Pincel](images/formas.png)

O contorno é levemente irregular, como feito à mão. Linhas quase retas são alinhadas e elipses quase redondas viram círculos. A chave abre para o lado em que você arrasta. A borracha e o desfazer funcionam como em qualquer traço.

### Papel e folhas

Em **⋯ Mais opções**, cada folha pode ser branca, pautada, quadriculada ou pontilhada, nas cores Branco, Pólen, Amarelado ou Cinza. **Usar esta cor em todas as folhas** leva a cor ao caderno inteiro.

![Duas folhas lado a lado, uma pautada e outra quadriculada em papel Pólen](images/duas-folhas.png)

**Duas folhas lado a lado** mostra o caderno em pares. O contorno indica a folha ativa.

**Organizar folhas** oferece:

- **Excluir folha**, com confirmação. **Restaurar última exclusão** a traz de volta.
- **Mover folhas** para outro caderno. Informe os números, como `2, 4-6`. Pelo menos uma folha fica no original.
- **Copiar folhas** para outro caderno, sem mudar o original.

### Vincular a um PDF

O vínculo vale para o caderno inteiro e pode começar por qualquer lado:

| A partir do | Como vincular |
|---|---|
| **PDF** | Toque em **Caderno deste PDF**, no cabeçalho da aba. Crie um caderno ou escolha um existente. |
| **Caderno** | Com o PDF aberto em outra aba, toque em **⋯ → Vínculos com PDFs → Vincular**. |

```
PDF ── Caderno deste PDF ──▶ caderno
PDF ◀──────── PDF ────────── caderno        (volta ao ponto da leitura)
PDF ◀───── PDF · p. 3 ────── folha marcada  (vai à página 3)
```

Um PDF pode ter vários cadernos, e um caderno, vários PDFs. Para marcar a página de uma folha, abra o PDF nela e use **Vínculos com PDFs → Marcar**. Desvincular mantém toda a escrita. Se mover, renomear ou alterar o PDF, refaça o vínculo.

## Anotar PDFs

Abra um PDF. As ferramentas aparecem na barra do próprio leitor:

| Modo | Na barra |
|---|---|
| **Ler** | Marca-texto, Copiar citação, Enviar à nota, Adicionar post-it e Anotações do PDF |
| **Escrever** | Anotações do PDF, Caneta, Grifar, Marca-texto livre, Borracha, cor e espessura |

**Ler** e **Escrever** ficam lado a lado, com o modo atual em destaque. Em janelas largas, cada ferramenta mostra o nome ao lado do ícone.

**Desfazer**, **Refazer** e **Caderno deste PDF** ficam no cabeçalho da aba. O botão **⋯** reúne as exportações, o recorte de área, a nota de destino, a visibilidade da tinta, as métricas e **Sair**. Para voltar depois de sair, use o comando **Abrir ou recarregar anotações do PDF**.

![Menu ⋯ do PDF, com as exportações no topo](images/menu-pdf.png)

Em **Escrever**, a página fica fixa para a palma não a mover. Em **Ler**, role, amplie e selecione texto normalmente.

### Grifar

- **Grifar** acompanha as linhas do texto e guarda o trecho. Arraste do início ao fim, na mesma página.
- **Marca-texto livre** desenha uma faixa à mão, útil em PDFs escaneados. Não há reconhecimento de texto (OCR).

Em **Ler**, toque em um grifo para mudar a cor, enviar à nota, copiar a citação, ajustar o trecho, criar um post-it ou excluir. Post-its e links já criados acompanham a mudança.

![Painel de edição de um grifo](images/editar-grifo.png)

### Post-its

Em **Ler**, toque em **Adicionar post-it** e depois em um ponto da página. Sobre um grifo, a nota fica vinculada a ele. O texto é salvo enquanto você digita. Toque fora para recolher e no marcador para reabrir.

![Post-it vinculado a um grifo](images/post-it.png)

Se dois aparelhos editarem a mesma nota antes de sincronizar, o InkLayer guarda os dois textos e pinta o marcador de salmão até você revisar.

### Navegar pelas anotações

**Anotações do PDF** abre um painel com grifos, post-its e páginas rabiscadas, em ordem de leitura. A busca ignora acentos e maiúsculas. Os botões filtram por cor ou só post-its. Toque em um item para ir até ele e em **Exportar** para levar as anotações para Markdown.

![Painel de anotações com busca e filtros](images/painel-anotacoes.png)

### Caneta escreve, dedo navega (experimental)

Ligue a opção em **Configurações → InkLayer PDF** para usar a caneta sem trocar de modo, em cadernos e em PDFs:

```
        ┌─ caneta ───────────────────────▶ escreve
toque ──┼─ dedo ─────────────────────────▶ rola e amplia
        └─ palma, com a caneta por perto ▶ ignorada
```

Um cadeado substitui a **Mão** no caderno e os botões **Ler** e **Escrever** no PDF. Fechado, ele bloqueia a navegação com o dedo. Depois de escrever, afaste a caneta e espere cerca de meio segundo para navegar. Se a palma encostar antes da caneta, a página ainda pode se mover; nesse caso, feche o cadeado.

## Do PDF para as notas

### Enviar ou copiar uma citação

1. Abra uma nota em modo de edição e deixe o cursor onde a citação deve entrar.
2. No PDF, abra **⋯** e use **Escolher nota de destino**.
3. Em **Ler**, selecione um trecho e toque em **Enviar à nota**.

```markdown
> [!quote] Trecho Destacado
> A fotossíntese transforma energia luminosa em energia química.
> \- [[Livros/Biologia.pdf#page=3&selection=9,0,9,14|p. 3]]
```

O link abre o PDF ao lado da nota, no trecho citado. O InkLayer lembra a nota de destino de cada PDF e só envia se ela estiver aberta em edição. **Copiar citação** leva o mesmo texto para a área de transferência.

### Recortar uma área

Em **⋯ → Recortar área**, arraste sobre a página. O PDF e a tinta visível viram um PNG na sua pasta de anexos, e o link para a imagem e a página vai para a área de transferência. Amplie antes de recortar para obter mais detalhes.

### Exportar para Markdown

Toque em **⋯ → Anotações para Markdown**, em **Exportar** no painel de anotações ou use o comando **Exportar anotações do PDF para Markdown**. A exportação reúne grifos e post-its em ordem de leitura. Filtre por cor e página e escolha entre criar uma nota, enviar à nota de destino ou copiar.

![Janela de exportação com filtros e prévia](images/exportar-markdown.png)

### Ver as notas que citam o PDF

Cada página citada mostra um marcador com a quantidade de links. Toque nele para ver as notas e abrir uma delas na linha do link.

![Marcador na página e lista das notas que a citam](images/backlinks.png)

### Conferir links para PDFs

O comando **Auditar referências a PDFs nas notas** lista links quebrados, ambíguos ou que apontam para outro arquivo. Ele mostra o link atual e o proposto e só altera as notas que você confirmar.

| Diagnóstico | Significado |
|---|---|
| quebrada | Não há PDF no caminho indicado. |
| ambígua | Vários PDFs servem para o nome abreviado. |
| caminho reutilizado | Outro arquivo ocupou o lugar do PDF citado. |
| revisar trecho | A página não existe ou a paginação mudou. |

## Exportar uma cópia do PDF com a tinta

**⋯ → Cópia do PDF com a tinta**, ou o comando **Exportar cópia do PDF com a tinta**, grava `<nome>-anotado.pdf` ao lado do original, com traços e grifos incorporados às páginas. A cópia abre em qualquer leitor. O InkLayer confere no fim se o original continua idêntico.

Post-its não entram na cópia; use a exportação para Markdown. PDFs com senha ou criptografados não são aceitos.

## Configurações

| Opção | O que faz | Padrão |
|---|---|---|
| **Pasta de tinta** | Onde ficam as anotações dos PDFs. | `.__lib/ink` |
| **Espera para gravar** | Tempo entre o último traço e a gravação, de 0,5 a 10 s. | 1,5 s |
| **Paleta de cores** | De 1 a 10 cores, com nome. | azul, vermelho, verde, preto, amarelo |
| **Exportação para Markdown** | Modelos do grifo e do post-it. | callouts |
| **Caneta escreve, dedo navega** | Escrita sem trocar de modo. | desligada |

Os modelos aceitam `{{text}}`, `{{note}}`, `{{page}}`, `{{link}}` e `{{color}}`. Exemplo de lista simples:

```
- {{text}} ({{color}}, {{link}})
```

## Arquivos e sincronização

| Conteúdo | Onde fica |
|---|---|
| Caderno | Um arquivo `.ink` na pasta que você escolher |
| Anotações de um PDF | Um arquivo `<identificador>.ink.json` na pasta de tinta |
| PDF original | Intacto |

Os dois formatos são JSON. Cada traço entra primeiro em um diário local, que recupera o trabalho se o aplicativo fechar antes da gravação.

> [!IMPORTANT]
> - **Antes de trocar de aparelho**, aguarde **Salvo** no caderno ou **0 gravando** em **⋯ → Métricas**, no PDF.
> - **Obsidian Sync** ignora pastas que começam com ponto. Escolha uma pasta visível, como `InkLayer/ink`, e inclua os tipos `.json` e `.ink` na sincronização.
> - **Mantenha a mesma pasta de tinta em todos os aparelhos.** Para mudá-la, sincronize todos, mude em um, sincronize de novo e repita a escolha nos demais.
> - **Mova e renomeie PDFs pelo Obsidian**, com o plugin ativo. Fora dele, o PDF passa a ser tratado como novo. A tinta continua no arquivo e reaparece se o PDF voltar ao caminho anterior.
> - **Não renomeie o cofre** com gravações pendentes.

Traços feitos em aparelhos diferentes são mesclados por identificador. Se a sincronização deixar marcadores de conflito no JSON, resolva-os antes de abrir o PDF.

## Privacidade

O InkLayer não usa conta, telemetria nem serviços de rede. As medições de desempenho ficam no aparelho e só viram uma nota quando você executa **Exportar medições de desempenho**.

## Desenvolvimento

Use Node.js 22.13 ou posterior.

| Comando | Função |
|---|---|
| `npm ci` | Instala as dependências. |
| `npm test` | Executa os testes com Vitest. |
| `npm run lint` | Verifica ESLint e Prettier. |
| `npm run build` | Verifica os tipos e gera o plugin em `dist/`. |
| `npm run deploy` | Compila e instala no cofre de testes, com um PDF de exemplo. |

O `deploy` lê o caminho do cofre de um arquivo `.env`, ignorado pelo Git:

```sh
INKLAYER_VAULT=../meu-cofre-de-testes
```

O acesso às partes internas do leitor de PDF fica isolado em `src/viewer.ts`. Relatos de erro e contribuições são bem-vindos nas [issues](https://github.com/cmsdutra/inklayer-pdf/issues). As mudanças de cada versão estão no [changelog](CHANGELOG.md).

## Créditos

O InkLayer PDF se inspira no [PDF++](https://github.com/RyotaUshio/obsidian-pdf-plus), de Ryota Ushio: os links para seleções, as citações enviadas às notas e o retorno ao trecho no leitor nativo devem muito a esse projeto aberto. O código é independente, e os dois plugins se complementam.

A cópia anotada usa o [pdf-lib](https://github.com/Hopding/pdf-lib), de Andrew Dillon, com o [pako](https://github.com/nodeca/pako). A identificação dos arquivos usa o [noble-hashes](https://github.com/paulmillr/noble-hashes), de Paul Miller. Os testes usam o [PDF.js](https://github.com/mozilla/pdf.js), da Mozilla. As licenças das bibliotecas incorporadas acompanham o `main.js`.

## Licença

[GNU GPL v3.0](LICENSE). Você pode usar, estudar, modificar e distribuir o plugin. Versões modificadas que forem distribuídas devem manter a mesma licença e oferecer o código-fonte.
