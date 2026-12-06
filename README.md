# PulseScope — Creator Intelligence (Firefox)

Extensão Manifest V2 para Firefox focada em pesquisa de conteúdo, detecção de Outliers, VPH (visualizações por hora), palavras-chave, análise de canais e radar social (YouTube, X, TikTok e Instagram) utilizando **apenas dados reais coletados ao vivo** e armazenamento local (`browser.storage.local`).

## Funcionalidades

- **Descobrir & Outliers**: Outliers por multiplicador em relação à média real do canal (`/videos`), Trending Videos (via Google Trends RSS + YouTube), Trend Categories, Most Viewed e Rising VPH.
- **Palavras-chave & País**: Rising Keywords, Matching Terms (YouTube Suggest `ds=yt`), Search Questions, Country Search e Country Top (Google Trends RSS por país).
- **YouTube & Canais**: Pesquisa direta (vídeos, Shorts, canais, playlists) e análise de canais (inscritos, média, mediana, VPH médio, último upload, contagem de outliers).
- **Social Radar**: Captura ao vivo no navegador de posts do X (`x.com`), áudios do TikTok Creative Center / feed (`tiktok.com`, `ads.tiktok.com`) e Reels/posts do Instagram (`instagram.com`).
- **Painéis In-Page**:
  - Scorecard em `/watch` e `/shorts/` com views exatas (`ytInitialPlayerResponse`), tags, taxa de engajamento, comparação com a média do canal e gráfico de oscilações reais a partir de 2+ snapshots coletados.
  - Banner de inteligência em páginas de canal e painel de análise na busca do YouTube (`/results`).
  - Gaveta lateral rápida (`PulseScope`) nas plataformas suportadas.

## Privacidade e Arquitetura

- **100% local**: nenhum servidor externo próprio, sem telemetria, sem contas ou chaves hardcoded.
- **Dados reais**: quando uma métrica não está disponível na plataforma (ex.: histórico hora a hora em uma primeira visita), a interface informa a ausência em vez de interpolar valores fictícios.

## Instalação no Firefox (Desenvolvimento)

1. Abra `about:debugging#/runtime/this-firefox` no Firefox.
2. Clique em **Carregar extensão temporária...**.
3. Selecione o arquivo `manifest.json` na raiz deste repositório.

## Testes Unitários

Requer Node.js (testado em v26+, usando `node:test` nativo sem dependências externas):

```bash
node --test tests/*.test.js
```

Para verificação de sintaxe:

```bash
node --check lib/parsers.js background.js content.js dashboard.js popup.js
```
