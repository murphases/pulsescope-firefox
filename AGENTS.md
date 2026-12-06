# AGENTS.md

Guia de referência para agentes de IA que trabalham neste repositório.

## Visão Geral do Projeto

**PulseScope — Creator Intelligence** é uma extensão Firefox Manifest V2 em JavaScript vanilla (sem bundler, sem dependências npm).

### Estrutura de Arquivos

- `manifest.json` — Configuração MV2, permissões de host e content scripts.
- `lib/parsers.js` — Módulo `PulseParsers` (compartilhado no background e testável em Node). Faz parsing de números compactos PT/EN/ES, idades relativas, `ytInitialData` (vídeos, Shorts, `lockupViewModel`, canais, playlists, headers) e Google Trends RSS XML.
- `background.js` — Service/background script MV2. Executa consultas ao vivo (YouTube HTML, Google Suggest, Google Trends RSS), calcula baselines de canais (`/videos`), outliers, VPH delta entre snapshots e gerencia `browser.storage.local`.
- `content.js` / `content.css` — Content script injetado em YouTube, Instagram, TikTok/Creative Center e X. Coleta itens do DOM, injeta scorecards, banner de canal, painel de busca e gaveta lateral.
- `dashboard.html` / `dashboard.js` / `styles.css` — Central completa com 15 abas em 4 seções (`discover`, `keywords`, `youtube`, `social`).
- `popup.html` / `popup.js` — Popup da ação do navegador com contadores locais e atalho para o dashboard.
- `tests/` — Testes unitários em `node:test` + `node:assert/strict`.

## Princípios de Qualidade de Dados

1. **Nunca fabricar ou interpolar dados**: se um dado (ex.: idade de um Short, histórico anterior de views, views de foto no Instagram) não estiver disponível, manter `null` ou rotular explicitamente (ex.: `isLikesFallback` -> `likes`, nunca `views`).
2. **Sem curvas lineares artificiais**: gráficos de progressão só devem ser renderizados quando houver `>= 2` snapshots reais em timestamps distintos.
3. **Sem fallbacks silenciosos entre entidades**: nunca atribuir `avgVph` do canal como se fosse o `vph` de um vídeo individual.

## Comandos Úteis

```bash
# Executar testes unitários
node --test tests/*.test.js

# Validar sintaxe de todos os scripts
node --check lib/parsers.js && node --check background.js && node --check content.js && node --check dashboard.js && node --check popup.js
```

## Convenções

- Seguir `.editorconfig` (2 espaços, LF, UTF-8, newline final).
- Manter zero dependências externas de runtime na extensão.
- Evitar qualquer dado sensível, caminho local absoluto ou credencial hardcoded no código.
