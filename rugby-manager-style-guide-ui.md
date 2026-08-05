# Rugby Manager - UI Style Guide

Companion to `rugby-manager-design-brief.md`. This governs every screen. When a new screen is designed, it must be derivable from these tokens and rules - no ad-hoc colors, fonts, or spacing.

## 1. Design direction

**"Floodlit matchday."** The UI is a dark, calm control room for a rugby club: deep green-tinted neutrals (a pitch under floodlights, not a pure-black terminal), dense but readable data, and the managed club's own colors carried through the interface the way a jersey carries its hoops. Everything is quiet except two things: the club identity and the numbers.

Anti-goals: no pure #000 backgrounds, no single neon accent, no decorative gradients, no illustration. Personality comes from typography, the hoop device, and club color - nothing else.

## 2. Color tokens

Base palette (fixed, club-independent):

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#101613` | App background (green-tinted near-black) |
| `--surface` | `#171F1B` | Panels, sidebar |
| `--surface-2` | `#1F2924` | Elevated cards, table header rows, hover |
| `--line` | `#2C3833` | Borders, dividers, table rules |
| `--text` | `#E9EDEA` | Primary text |
| `--text-muted` | `#8FA098` | Secondary text, labels, captions |
| `--positive` | `#5DB37E` | Wins, form up, fitness good |
| `--negative` | `#D06A5C` | Losses, injuries, contract expiring |
| `--warning` | `#D8A84E` | Fatigue, expiring soon, yellow cards |

Semantic colors (`--positive`/`--negative`/`--warning`) are reserved for meaning only - never used decoratively.

## 3. Club accent system

The accent is dynamic: it comes from the club the player manages.

- Every club record in the data files defines `colorPrimary` and `colorSecondary` (their real kit colors).
- On load/club change, set CSS custom properties: `--club-1`, `--club-2`, plus derived `--club-1-dim` (same hue at ~25% opacity over `--surface`) and `--club-1-text` (computed black or white for contrast on `--club-1`).
- **Contrast guard:** if `--club-1` fails 4.5:1 contrast against `--bg` for text use, the UI uses a lightened variant for text/links and the raw color only for fills. This is computed, not hand-tuned per club.
- Opposition clubs' colors appear only inside match and fixture contexts (their hoop on the scoreboard), never in chrome.

Where club color is allowed: the hoop device, active nav indicator, primary buttons, the Continue button, selected states, the scoreboard. Everywhere else stays in the base palette. Restraint is what makes the club color feel like identity instead of theme paint.

## 4. Signature element: the hoop

The one memorable device, taken from rugby's most recognizable visual - the hooped jersey.

- A horizontal double-stripe: two bands of `--club-1` and `--club-2`, each 4px tall, full width of its container, no rounding.
- Appears in exactly three places: (1) top edge of the club header/masthead, (2) player and club profile cards, (3) the match scoreboard - your hoop on your side, opposition hoop on theirs.
- Never used as a generic divider. If a screen needs a divider, it uses `--line`.

## 5. Typography

All faces are open-source (Google Fonts / OFL):

| Role | Face | Notes |
|---|---|---|
| Display / headers | **Archivo** (SemiBold, incl. condensed widths) | Grotesque with scoreboard character; condensed widths for big numbers and section headers |
| Body / UI | **IBM Plex Sans** (Regular 400, Medium 500) | Workhorse; clear at small sizes |
| Data / numerals | IBM Plex Sans with `font-variant-numeric: tabular-nums` | Mandatory in every table and stat readout so columns of numbers align |

Type scale (rem): 0.75 (caption/labels), 0.875 (table/body-dense), 1.0 (body), 1.25 (panel titles), 1.75 (page titles), 3.0+ (scoreboard, Archivo Condensed).

Rules: sentence case everywhere except position abbreviations (FL, SH, FB) and club short codes. Labels in `--text-muted` at 0.75rem with 0.04em letter-spacing. No italics in data contexts.

## 6. Layout

FM-style three-zone shell:

```
+--------+---------------------------------------------+
| SIDE   | CONTEXT BAR  (date | screen title | Continue)|
| BAR    +---------------------------------------------+
| nav    |  PANEL GRID                                  |
| club   |  +---------------+  +---------------------+ |
| crest  |  | panel         |  | panel               | |
|        |  +---------------+  +---------------------+ |
+--------+---------------------------------------------+
```

- Sidebar: fixed 220px, `--surface`, nav items with a 3px `--club-1` left indicator when active.
- Context bar: always shows current in-game date and the Continue button (primary, `--club-1` fill). Continue is the most-used control in the game; it never moves.
- Panel grid: 12-column, 16px gutters. Panels are `--surface`, 1px `--line` border, 6px radius, 16px padding, title row in Archivo 1.25rem.
- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32px only.
- Minimum supported width 1280px; this is a desktop-browser game, no mobile layout in v1.

## 7. Core components

**Data table** (the most important component in the game)
- Header row: `--surface-2`, labels 0.75rem muted, sortable columns show a direction glyph.
- Rows: 36px tall (dense), zebra off, hover `--surface-2`, 1px `--line` rules between rows only.
- Numeric columns right-aligned, tabular nums. Attribute values 0-99 rendered with a subtle 4-step color ramp (muted → text → positive tint at elite).
- Row click opens the entity (player/club); no inline expanding.

**Player card**: hoop at top, name in Archivo, position badges, age/value/contract line, key attributes. Same component everywhere a player is summarized.

**Position badge**: small rect, 2px radius, `--surface-2` fill, abbreviation in 0.75rem. Primary position gets a `--club-1` border.

**Scoreboard / match reveal screen**: the one orchestrated moment in the app. Both clubs' hoops, score in Archivo Condensed at display size, phase indicator (20' / HT / 60' / FT). Each phase reveal: score counts up and new box-score rows fade in over ~400ms. This is the only place animation is choreographed.

**Buttons**: primary = `--club-1` fill with computed `--club-1-text`; secondary = transparent with `--line` border; destructive = `--negative` outline. Labels are verbs: "Make offer", "Submit team", "Continue".

**Status indicators**: injuries (`--negative` cross glyph), fatigue (`--warning` bar), morale (5-step arrows), form (last-5 W/D/L pips).

## 8. Motion

- Default: none. Screens switch instantly; management UIs should feel like tools.
- Allowed: 120ms ease on hover/selected states; the staged match reveal as specified above.
- `prefers-reduced-motion`: match reveal becomes instant per phase, everything else already qualifies.

## 9. Writing in the UI

- Name things by what the player controls: "Squad", "Transfers", "Scouting", not system terms.
- One verb per button, same verb through the flow ("Make offer" → "Offer sent").
- Errors state what happened and what to do: "Offer rejected - he wants more
  per week than you offered." No apologies, no vagueness.
- Empty states point at the action: "No scout reports yet. Assign a scout to a region to start receiving them."
- Numbers over adjectives wherever possible; this is a game about reading numbers.

## 10. Accessibility floor

- All text meets 4.5:1 contrast on its background (club colors go through the contrast guard).
- Every interactive element keyboard-reachable with a visible 2px `--club-1` focus ring.
- Color is never the only carrier of meaning (injuries also get a glyph, form pips also get letters on hover).
