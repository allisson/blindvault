# Phase 13 prototype

The screens Phase 13 implements (D361), frozen from the Design canvas "BlindVault: UX da Phase 13",
version `1797889890-b4e2`, as the owner approved it on 2026-12-21. The PNGs are the reference;
where a PNG and the overview disagree, the overview wins.

- `sources/`: the canvas's `.dc.html` artboards and `canvas.json`, byte for byte as published. The
  dark theme's artboards end in `-escuro`. Prettier skips this folder.
- `light/` and `dark/`: one PNG per artboard and theme, at the artboard's size and a scale of 1,
  with the blue accent, the app's default.

The PNGs were rendered in Chromium (Playwright), as in Phase 11: each artboard's `{{rootClass}}`
replaced by `bv acc-blue`, or `bv acc-blue dark`, its scripts removed, and the `.bv` element
captured once its fonts loaded from Google Fonts. The app self-hosts them (section 13.7).

The data is made up. The accent background on two rows of `Configuracoes` marks what is new for the
review; the app does not draw it.

## Artboards by task

| Artboard | Title | Size | Task |
| --- | --- | --- | --- |
| `Main` | Recuperação: outra cópia recente | 1280 × 880 | Recovery |
| `Recuperacao-so-este` | Recuperação: só este aparelho | 390 × 1200 | Recovery |
| `Recuperacao-frase-antiga` | Recuperação: backup da frase antiga | 390 × 1270 | Recovery |
| `Recuperacao-tablet` | Recuperação (tablet) | 800 × 940 | Recovery |
| `Configuracoes` | Configurações: duas linhas novas | 1280 × 880 | Recovery; Password health |
| `Saude` | Saúde das senhas | 1280 × 880 | Password health |
| `Saude-celular` | Saúde das senhas (celular) | 390 × 980 | Password health |
| `Saude-vazia` | Nada a corrigir | 390 × 844 | Password health |
| `Item-repetida` | Item com senha repetida | 1280 × 880 | Password health |
| `Lista` | Lista com favoritos | 1280 × 880 | Favorites; Sort |
| `Lista-celular` | Lista com favoritos (celular) | 390 × 1040 | Favorites; Sort |
| `Ordenar` | Ordenar itens | 390 × 844 | Sort |
| `Item-favorito` | Estrela no item | 390 × 844 | Favorites |
| `Favoritos-vazio` | Sem favoritos | 390 × 844 | Favorites |
| `Popup` | Popup da extensão | 460 × 640 | Favorites |
| `Aparelhos` | Aparelhos: sincronização automática ligada | 1280 × 880 | Devices |
| `Aparelhos-celular` | Aparelhos: automática desligada | 390 × 1130 | Devices |
| `Aparelhos-um` | Só um aparelho | 390 × 900 | Devices |
