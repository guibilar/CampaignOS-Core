# Lanternfall plugin

Lanternfall is a small original game, written for this repository. It is the
reference plugin for the CampaignOS plugin contract, and it uses every
extension point: sheets, a roll kind, combat, themes, timer sounds, and a demo
campaign.

## The rules

- **Attributes:** Might, Wits, Nerve, and Lore.
- **A check:** roll two ten-sided dice and add the attribute. The check succeeds
  when the total reaches the difficulty: 9, 12, or 15.
- **Beacon and gutter:** two tens always succeed. Two ones always fail.
- **Light:** spend 1 Light on a roll to add 3. A sheet with no Light left cannot do it.
- **Combat:** the highest Wits acts first. A hit removes vigor equal to the
  attacker's harm.

## Layout

| Folder             | Contents                                                        |
| ------------------ | --------------------------------------------------------------- |
| `src/sheets`       | Entity types and attribute helpers                              |
| `src/dice`         | The skill check                                                 |
| `src/combat`       | Turn order, the shared encounter, and what each viewer may read |
| `src/presentation` | Themes and timer sounds                                         |
| `src/campaign`     | Relationship types and the demo campaign                        |
| `src/ui`           | React components                                                |

Anything in a `ui/` or `assets/` folder is for the browser only. The server
build excludes it.
