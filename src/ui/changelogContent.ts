// Release notes (PURE — no DOM, no transcendental Math; on the pure-ui allowlist). Maddy 2026-10-13: "changelogs for
// new releases that display the next time a player launches the game if their browser/pwa sees a new version".
// One list, newest first, in the player's words; a release isn't done until its version has an entry here (the test
// reads package.json). whatsNew picks what a returning player hasn't seen; the shell (whatsNewPanel.ts) shows it.

export interface ChangelogEntry {
  version: string;
  notes: readonly string[];
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '1.4.1',
    notes: [
      'A city saved straight after it was resumed keeps its place in time — before, it could forget how long it had been running, and the neighbourhoods’ record of recent repairs went with it.',
    ],
  },
  {
    version: '1.4.0',
    notes: [
      'The outer towns commute. People who can only get to work or the shops by car now drive there — before, every trip that needed a car was quietly called off. Expect a lot more traffic, and the jams that come with it.',
      'Nobody sets off on foot or by bike for a place only a car can reach, and no car parks in a pocket of streets it could never drive back out of.',
      'Follow anything: with Inspect, click a moving car, truck, walker, cyclist, train or streetcar and the camera rides along. A gold trail shows the way it still has to go. Drag the map or press Esc to stop.',
      'Garbage rounds: every few hours each Sanitation Depot sends a truck to a street of homes in its reach, and hauls the load to the landfill — so the dump fills steadily. The trucks only serve the homes they reach.',
      'The junk on worn footpaths is litter now, and a round picks it up near its stop — but never at a camp. The things by the tents belong to the people living there.',
      'Sideshows: a precinct in reach sends cruisers to break them up, and arrests on the scene cost the neighbourhood’s trust. At night the spinning cars have their headlights on, and you’ll hear the tires.',
      'A maker space that takes a works’ scrap halves its ground poison exactly where the badge says it does.',
      'The news ticker counts a repeated headline instead of filling up with it.',
    ],
  },
  {
    version: '1.3.0',
    notes: [
      'New city lets you choose Gentle, Standard or Hard — what building costs, how often disasters come, and how hard the century was on the city — and Sandbox: every practice open, money and effort that never run short.',
      'The unhoused have fuller days: a meal at a pantry or food bank, warmth at a library or civic hall (more of it come evening), a clinic, a park. A meal today halves the danger of the night’s cold.',
      'Evictions you can see: a household put out of its home walks to the camps with what it can carry, and its things are left on the kerb. Each costs the neighbourhood a little belonging.',
      'Nobody is put out of a co-op, a commune or a tiny home. A flood’s evacuation isn’t an eviction — people come home when the water goes.',
      'Garbage: a Sanitation Depot’s trucks clear the piles on the street; with Mutual Aid, neighbours clear their own block. A pile left standing drags down the street around it.',
      'Every new city has a depot — on the better-off side of town — and a landfill in a redlined district. The trucks haul there; it fills, and poisons the ground and water around it. Compost hubs and maker spaces keep part of every load out of it, and Rezone: Park caps it.',
      'Sideshows: at night, at a struggling neighbourhood’s biggest crossing, cars spin donuts while the neighbours watch. The tire marks stay on the asphalt and fade over days.',
      'Fireworks over a festival that runs into the night.',
    ],
  },
  {
    version: '1.2.0',
    notes: [
      'Playing on a phone: held upright, the tools are a bar along the bottom (swipe it for more), and the map takes the whole width. Menus open up from their button and stay on the screen.',
      'Touch: two fingers move the map and pinch to zoom. With a tool, one finger aims — the building follows your finger — and builds where you lift; roads, rails and the bulldozer draw as you drag, the line shown as you go.',
      'A short guide to playing by touch, the first time you play on a phone.',
      'Smaller maps: Pocket and Tiny, in Settings. A phone starts with a tiny city.',
      'Clicking the camera feed frames the whole event, marks the spot, and closes the feed.',
      'A road or rail you drag shows its whole line before you let go.',
    ],
  },
  {
    version: '1.1.0',
    notes: [
      'Neighbourhood health: one score for each neighbourhood — its belonging, voice and trust, its ground, how well its buildings are kept, work within reach, care and food. The Civic overlay opens on it.',
      'Budget now shows how many people have work, how well buildings are kept, and how people get around, with which way each is heading.',
      'Food, from field to table: urban farms (Urban Farms), food banks (Mutual Aid) and pantries (Shared Table). Harvests go to the pantries and banks, the banks send vans out to the pantries, and the pantries feed the homes around them.',
      'Maker spaces and industry work together: makers near the works reach further and mend twice as fast, and the works poisons its ground half as much.',
      'Community AI Nodes are drone hubs. With Drone Deliveries, some of the shopping near a node is flown to people instead of driven.',
      'Some buildings work together — a library and a school, a compost hub and a farm, a food bank and an AI node. Build one near its partner and both get a bonus; placing a building shows what it pairs with.',
      'Schools give their neighbourhood a voice and teach more each day. Children walk to school in the morning and home in the afternoon.',
      'A boosted building wears a sparkle. Inspect it to see why.',
      'Building status (K) dims the map to the buildings wearing a badge — no power, a home suffering or thriving, boosted — with a key to each.',
      'Overlay colours spread across the values on your map, so differences show; the key names the range.',
      'New lessons for food, makers, drones and buildings that work together, one at a time as you unlock them.',
    ],
  },
  {
    version: '1.0.16',
    notes: [
      'Drivers abandon their cars in jams far less often. When one does, the car pulls over to the kerb, out of the way, and is towed soon after.',
    ],
  },
  {
    version: '1.0.15',
    notes: [
      'Overlays have menus: Eco and Civic list their views beside their buttons. Closing a menu, or opening another, puts the tool down and the overlay away.',
      'Bulldoze and Inspect put a building tool down; opening a building category puts them down. Esc, a right click or a long press clears everything.',
      'WASD scrolls the map, gliding smoothly. Saves moved to O.',
      'Bulldozing costs money now, and leaves a vacant lot. It grows back to open land as its soil heals — faster with a garden, park or rewilded land nearby.',
      'Rail crossings are only where you lay track across a road. Trains stop at every station on every pass.',
      'Elevated rail over a street runs trains, with stations where a street passes under; cars and people pass beneath it.',
      'Households keep their cars at the kerb near home. Near a transit stop, they give them up over time.',
      'Mutual Aid builds shelters: beds for the people in the camps nearby, safe from the cold.',
      'Community AI Nodes clean up the industry around them.',
      'Big workplaces get a parking lot at the door. Streets grow trees with Walkable Streets, and bike racks with Bike Shares.',
      'A driver stuck in a jam twice may leave the car and walk.',
      'The music’s held notes are softer. A building’s whole footprint shows as you place it.',
      'What’s new shows here, the first time you play a new version.',
    ],
  },
  {
    version: '1.0.14',
    notes: [
      'Clinics send ambulances: someone who collapses has a minute to be saved.',
      'Fire trucks and ambulances share their own siren.',
    ],
  },
];

/** Compare two dotted versions numerically: < 0 if a is older, 0 if the same, > 0 if newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number(n) || 0);
  const pb = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** What a player who last saw `lastSeen` should be shown on `current`: every release after it, up to the running one,
 *  newest first. Nothing for a first-time player (nothing seen) or one already up to date. */
export function whatsNew(lastSeen: string | null, current: string, list: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry[] {
  if (lastSeen === null || compareVersions(lastSeen, current) >= 0) return [];
  return list.filter((e) => compareVersions(e.version, lastSeen) > 0 && compareVersions(e.version, current) <= 0);
}
