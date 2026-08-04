# Rugby Manager - v1 Design Brief (revision 2)

Supersedes the original brief entirely. Where this document and the original disagree, this one wins.

## Overview

A single-player, browser-based rugby union management game. You create a manager character, take over an existing club in one of three European leagues, and play a single season through to its conclusion.

The design reference is **Rugby 25 with the playing mechanics removed** - all the club and squad management, none of the on-pitch control. The match model reference is **Legends Manager 26**: you set up your team, the match resolves, and you get a result, a box score, and a list of what happened. You never watch or intervene in a live match.

Real clubs and real players. Fixtures follow the real calendar for the chosen season, including the international windows. The engine is data-agnostic: clubs, players, competitions and fixtures are editable JSON, so real data is content rather than code.

**Season: 2025/26.** Chosen because the data is complete and settled - final tables, full squads, resolved transfers. Seasons are swappable data folders, so 24/25 or 26/27 can be added later without code changes.

## Core Loop

The game runs on a day-by-day clock advanced by a single button.

1. **Advance day.** Every day is simulated, including all other clubs' fixtures. The clock runs silently until it hits a halt condition.
2. **Halt conditions** (the rhythm of the game - anything not on this list passes without stopping): your own match day; a contract offer receiving a response; a scout report completing; one of your players getting injured; the start or end of an international window; a contract of yours entering its final months; season end.
3. **Between halts** you can always: change the training schedule, open negotiations with out-of-contract targets, assign scouts, review the squad and treatment room, and inspect the calendar.
4. **On match day** you pick a 23, designate a goal kicker and captain, and set four tactical instructions. Then you simulate.
5. **After the match** you get the score, the box score, and an ordered event list - tries, conversions, penalties, drop goals, cards, injuries, substitutions - with player names attached. Fitness drops, injuries land, the table updates.
6. **Season end** produces a summary with statistics, plus a final window to negotiate with your own players and staff whose contracts are expiring and haven't been renewed.

Your leverage over results comes from three places: who you recruit, who you pick, and which tactics you set against a given opponent.

## v1 Feature List

### Manager and setup
- Character creation: name, age, nationality, rugby background. Background affects only how the news feed writes about you.
- Choose any club in any of the five competitions.
- Playthrough begins two months before the season opens (pre-season): set training, negotiate contracts, assign scouts.

### Competitions
- **Leagues:** United Rugby Championship, Gallagher Premiership, Top 14.
- **Cups:** Investec Champions Cup, EPCR Challenge Cup.
- Real points systems per league (try bonuses, losing bonuses, tiebreakers) and real playoff/final formats, taken from published competition regulations.
- Cup pools and seeding use the real completed draw for the season. Subsequent seasons apply the same real-world draw rules.
- Calendar mirrors the real fixture list, including international windows.

### Squad and players
- Attributes on a **0-99 scale**. Six general (stamina, speed, strength, intelligence, defence, tackling) plus positional: forwards get scrummaging, lineout, carrying, breakdown; backs get passing, kicking, ball handling.
- **Overall rating is derived** from attributes, not stored separately.
- One position per player (with close variants grouped - open/blindside flanker, loosehead/tighthead prop). Position auto-assigned from attributes, always manually overridable.
- Player development driven by training, age curve, and playing time.

### Condition: two separate systems
- **Fitness** - long-term. Drops after each match based on match intensity, minutes played, and stamina. Low fitness degrades all attributes and drains energy faster in matches. Fully depleted means the player cannot start.
- **Energy** - in-match only. Depletes as the match progresses, degrading attributes as it runs down. Captain drains energy more slowly.

### Injuries
- Occur randomly during matches at a low rate. The mechanism of injury is deliberately unmodelled.
- **Every injury carries a duration in days.** A knock is a few days; a serious one is weeks or months.
- The player is unavailable for selection until recovered.
- Physiotherapist quality shortens recovery.
- A treatment room screen lists the injured and their return dates.

### Training
- Schedules set separately for **backs** and **forwards**, changeable at any time.
- Forwards drills: scrummaging, lineout, breakdown.
- Backs drills: passing, kicking, offensive.
- General drills: fitness (raises stamina, speed), tackling (defence, tackling), set pieces (strength, stamina, intelligence), theory (intelligence).
- Coach and fitness trainer quality affects gains.

### Staff
Four categories, each hireable and firable on contracts: **coaches** (training gains), **fitness trainers** (fitness recovery and conditioning), **physiotherapists** (injury recovery speed), **scouts** (report speed and accuracy).

### Recruitment - the core loop
- **No transfer fees. No mid-contract transfers.** Rugby's actual model: players become available when their contracts expire, and pre-contract agreements can be signed in advance.
- Scouts are assigned to leagues or regions and return reports on players approaching contract expiry, with accuracy improving over time.
- Negotiation terms: **wage, contract length, start date, response time.** The player goes away and responds after a delay.
- Wage demands scale with derived overall rating; the player's existing contract affects willingness to move.
- Your only constraint is club finances - no salary cap, no squad size limit.

