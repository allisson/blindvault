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

## Where the app differs

The differences decided so far; the audits of D365 and D368 fixed or recorded the others.

| Artboard | Drawn | In the app | Reason |
| --- | --- | --- | --- |
| `Saude`, `Saude-celular` | A reason beside a weak password | No reason | The worker answers with the score alone (D362) |
| `Lista`, `Item-repetida`, `Saude`, `Saude-celular`, `Saude-vazia`, `Aparelhos` | "8 itens", "Mesma senha em 2 logins", "2 relays configurados" | "Itens: 8", "Logins com a mesma senha: 2", "Relays configurados: 2" | The UI copy test refuses a plural that a count of 1 contradicts |
| `Recuperacao-frase-antiga` | "Frase antiga" | "Frase anterior" | The term used in the rest of the app |
| The Recovery screens, `Aparelhos-um` | "Fazer backup", "Parear aparelho" | "Fazer um backup", "Parear um aparelho" | The labels used in the rest of the app (#427) |
| `Recuperacao-so-este` | "Não há backup nem outro aparelho pareado." | "Nenhum backup foi feito neste aparelho, e não há outro aparelho pareado." | Recovery states only what the app can verify (D361) |
| `Ordenar` | "Os favoritos ficam sempre no topo." | "… no topo de Todos os itens." | Folders and search keep their order (D361) |
| `Aparelhos`, `Aparelhos-celular`, `Aparelhos-um` | "Parear aparelho", "Reconectar um aparelho" | "Parear um aparelho…", "Reconectar um aparelho…" | The other device's instructions quote the buttons |
| `Aparelhos-celular` | "hoje, 14:10" | The date | Recorded with the Devices screen (#426) |
| `Aparelhos-um` | A short notice | The full storage warning | No warning is shortened (D361) |
| All with a list | Neutral avatars | Colored avatars with the template's icon | D246 |
| `Recuperacao-tablet` | No Back | Back, and the notices | Leaving the page would take the drawer (D365) |
| `Item-favorito` | No Lock, the actions beside Back | Lock beside Back, the actions under the title | Lock is a phone's sign that the vault is open (D365) |
| `Lista-celular`, `Favoritos-vazio` | Nothing beside the search | Select, and a folder's menu | The canvas has no place for them, and the title's line has no room beside Lock and New item (D347, D365) |
| `Criar-pronto` (Phase 11) | "Abrir o cofre" at the foot, with no bottom bar | The bottom bar, and the button after the steps | Only a wizard and the item editor take the bar away (D365) |
| All | Light borders on buttons and fields | Darker borders | A control's edge needs a contrast of 3:1 (section 13.7) |
| `Popup` | 380 px wide, the site beside "Nesta página" | 320 px, no site | The popup's width is settled (D313, D315), and has no room for it |
| `Lista`, `Item-repetida` | "Todos os itens" over the list, "Ctrl K" | "Itens", with Select beside New item, "Ctrl/⌘ K" | Selection is reached from the list's head (D347); the shortcut is not the same on a Mac |
| `Item-repetida` | "Repetida" beside the masked password | Beside the field's label | A revealed password can take the whole line |
| `Aparelhos`, `Configuracoes` and the wizards on a phone | Cancel and Close at the edge | Indented by the button's padding | The target keeps its 44 px and its hover ground |
| All on a phone | 18 px side margins | 16 px | Spacing stays on the 4 px scale (D254) |
| `Configuracoes` | An eye, a globe, a clock, two arrows and two devices for Appearance, Language, Locking, Merge and This device | A palette, the languages icon, a timer, a merge and a drive | Each icon says what its row does (D368) |
| `Configuracoes` | "Sobre o BlindVault" alone | The version beside it | Seen without opening the page (D368) |
| `Aparelhos` | The retired devices as an underlined link | The text with a chevron | It opens a screen, as every row with a chevron (D368) |
| `Popup` | The copy icon and a key | A person and a key; New login in the header | Two copies need two icons; a login is created from the popup (D368) |
| `Lista`, `Item-repetida` | Copy on the open item's row alone | On every login | A password is copied without opening its item (D368) |
| `Lista`, `Item-repetida` | Four types | Developer credential too, by its whole name | The canvas has no item of it (D368) |
| `Main`, `Lista` and the other desktop artboards | A live sync's line alone | Show and End under it | A sync is ended from any screen (D368) |
| `Recuperacao-tablet` | The app's name alone | The logo beside it | The same header on every tablet screen (D368) |
| All | Text of 13 and 15 px, a sidebar of 248 px, icons of 20 px in a tile | 14 and 16 px, 256 px, icons of 16 px | The type and the spacing scales of section 13.7 (D368) |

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
