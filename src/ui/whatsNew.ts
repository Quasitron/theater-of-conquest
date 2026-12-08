/**
 * What's New: the player-facing highlights of recent versions, newest first. Add an entry here in the same commit that
 * bumps the version (see docs/versions.md for the full technical list). Pictures live in public/art/whatsnew/.
 */
export interface WhatsNewEntry {
  /** Stable id, also what "seen" is remembered by. */
  id: string;
  /** The version the feature arrived in (the first one, for a feature that grew over several). */
  version: string;
  date: string;
  title: string;
  text: string[];
  /** Picture under /art/whatsnew/ and what it shows. */
  image?: { src: string; alt: string };
}

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: 'sub-strike-escape',
    version: '0.9.188',
    date: '2026-12-08',
    title: 'Submarines slip away more carefully',
    text: ['After a torpedo strike, a submarine now checks every square it can slip to and avoids those an enemy city, ship or aircraft can see.', 'If staying where it is is safer than anywhere beside it, it stays.'],
  },
  {
    id: 'check-for-updates',
    version: '0.9.187',
    date: '2026-12-05',
    title: 'Check for updates',
    text: ['Settings now shows your version with a Check for updates button.', 'If there is a newer one, it downloads and a Reload bar appears. Your game is saved before it reloads.'],
  },
  {
    id: 'east-asia-balance',
    version: '0.9.186',
    date: '2026-12-05',
    title: 'East Asia rebalanced',
    text: ['East Asia now has seven evenly matched homes: North China, South China, West China, Japan, Korea, Russia and Mongolia.', 'Each reaches about 18 or more cities on foot ahead of its rivals within 30 turns. Taiwan is now a neutral prize. Games already saved keep their old map.'],
  },
  {
    id: 'ipad-saving',
    version: '0.9.185',
    date: '2026-12-05',
    title: 'Saving and Export on iPad',
    text: ['If the browser\'s database cannot be opened, games are now saved in a second place instead, and loaded from there.', 'In the iPhone and iPad web app, Export opens the share sheet, so you can choose Save to Files.'],
  },
  {
    id: 'seat-colours',
    version: '0.9.184',
    date: '2026-12-04',
    title: 'Choose your colour',
    text: ['The New Game screen now has a Colour list for each player. Picking a colour someone else has swaps the two, so no two players share one.', 'Saving is also sturdier: if the browser fails to write a save, it tries again, and if it still cannot, the message reminds you to use Export.'],
  },
  {
    id: 'ai-sea-control',
    version: '0.9.183',
    date: '2026-12-04',
    title: 'Computer fleets leave home',
    text: ['Computer warships and submarines no longer stay on patrol in their own waters for ever: all but a home guard set out for enemy seas.', 'A Hard computer first hunts down enemy warships near the enemy coast or its transports, in a force large enough to meet them, and builds more warships when armies pile up waiting for a ride.'],
  },
  {
    id: 'team-win-music',
    version: '0.9.182',
    date: '2026-12-04',
    title: 'Fixed: team victories sound like victories',
    text: ['Winning as part of a team could play the defeat music. Everyone on the winning team now hears the victory trumpets.'],
  },
  {
    id: 'carrier-patrol-freeze',
    version: '0.9.181',
    date: '2026-12-04',
    title: 'Fixed: End Turn could freeze',
    text: ['The game could stop responding when a carrier sailed onto the far end of a patrol flown from it. The aircraft now waits aboard until the carrier moves on.'],
  },
  {
    id: 'ai-transport-evasion',
    version: '0.9.180',
    date: '2026-12-04',
    title: 'The computer looks after its transports',
    text: ['A Hard computer now backs its transports away from warships it has sighted, gives them a wider berth, waits in port when the way is blocked, and calls escorts to a threatened transport.', 'Computer armies on Normal and Hard also go ashore as soon as their transport reaches an enemy city.'],
  },
  {
    id: 'unit-heading',
    version: '0.9.179',
    date: '2026-12-03',
    title: 'See which way they are heading',
    text: ['Unit pictures now face the way they last moved, east or west, for your allies and for enemies you sight as well as for your own units, and they stay that way after reloading.', 'A unit that goes straight north or south keeps facing as before. In a saved game, units face east until they next move.'],
  },
  {
    id: 'ai-port-queues',
    version: '0.9.178',
    date: '2026-12-03',
    title: 'Computer armies stop piling into one port',
    text: ['Computer players no longer send every spare army to the same port. About a dozen wait at a port, the rest spread to others, and transports favour the longest queues.', 'While a large surplus waits for ships, their cities stop building more armies. A pile built up in a saved game takes a long while to drain.', 'An Airbase no longer shows Sentry or any other state: like a city, it is just there.'],
  },
  {
    id: 'ally-click-info',
    version: '0.9.177',
    date: '2026-12-03',
    title: 'A look at your allies',
    text: ['Click a teammate\'s unit to see what it is, where it is, everything standing on that square, and what its transports are carrying. A frame on the map marks the one you clicked.', 'Allied stacks now show a count badge on the map. With a unit of yours selected, the click is still an order wherever that unit can go; press Esc first to look instead.'],
  },
  {
    id: 'sunk-sub-ghost',
    version: '0.9.176',
    date: '2026-12-03',
    title: 'Sunk submarines stay sunk',
    text: ['Fixed: a submarine sunk by a Bomber or another unit that cannot see submarines left a ghost on the map for a few turns, and nothing could move through it. A unit you destroy is now cleared at once.', 'With Stackable units, a unit that survives your blast is now shown, so you know something is still there. The log also names its kind and owner.'],
  },
  {
    id: 'pacific-balanced',
    version: '0.9.175',
    date: '2026-12-03',
    title: 'The Pacific, rebalanced',
    text: ['The Pacific is now a four-player theater: Japan, China, the East Indies and Australia. Each starts with about a dozen cities it can take on foot before its first transport is built.', 'The Philippines, Borneo, New Guinea, New Zealand and the islands are neutral prizes for the fleets, and the Taiwan Strait is open water. Pacific games already saved keep their old map.', 'Fixed: computer armies could sit in an inland city waiting for a ship that would never come. They now march or explore.'],
  },
  {
    id: 'computer-overseas',
    version: '0.9.174',
    date: '2026-12-02',
    title: 'Computer players go on the offensive',
    text: ['Normal and Hard computer players, teammates included, now carry the war overseas: armies with a long or crowded walk wait in port, and transports come to fetch them.', 'Spare warships sail to enemy coasts, or go looking for them, while a guard stays home. Hard gathers them into task forces and runs down invaders near its cities and its allies\'.', 'Computer armies also favour enemy cities close to a teammate\'s.', 'Fixed: Hard transports could wait in port for ever for an escort that never came. They now build more transports when long queues wait.'],
  },
  {
    id: 'wait-for-pickup',
    version: '0.9.173',
    date: '2026-12-01',
    title: 'Wait for Pickup',
    text: ['New order Wait for Pickup (key B): the unit sleeps without asking for orders until a ship, plane or APC takes it along, and wakes when an enemy comes near. Routes can put arriving units on it too.', 'Sentry is now always a garrison: carriers never take a sentried unit, so the house rule Sentried armies stay as garrison is gone.', 'Older games convert when you load them: routes set to Sentry on arrival, and units sentried in a city or beside an Airbase, become Wait for Pickup, so nothing changes in how they were picked up.'],
  },
  {
    id: 'board-needs-a-move',
    version: '0.9.172',
    date: '2026-12-01',
    title: 'Boarding needs a move',
    text: ['A unit needs a move left to board a ship, APC, Air Transport or carrier, by Load or when the carrier leaves. One that has already moved waits for the next turn.', 'Boarding at an Airbase no longer uses the unit\'s move, so whatever is aboard can always get out.'],
  },
  {
    id: 'air-transport-armor-goto',
    version: '0.9.171',
    date: '2026-12-01',
    title: 'Air Transports take Armor on a Go-to',
    text: ['An Air Transport sent to a city or one of your Airbases now takes a waiting Armor first, then Armies and Spies, the same as on an air route.'],
  },
  {
    id: 'airbase-routes',
    version: '0.9.170',
    date: '2026-11-30',
    title: 'Airbase routes',
    text: ['An Airbase can now send arriving units on by itself: open Airbase routes in its panel and pick unit types and a destination, a city or another of your Airbases.', 'Units that walk in, land there or are set down by an air route follow it.'],
  },
  {
    id: 'airbase-square',
    version: '0.9.169',
    date: '2026-11-30',
    title: 'Clearer Airbases',
    text: ['An Air Transport now picks up units standing on the Airbase\'s own square, not only beside it.', 'An air route to an Airbase puts its units on the base\'s square while there is room, ready for the next route.', 'On the map an Airbase shows the units sharing it at the top right and its aircraft on a blue plane badge at the top left. The panel lists the aircraft parked there.'],
  },
  {
    id: 'unit-location',
    version: '0.9.168',
    date: '2026-11-28',
    title: 'Where a unit is',
    text: ['Under a unit\'s orders the panel now shows its location: the city or terrain (or sea), the coordinates, and what it is aboard.'],
  },
  {
    id: 'ferry-queue',
    version: '0.9.167',
    date: '2026-11-27',
    title: 'Ferries wait their turn',
    text: ['A ferry whose drop square is full of your own side\'s units now sails up beside it and waits for room, instead of stopping.', 'If an enemy is on the drop square, the game now says so.'],
  },
  {
    id: 'airbase-stack',
    version: '0.9.166',
    date: '2026-11-27',
    title: 'A full stack at an Airbase',
    text: ['With Stackable units on, 4 land units can now share an Airbase\'s square, beside the 8 aircraft it holds. After that the square is full.', 'A square takes only one Airbase.'],
  },
  {
    id: 'crash-explosion',
    version: '0.9.165',
    date: '2026-11-27',
    title: 'Crashing aircraft explode',
    text: ['An aircraft that runs out of fuel and crashes now plays the explosion sound.'],
  },
  {
    id: 'allied-city-routes',
    version: '0.9.164',
    date: '2026-11-26',
    title: 'Routes and ferries through allied cities',
    text: ['In a team game your city routes may now end at an ally\'s city, and your ferry and air routes may pick up there.', 'Your carriers can also load your own units in an ally\'s city.'],
  },
  {
    id: 'airbase-needs-move',
    version: '0.9.163',
    date: '2026-11-26',
    title: 'Building an Airbase takes a move',
    text: ['An Army or Armor now needs a move left to turn into an Airbase. One that has already used its turn can build on the next.'],
  },
  {
    id: 'north-atlantic-even',
    version: '0.9.162',
    date: '2026-11-26',
    title: 'The North Atlantic: even sides',
    text: ['The North Atlantic map now has 46 cities in the west, 46 in the east and 7 in the middle (Greenland, Iceland and the Faroes), for fair left-against-right team games. Newfoundland joins as a third western starting country. Games already under way keep their old map.'],
  },
  {
    id: 'air-transport-build-time',
    version: '0.9.161',
    date: '2026-11-26',
    title: 'Air Transports take longer to build',
    text: ['An Air Transport now takes 22 turns to build, then 18 for each one after (was 16 and 14).'],
  },
  {
    id: 'air-transport',
    version: '0.9.160',
    date: '2026-11-25',
    title: 'The Air Transport',
    text: [
      'A new unit with the Advanced units rule: the Air Transport flies Armies and Spies (4 spaces, with at most one Armor or empty APC) between your cities and Airbases, and parachutes troops onto land beside it. It cannot attack and is easy prey for Fighters.',
      'It has air routes of its own (the Ferry Route button, orange on the map). A route to a city or Airbase takes one waiting Armor along by itself; a route to open land is an airdrop for troops.',
    ],
    image: { src: 'air-transport.webp', alt: 'The Air Transport card' },
  },
  {
    id: 'hunt-order',
    version: '0.9.159',
    date: '2026-11-25',
    title: 'New order: Hunt',
    text: ['Tell an Army, Armor or warship to Hunt (W) and it heads for the nearest known enemy, or for enemy and neutral cities if it can take them, and explores when nothing is known. It stops beside its quarry and asks you what to do.', 'Build Airbase is now on A instead of B.'],
  },
  {
    id: 'patrol-skip-blocked',
    version: '0.9.158',
    date: '2026-11-25',
    title: 'Patrols skip blocked waypoints',
    text: ['An aircraft patrol now passes over a waypoint it cannot fly to, such as one with an enemy on it, and carries on. If none can be reached it says the path is blocked, instead of claiming to be low on fuel.'],
  },
  {
    id: 'quit-save-prompt',
    version: '0.9.157',
    date: '2026-11-24',
    title: 'Quit asks to save',
    text: ['If you made moves since the game was last saved, Quit now asks whether to save first (Save and quit, Quit without saving, or Cancel). The automatic save at each turn change counts as saved.'],
  },
  {
    id: 'front-first-orders',
    version: '0.9.156',
    date: '2026-11-24',
    title: 'Standing orders run front first',
    text: ['At the start of your turn, units on Go-to, Explore or Patrol now move in order from the one closest to a known enemy backward, so the front of a column clears the way and fewer units get stuck behind full stacks.'],
  },
  {
    id: 'front-first',
    version: '0.9.155',
    date: '2026-11-24',
    title: 'Front units move first',
    text: ['Next unit now starts with the units closest to a known enemy (or enemy or neutral city) and works back, so the front of a column moves before the units behind it and full stacks stop blocking the rest.'],
  },
  {
    id: 'replay-cap',
    version: '0.9.154',
    date: '2026-11-24',
    title: 'Choose how many fights are replayed',
    text: ['Settings has a new "Combat Replay Limit" choice: 6, 12, 25, 50 or All. It stays at 12 unless you change it; fights beyond it are still in the Combat report.'],
  },
  {
    id: 'land-sidestep',
    version: '0.9.153',
    date: '2026-11-22',
    title: 'Explorers go round blocked stacks',
    text: ['A land unit on Explore that finds a full friendly stack in its way now picks another unexplored spot it can reach around it, instead of waiting behind the stack.'],
  },
  {
    id: 'group-filters',
    version: '0.9.152',
    date: '2026-11-22',
    title: 'Leave units out of a group order',
    text: ['The Group dialog now has two checkboxes: leave out sentried units, and leave out units in cities. The order buttons show how many units will get each order, and your choice is remembered.'],
  },
  {
    id: 'unload-highlight',
    version: '0.9.151',
    date: '2026-11-22',
    title: 'Landing squares lit up',
    text: ['When you choose where to unload, the squares the troops can land on are now lit up in green, so it is obvious what to click.'],
  },
  {
    id: 'air-free-square',
    version: '0.9.150',
    date: '2026-11-22',
    title: 'Fighters find a free square',
    text: ['A fighter or bomber flying to a target no longer gets stuck on a crowded square when it has just one move left: it steps to a free square beside it that keeps it on course.'],
  },
  {
    id: 'unload-pick-square',
    version: '0.9.149',
    date: '2026-11-22',
    title: 'Choose where to unload',
    text: ['When an APC or a transport at sea has more than one free land square beside it, Unload now asks you to click the square the troops should land on, instead of always using the first one.'],
  },
  {
    id: 'escort-click',
    version: '0.9.148',
    date: '2026-11-22',
    title: 'Escort clicks that explain themselves',
    text: ['Clicking a stack of transports to escort now picks one that has no escort yet, and if the transport is already escorted the top bar says so instead of staying silent.'],
  },
  {
    id: 'stack-moves-left',
    version: '0.9.147',
    date: '2026-11-22',
    title: 'Moves left in the stack list',
    text: ['When several units share a square, the "On this square" list now shows each unit\'s moves left in brackets after its orders, so you can see which ones still have moves without selecting them.'],
  },
  {
    id: 'coffee-jar',
    version: '0.9.146',
    date: '2026-11-22',
    title: 'Buy us a coffee',
    text: ['The main menu now has a Buy us a coffee button. The game will always be free: if you would like to chip in, leave a few coins in the coffee jar.'],
  },
  {
    id: 'follow-us',
    version: '0.9.145',
    date: '2026-11-22',
    title: 'Follow us on Facebook',
    text: ['The main menu now has a Follow us on Facebook button at the bottom left, for news about the game, feedback and ideas.'],
  },
  {
    id: 'stack-count-over-name',
    version: '0.9.144',
    date: '2026-11-22',
    title: 'Stack count over city names',
    text: ['When a city name runs across the stack you are working on, its count now shows on top of the name. Other counts stay under the names.'],
  },
  {
    id: 'fast-forward',
    version: '0.9.143',
    date: '2026-11-22',
    title: 'Skip the quiet opening, and Advance Time',
    text: [
      'After you set production and end turn 1, the game now ends turns for you until something happens: your first unit is built (or a teammate\'s), an enemy comes into sight, or a fight breaks out. Press Esc or Stop to take over at any time. You can switch this off with "Skip the quiet opening turns" on New Game.',
      'The new Advance Time button next to End Turn does the same whenever none of your units needs orders.',
    ],
  },
  {
    id: 'team-play',
    version: '0.9.142',
    date: '2026-11-22',
    title: 'Team play and random teams',
    text: [
      'New Game now has a Team play option for 3 or more players. Choose how many teams, then give each player Alone, Random or a team number.',
      'Random players are dealt to the smallest teams so they stay even, and human players are spread across teams. Tick "Show random teams before the game starts" to see the draw on the form (with a Reshuffle button), or leave it off to be surprised.',
      'The New Game heading now stays at the top of the screen with a Back button, so you can leave without scrolling to the bottom.',
    ],
  },
  {
    id: 'sub-strike-slip',
    version: '0.9.140',
    date: '2026-11-20',
    title: 'See the sub slip away',
    text: ['After a submarine strike you now see the sub glide to the square it slipped to, and the view holds a moment so you can follow it. The sub fires from where it was, and the selection frame waits for it at its new square.'],
  },
  {
    id: 'orders-city-names',
    version: '0.9.139',
    date: '2026-11-20',
    title: 'Orders name the city',
    text: ['A unit going to a city now shows "Go-to Darnah" instead of coordinates, and patrols name their cities too.'],
  },
  {
    id: 'sub-strike-slower',
    version: '0.9.138',
    date: '2026-11-20',
    title: 'Sub strikes play slower',
    text: ['A submarine strike now plays out more slowly and the view holds a little longer before the next unit comes up, so you can see what happened.'],
  },
  {
    id: 'sub-strike-promotion',
    version: '0.9.137',
    date: '2026-11-20',
    title: 'Subs earn rank from strikes',
    text: ['A submarine whose torpedo salvo hits (even if the target survives and the sub slips away) now earns a win towards promotion, when promotions are on.'],
  },
  {
    id: 'update-check-15',
    version: '0.9.136',
    date: '2026-11-20',
    title: 'Faster update checks',
    text: ['A game left running now checks for a new version every 15 minutes, so the "new version is ready" bar shows up sooner.'],
  },
  {
    id: 'replay-back',
    version: '0.9.135',
    date: '2026-11-20',
    title: 'Step back through battles',
    text: ['During the battle replay at the start of your turn, Back goes to the previous battle and Replay plays the current one again. If you used Back, the replay waits at the last battle until you press Done.'],
  },
  {
    id: 'reload-saves',
    version: '0.9.134',
    date: '2026-11-20',
    title: 'Reload saves your game first',
    text: ['When a new version is ready, the Reload button now saves your game in progress before reloading, so nothing you did this turn is lost.'],
  },
  {
    id: 'load-full-transport',
    version: '0.9.133',
    date: '2026-11-20',
    title: 'No Load on a full transport',
    text: ['Load (L) is no longer offered to a transport or APC with no room left, and the load list shows only units that still fit.'],
  },
  {
    id: 'ai-no-lake-ships',
    version: '0.9.132',
    date: '2026-11-20',
    title: 'Computer stops building ships on lakes',
    text: ['A computer player no longer builds ships in a city whose only water is a small lake, where they could never go anywhere.'],
  },
  {
    id: 'resume-patrol-blink',
    version: '0.9.131',
    date: '2026-11-20',
    title: 'Resume Patrol blinks',
    text: ['The Resume Patrol button in the top bar now flashes like End Turn does, so an interrupted patrol is hard to miss.'],
  },
  {
    id: 'report-fight-icons',
    version: '0.9.130',
    date: '2026-11-20',
    title: 'Pictures in the Combat report',
    text: ['Each line of the Combat report now starts with the two units that fought: the attacker\'s picture, an arrow, and the defender\'s, each in its owner\'s colour. The unit that was lost is crossed out, and a city that was taken carries a flag, so the report reads at a glance.'],
  },
  {
    id: 'move-glide',
    version: '0.9.128',
    date: '2026-11-20',
    title: 'See where a unit went',
    text: ['After an order that sends a unit off (Explore, Move To, Patrol, Go Home), the unit now glides along the squares it went through, leaving a dotted trail, before the next unit comes up. You can see whether it went and which way without scrolling back. Single steps you take by hand are not animated.'],
  },
  {
    id: 'stack-under-rank',
    version: '0.9.126',
    date: '2026-11-19',
    title: 'Selected stack unit shows its own rank',
    text: ['In a stack, the faded units under the one you have selected no longer show rank chevrons, so the chevrons you see are the selected unit\'s own.'],
  },
  {
    id: 'patrol-from-ally-city',
    version: '0.9.124',
    date: '2026-11-19',
    title: 'Patrols from an ally\'s city',
    text: ['Bombers and fighters can now patrol from (or to) a teammate\'s city. It counts as a base for refuelling, as it already did for Go Home and Sentry. Before, the game said "patrol must start or end at a city or carrier" unless the city was your own.'],
  },
  {
    id: 'capture-lists-losses',
    version: '0.9.123',
    date: '2026-11-19',
    title: 'Captured cities list what was lost',
    text: ['When you capture a city, the log now names each enemy unit that was inside and went down with it (for example "Computer\'s Army was lost when its city fell"), so you can see what the capture cost them.'],
  },
  {
    id: 'stack-count-allies',
    version: '0.9.122',
    date: '2026-11-19',
    title: 'Stack counts include allies',
    text: ['A stack\'s number badge now counts allied units on the square too, since they use up places in the limit of 4 (an allied unit could hide under your stack and make it look as if there was room). Pointing at a full stack now says "stack full" instead of "No known path".'],
  },
  {
    id: 'patrol-circuits',
    version: '0.9.121',
    date: '2026-11-19',
    title: 'Patrols with waypoints',
    text: ['A patrol that is interrupted (an enemy comes near, the way is blocked, or fuel runs low) is no longer lost: the top bar says "patrol stopped (enemy sighted)" with a Resume Patrol button (also K, and in the unit panel) that picks it up again.','Press P, then click each waypoint in turn (a triangle, a stretch of coast), then click the start (the city, carrier or square the unit stands on) or press Done. The unit visits the waypoints in order, returns to the start and goes round again; for out and back, click the far square and then the start. The route you are drawing and other patrols show as dashed lines. Aircraft can do this too: they must start at a city or carrier, and a waypoint is refused when the whole route back to the base would not fit in their fuel.'],
  },
  {
    id: 'news-shows-version',
    version: '0.9.120',
    date: '2026-11-19',
    title: 'Version shown in What\'s New',
    text: ['The What\'s New window now says which version you are running, right under its title.'],
  },
  {
    id: 'fight-rank-badges',
    version: '0.9.119',
    date: '2026-11-19',
    title: 'Rank badges in fights',
    text: ['Units in an attack replay now show their rank chevrons while they fight, and a unit promoted in the fight gets its new chevron just as the promotion chime plays, instead of only after the battle.'],
  },
  {
    id: 'quit-button',
    version: '0.9.118',
    date: '2026-11-19',
    title: 'Quit button',
    text: ['The title menu has a Quit button when the game is installed as an app. In a browser tab it is hidden, since a page cannot close its own tab.'],
  },
  {
    id: 'aircraft-shared-square',
    version: '0.9.117',
    date: '2026-11-19',
    title: 'No more stuck End Turn from stacked aircraft',
    text: ['If an aircraft flies over another unit and stops on its square, you now have to move it on before you can go to the next unit (Next, Standby, Hold and Sentry are held back with a reminder). This stops End Turn from being refused at the end because a plane was left sitting on top of another.'],
  },
  {
    id: 'unload-stack',
    version: '0.9.116',
    date: '2026-11-19',
    title: 'Landings land as a stack',
    text: ['With the stacking rule on, unloading a transport (and a ferry dropping its cargo) now puts the units ashore together on one square, up to 4, so the weaker ones are covered. Spread them out afterwards if you prefer.'],
  },
  {
    id: 'ferry-waitfull-fix',
    version: '0.9.114',
    date: '2026-11-19',
    title: 'Ferry fix: no endless waiting for a full load',
    text: ['A ferry set to Wait until full could sit at its pickup city for ever when the units there could not fill its last space (for example, one space left and only Armor, which needs two). It now sails with what fits, and a ferry with just one space free (5 of 6) counts as full instead of waiting for one more Army or Spy. Its orders also say what it is waiting for: cargo, or a full load.'],
  },
  {
    id: 'replay-attacker-cue',
    version: '0.9.110',
    date: '2026-11-19',
    title: 'Replays show who is attacking',
    text: ['In a battle replay the attacker now has a pulsing orange ring and an arrow pointing at its target, and the shots come from its side, so you can tell attacker from defender at a glance. Replays are also a little quicker than before: the shots phase is shorter and the pauses between fights are shorter at every pace.'],
  },
  {
    id: 'ferry-no-reload',
    version: '0.9.109',
    date: '2026-11-18',
    title: 'Ferry fix: no re-loading at the drop city',
    text: ['When a ferry route\'s drop square is a city, the transport used to pick the units it had just landed back up as it left, and carry them back to the pickup. It now sails back empty.'],
  },
  {
    id: 'ai-shore-bombardment',
    version: '0.9.106',
    date: '2026-11-18',
    title: 'Computer warships shell your coast',
    text: [
      'Computer Cruisers and Battleships now fire on your land units standing on the shore, and sail toward ones they saw recently. Expect to lose a few units on the beach if you leave them exposed.',
      'They are careful about it: a ship shells only when it expects to come away nearly unhurt, and holds fire when it is badly damaged or a stronger enemy warship is close by. They also shell a city only when one of their own or a teammate\'s units is near enough to attack it afterwards.',
    ],
  },
  {
    id: 'city-crippled-badge',
    version: '0.9.105',
    date: '2026-11-18',
    title: 'Wounded units in a city show their damage cross',
    text: ['A crippled unit in one of your cities now shows its red cross when it blinks for orders, as it does on open ground.'],
  },
  {
    id: 'stack-under-badges',
    version: '0.9.104',
    date: '2026-11-18',
    title: 'No misleading damage marks in a stack',
    text: ['When you are giving orders to a unit in a stack, the red damage cross and low-fuel mark of the faded units underneath are hidden, so they no longer look like the active unit\'s.'],
  },
  {
    id: 'gohome-allies',
    version: '0.9.103',
    date: '2026-11-18',
    title: 'Go Home also finds your teammates\' cities',
    text: ['Go Home (and Repair) now heads for the nearest city of yours or a teammate\'s, so a bomber or ship that is only near allied cities can still use it. A unit already standing in an allied city counts as home.'],
  },
  {
    id: 'stack-under-fade',
    version: '0.9.101',
    date: '2026-11-18',
    title: 'Easier to see which unit in a stack has the orders',
    text: ['When the unit you are giving orders to shares a square with others, the other units on that square are now drawn much fainter, so the blinking unit stands out on the map.'],
  },
  {
    id: 'replay-double-fight',
    version: '0.9.100',
    date: '2026-11-18',
    title: 'Replay: a unit that fights twice no longer appears early',
    text: ['A unit that wins one fight and attacks again was drawn on its second battle square before its first fight played, for instance already standing on your unit\'s square. It now stays where it started until its first fight plays.'],
  },
  {
    id: 'enemy-stacks',
    version: '0.9.99',
    date: '2026-11-18',
    title: 'See how big an enemy stack is',
    text: ['Enemy stacks now show a count badge on the map, just like your own. Click one and the side panel lists every unit on the square (click any to inspect it), and the attack odds say "stack of N".'],
  },
  {
    id: 'replay-chronology',
    version: '0.9.98',
    date: '2026-11-18',
    title: 'Battle replays no longer spoil the result',
    text: ["During the start-of-turn replay, a city that is about to be taken keeps its old owner's colour until its fight plays, then changes hands."],
  },
  {
    id: 'apc-rename',
    version: '0.9.97',
    date: '2026-11-18',
    title: 'The Troop Transport is now the APC',
    text: ['The new land carrier is renamed the APC (Armored Personnel Carrier), so it cannot be mistaken for the ship Transport. Nothing else about it changed, and saved games are unaffected.'],
  },
  {
    id: 'news-close-top',
    version: '0.9.96',
    date: '2026-11-18',
    title: 'Close What\'s New from the top',
    text: ['This page now has its Close button at the top, and it stays in view while you scroll.'],
  },
  {
    id: 'ai-airbases',
    version: '0.9.95',
    date: '2026-11-18',
    title: 'Smarter Airbases for the computer',
    text: ['Computer players on Hard now build Airbases out in remote country, where they bring an enemy city into Bomber range, instead of beside their own cities where they only drew fire.'],
  },
  {
    id: 'troop-transport',
    version: '0.9.94',
    date: '2026-11-18',
    title: 'The APC (Armored Personnel Carrier)',
    text: [
      'A new unit with the Advanced units rule, the Armored Personnel Carrier (APC): a tracked carrier for four Armies or Spies (not Armor). It moves like Armor, with the same terrain limits, and loads and unloads on any land square: walk an Army onto it, or use Load. It can run routes over land, too.',
      'It cannot attack and is easy prey: Armor kills it almost at will, an Army has an even fight with it, and it can hide in a forest. If it is destroyed, everyone aboard dies with it.',
    ],
    image: { src: 'apc.png', alt: 'The APC card' },
  },
  {
    id: 'square-units',
    version: '0.9.93',
    date: '2026-11-18',
    title: 'Units on this square',
    text: ['When a square holds more than one unit, the side panel now lists them all under the selected unit, with their orders. Click one of yours to select it. Teammates\' units on the square are listed too.'],
  },
  {
    id: 'friendly-squares',
    version: '0.9.92',
    date: '2026-11-17',
    title: 'Go to friendly stacks and cities',
    text: ['Click a stack of your own or a teammate\'s units with a unit selected and it now goes there, when there is room, instead of just selecting. Allied units in a city no longer block paths into it, and a ferry route can drop at a teammate\'s city.'],
  },
  {
    id: 'ally-stacking',
    version: '0.9.91',
    date: '2026-11-17',
    title: 'Stack with your allies',
    text: ['With Stackable units on, you can now move onto a teammate\'s stack, and they can join yours. The square keeps one limit (4 land, 3 sea) whoever the units belong to. Each player still orders only their own units. An enemy attack on a mixed stack fights the best defender of either side, and splash damage can hit any of them.'],
  },
  {
    id: 'explore-neutral-cities',
    version: '0.9.90',
    date: '2026-11-17',
    title: 'Explorers go for neutral cities',
    text: ['An Army or Armor on Explore now heads for a neutral city it knows about when that is nearer than the unexplored edge, and stops beside it so you can decide whether to attack. If you tell it to carry on, it leaves that city alone.'],
  },
  {
    id: 'stack-splash',
    version: '0.9.89',
    date: '2026-11-17',
    title: 'Bigger land stacks, and splash damage',
    text: [
      'With the Stackable units house rule on, up to 4 land units can now share a square (ships still 3).',
      'The risk: when a Bomber or a ship beats a stack\'s best defender, the blast may hurt the rest of the stack. Each other unit has an even chance of taking one hit, so some are damaged and some are spared. A unit on its last hit is destroyed.',
    ],
  },
  {
    id: 'route-arrival-shown',
    version: '0.9.88',
    date: '2026-11-17',
    title: 'Routes show what units do on arrival',
    text: ['The list of a city\'s routes now ends with the arrival order, for example "Army, Armor → Tangier (Explore)".'],
  },
  {
    id: 'elimination-count',
    version: '0.9.86',
    date: '2026-11-17',
    title: 'Opponent count ignores teammates',
    text: ['The "Empire falls" newspaper now counts only real opponents, and mentions how many teammates you still have.'],
  },
  {
    id: 'then-build-follows',
    version: '0.9.85',
    date: '2026-11-16',
    title: '"Then build" follows your choice',
    text: ['On the production screen, the "Then build" menu now updates to the unit you have highlighted, instead of staying on the one the city was building.'],
  },
  {
    id: 'hold-saved',
    version: '0.9.84',
    date: '2026-11-16',
    title: 'Hold and Standby survive a reload',
    text: ['Units you put on Hold Position or Standby are remembered when you save and load the game in the middle of a turn, so they no longer ask for orders again.'],
  },
  {
    id: 'whats-new',
    version: '0.9.83',
    date: '2026-11-16',
    title: "What's New",
    text: ['This page. The latest features are listed here, newest first, with pictures where they help. A dot on the button means there is something you have not seen yet. It is on the title screen and in the game, next to Manual.'],
  },
  {
    id: 'unload-route',
    version: '0.9.82',
    date: '2026-11-15',
    title: 'Unloaded units follow city routes',
    text: [
      'Units you unload from a transport in one of your cities (by hand, or from a ferry route) now take that city\'s production route, just like units that are built or walk in.',
    ],
  },
  {
    id: 'war-torn-display',
    version: '0.9.80',
    date: '2026-11-15',
    title: 'War-torn cities: clearer numbers',
    text: [
      'A war-torn city now says how fast it builds as a percent of full capacity, and how many turns until it is back to full. The city screen shows a bar for it.',
    ],
    image: { src: 'war-torn.png', alt: 'City screen showing a war-torn city building at 57% of full speed with a recovery bar' },
  },
  {
    id: 'ferry-dialog',
    version: '0.9.79',
    date: '2026-11-15',
    title: 'The Ferry Route dialog',
    text: [
      'Existing Routes is a table: tick Wait until full, Join or Remove this carrier, or Change Route for everyone on it. Click "N carriers" to see who is on a route and take any of them off. Nothing changes until Save and Close; Cancel drops your edits.',
      'While you pick the pickup city and drop square, a blue banner reminds you this is a route, not a move order. The drop square must be a sea tile (or one of your cities).',
    ],
    image: { src: 'ferry-dialog.png', alt: 'The Ferry Route dialog with a table of existing routes' },
  },
  {
    id: 'ferry-routes',
    version: '0.9.75',
    date: '2026-11-15',
    title: 'Ferry routes',
    text: [
      'A Transport (any carrier except a Carrier) can run a standing route: go to a pickup city, take on cargo, sail to a drop square, put everything ashore and come back, again and again. Routes are shared, so several ships can run the same one. Press F, or use Ferry Route on the unit.',
      'Turn on the Routes map to see them: blue dashed lines with arrows, grey when paused (an enemy came near; press Y to resume).',
    ],
    image: { src: 'ferry-route.png', alt: 'A dashed ferry route drawn across the sea between two cities' },
  },
  {
    id: 'stacking',
    version: '0.9.74',
    date: '2026-11-15',
    title: 'House rule: Stackable units',
    text: [
      'Off by default. Up to 3 of your land or sea units may share a square outside a city, to clear traffic jams. An attack on a stack fights its best defender, one unit at a time, so a stack can still be wiped out. Click a stack repeatedly to cycle through its units.',
    ],
  },
  {
    id: 'end-turn-spinner',
    version: '0.9.73',
    date: '2026-11-15',
    title: 'End Turn feedback',
    text: ['Pressing End Turn now shows a spinner and "Computer players are moving…" while the other players\' turns are worked out.'],
  },
  {
    id: 'replay-priority',
    version: '0.9.72',
    date: '2026-11-15',
    title: 'Your own battles replay first',
    text: ['When there are more fights to replay than fit at the start of your turn, the ones against you come first, then your teammates\', then everyone else\'s.'],
  },
];

/** Entries shown before "Older changes". */
export const WHATS_NEW_RECENT = 5;

const SEEN_KEY = 'toc.whatsNewSeen';

/** The newest entry's id, or null. */
export const latestEntryId = (): string | null => WHATS_NEW[0]?.id ?? null;

/** True when this browser has not opened What's New since the newest entry was added. */
export function hasUnseenNews(): boolean {
  try {
    return globalThis.localStorage?.getItem(SEEN_KEY) !== latestEntryId();
  } catch {
    return false;
  }
}

/** Remembers that the newest entry has been seen. */
export function markNewsSeen(): void {
  try {
    const id = latestEntryId();
    if (id) globalThis.localStorage?.setItem(SEEN_KEY, id);
  } catch {
    // Storage may be blocked; the dot then simply stays.
  }
}