### Match day
- Manual selection of the 23 in jersey order, with an auto-pick button as a starting point.
- Designate goal kicker and captain.
- **Four tactical axes, set per match:**
  - Attack: kicking / set pieces / pick and go / wide and fast
  - Defence: blitz / drift / choke tackling
  - Breakdown: jackal / counter-ruck / conservative
  - Gameplan: aggressive / passive / defensive
- **Tactics counter each other in a matchup matrix, not as flat bonuses.** No option is universally best; each is strong against some opposition choices and weak against others. See the starting matrix below.
- Outcomes always carry randomness. Tactics shift expected outcomes; they never determine them.

### International windows
- Players flagged with international eligibility are unavailable to their clubs during international windows, since clubs release them in the run-up to tournaments.
- Leagues continue playing through these windows, so squad depth genuinely matters here.

### News
- Simple weekly reports covering matches played.
- Tone flavoured by the manager's chosen background - an inexperienced coach losing gets written up differently to a decorated one.

### Season end
- Statistics summary: final tables, your season in numbers, league and cup outcomes.
- Final negotiation window for your own expiring players and staff.

## Explicitly Out of Scope (for now)

- Super Rugby, Major League Rugby (v2+)
- Managing a national team, Six Nations, Rugby World Cup (v2/v3)
- Multiple selectable seasons (data layer supports it; v1 ships one)
- Club star ratings for performance and facilities (schema fields retained, unwired)
- Salary cap and squad size limits
- Player morale (v2) - and with it, the promised-squad-position term in contracts, dropped from v1 negotiation until morale exists to give it teeth
- Board expectations, job security, getting sacked (v2)
- Press conferences
- Live/interactive matches: no clock to sit through, no in-match substitutions, no live energy display
- Positional plausibility logic for penalties
- Lineout caller and scrum leader roles (v5+)
- Leader attribute and captaincy effects beyond reduced energy drain
- Youth academy, regens, multi-season aging and retirement
- Multiplayer, multiple save slots, desktop packaging

## Tactics Matrix (starting point, expects tuning)

The principle: every option beats something and loses to something. Derived from rugby logic, not from a dataset - treat these as opening values to balance, not as truth.

**Attack vs Defence**

| Attack | Strong against | Weak against |
|---|---|---|
| Kicking | Blitz (space behind the rush), Choke (bodies committed to tackle) | Drift (backfield stays organised) |
| Set pieces | Choke (mauls resist held-up tackles), Drift | Blitz (disrupts strike plays off set piece) |
| Pick and go | Blitz, Drift (both are line defences, weak close to the ruck) | Choke |
| Wide and fast | Choke | Blitz (rush kills the overlap), Drift (shepherds play to touch) |

Wide-and-fast versus blitz is the historically real pairing worth getting right - creating overlaps against passive line defences is exactly what blitz defence was invented to stop.

**Breakdown**

| Option | Strong against | Cost |
|---|---|---|
| Jackal | Pick and go, set pieces (slow ball to contest) | Higher penalty and card risk |
| Counter-ruck | Pick and go | Commits forwards, thins the defensive line |
| Conservative | Wide and fast (more bodies in the line) | Concedes quick ruck ball |

**Gameplan** acts as a variance and discipline multiplier rather than a counter: **aggressive** widens the outcome spread both ways and raises penalty and card rates; **passive** is neutral; **defensive** narrows the spread and lowers scoring for both sides.

## Data Model Sketch

- **Competition** - id, type (league | cup), points system, tiebreakers, playoff format, cup pool and seeding rules
- **Season** - year, day-by-day calendar, international windows, participating competitions
- **Club** - id, name, league, finances (wage budget, available funds), colours, facilities and reputation fields (unwired in v1), staff ids
- **Player** - id, name, age, nationality, position, 10 attributes (0-99), potential, fitness, injury state, internationalEligibility, contract id, club id
- **DerivedRating** - computed from attributes, never stored
- **Staff** - id, name, category (coach | fitnessTrainer | physio | scout), quality, contract id
- **Contract** - subject id (player or staff), club id, wage, start date, end date
- **NegotiationOffer** - target, wage, length, start date, offered date, response due date, status
- **ScoutAssignment / ScoutReport** - scout, target scope, accuracy level, revealed attribute ranges, expiring-contract targets surfaced
- **Fixture** - competition, round, real date, home/away club ids, result id
- **TacticSet** - attack, defence, breakdown, gameplan
- **MatchResult** - final score, box score derived from events, per-player ratings and minutes, fitness deltas, injuries generated
- **MatchEvent** - ordered discriminated union: try, conversion, penalty goal, drop goal, yellow card, red card, injury, substitution, half time, full time
- **Injury** - player id, days remaining, severity
- **NewsItem** - date, type, text, generated with manager-background flavour
- **Manager** - name, age, nationality, background, club id
- **SaveGame** - single slot, versioned, embeds mutable career state

The match engine keeps generating an ordered event log with the box score derived from it. That stays correct under this design and is what makes the post-match event list possible.
