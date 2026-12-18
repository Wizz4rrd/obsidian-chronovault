import { Card, CardDatabase, Syndicate } from "./types";

export interface CardQuery {
	text?: string;
	syndicates?: Syndicate[];
	types?: string[];
	rarities?: string[];
	keywords?: string[];
	/** Card must use one of these spell speeds (e.g. Immediate). Units with no speed never match. */
	spellSpeeds?: string[];
	sets?: string[];
	/** Card costs one of these; {@link COST_FILTER_MAX} stands for that cost and above. */
	costs?: ReadonlySet<number>;
}

/** Highest cost filter: "7+". */
export const COST_FILTER_MAX = 7;

/** The cost filter a card falls under (7 and above all count as 7+). */
export function costBucket(cost: number): number {
	return Math.min(Math.max(0, cost), COST_FILTER_MAX);
}

/** The flipped side of an Agent that immortalizes; a separate card that can't be put in a deck. */
export function isImmortalized(card: Card): boolean {
	return /immortali[sz]ed/i.test(card.type);
}

/** Shorter card names aren't looked for in rules text. */
const MIN_MENTION_LENGTH = 3;

/** How far before an immortalized card its base can be (tokens it creates may sit in between). */
const MAX_BASE_DISTANCE = 3;

/**
 * In-memory, indexed card store. Cheap to build (a few hundred to a few
 * thousand cards is expected for a CCG), so we just rebuild indexes on load.
 */
export class CardRepository {
	private cards: Card[] = [];
	private byId = new Map<number, Card>();
	private byNameLower = new Map<string, Card>();
	/** Base card ↔ immortalized side, both ways. */
	private sides = new Map<number, number>();
	private _version = "";
	private _source = "";
	/** Card id → ids of the cards its rules text names, and the reverse; built when first needed. */
	private mentions: { names: Map<number, Set<number>>; namedBy: Map<number, Set<number>> } | null = null;

	load(db: CardDatabase): void {
		this.cards = db.cards.slice();
		this._version = db.version;
		this._source = db.source;
		this.byId.clear();
		this.byNameLower.clear();
		for (const c of this.cards) {
			this.byId.set(c.id, c);
			this.byNameLower.set(c.name.toLowerCase(), c);
		}
		this.mentions = null;
		this.sides.clear();
		for (const c of this.cards) {
			const base = isImmortalized(c) ? this.baseOf(c) : undefined;
			if (!base) continue;
			this.sides.set(c.id, base.id);
			this.sides.set(base.id, c.id);
		}
	}

	/**
	 * The data doesn't link the two sides, but the immortalized side always
	 * comes right after its base Agent, sometimes after the tokens it creates.
	 */
	private baseOf(immortal: Card): Card | undefined {
		for (let id = immortal.id - 1; id >= immortal.id - MAX_BASE_DISTANCE; id--) {
			const c = this.byId.get(id);
			if (!c || c.subtypes?.includes("Token")) continue;
			return /agent/i.test(c.type) && !isImmortalized(c) && !this.sides.has(c.id) ? c : undefined;
		}
		return undefined;
	}

	/** The immortalized side of a base Agent, or the base Agent of an immortalized side. */
	otherSide(card: Card): Card | undefined {
		const id = this.sides.get(card.id);
		return id === undefined ? undefined : this.byId.get(id);
	}

	/**
	 * Cards linked to `card` through their rules text: first the cards it names
	 * (tokens it makes, Timelines it shifts to, cards it gives), then the cards
	 * that name it. Both sides of an Agent count, and neither side is listed.
	 */
	related(card: Card): Card[] {
		const { names, namedBy } = (this.mentions ??= this.indexMentions());
		const other = this.otherSide(card);
		const own = !other ? [card] : isImmortalized(card) ? [other, card] : [card, other];
		const ids = new Set<number>();
		for (const map of [names, namedBy]) for (const c of own) for (const id of map.get(c.id) ?? []) ids.add(id);
		for (const c of own) ids.delete(c.id);
		const out: Card[] = [];
		for (const id of ids) {
			const c = this.byId.get(id);
			if (c) out.push(c);
		}
		return out;
	}

	/**
	 * Which card names each rules text holds, as whole words with their capitals
	 * ("Summon a Seedling", "Shift to Volcanic Rivers"). Longer names win, so
	 * "Pocket Scout" isn't also read as "Scout". When cards share a name, the
	 * collectible one is meant.
	 */
	private indexMentions(): { names: Map<number, Set<number>>; namedBy: Map<number, Set<number>> } {
		const names = new Map<number, Set<number>>();
		const namedBy = new Map<number, Set<number>>();
		const byName = new Map<string, Card>();
		for (const c of this.cards) {
			const prev = byName.get(c.name);
			if (!prev || (prev.collectible === false && c.collectible !== false)) byName.set(c.name, c);
		}
		const list = Array.from(byName.keys())
			.filter((n) => n.trim().length >= MIN_MENTION_LENGTH)
			.sort((a, b) => b.length - a.length)
			.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
		if (!list.length) return { names, namedBy };
		const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join("|")})(?![\\p{L}\\p{N}])`, "gu");
		for (const c of this.cards) {
			for (const m of c.text.matchAll(re)) {
				const target = byName.get(m[0]);
				if (!target || target.id === c.id) continue;
				if (!names.has(c.id)) names.set(c.id, new Set());
				names.get(c.id)?.add(target.id);
				if (!namedBy.has(target.id)) namedBy.set(target.id, new Set());
				namedBy.get(target.id)?.add(c.id);
			}
		}
		return { names, namedBy };
	}

	get version(): string {
		return this._version;
	}

	get source(): string {
		return this._source;
	}

	get size(): number {
		return this.cards.length;
	}

	all(): readonly Card[] {
		return this.cards;
	}

	getById(id: number): Card | undefined {
		return this.byId.get(id);
	}

	getByName(name: string): Card | undefined {
		return this.byNameLower.get(name.toLowerCase());
	}

	distinctSpellSpeeds(): string[] {
		const s = new Set<string>();
		for (const c of this.cards) {
			if (c.spellSpeed) s.add(c.spellSpeed);
		}
		return Array.from(s).sort((a, b) => a.localeCompare(b));
	}

	distinctRarities(): string[] {
		const s = new Set<string>();
		for (const c of this.cards) s.add(c.rarity);
		return Array.from(s).sort((a, b) => a.localeCompare(b));
	}

	distinctTypes(): string[] {
		const s = new Set<string>();
		for (const c of this.cards) s.add(c.type);
		return Array.from(s).sort((a, b) => a.localeCompare(b));
	}

	distinctKeywords(): string[] {
		const s = new Set<string>();
		for (const c of this.cards) for (const k of c.keywords) s.add(k);
		return Array.from(s).sort((a, b) => a.localeCompare(b));
	}

	distinctSets(): string[] {
		const s = new Set<string>();
		for (const c of this.cards) if (c.set) s.add(c.set);
		return Array.from(s).sort((a, b) => a.localeCompare(b));
	}

	/** Resolve "123" or "Card Name" to a Card. */
	resolve(ref: string): Card | undefined {
		const trimmed = ref.trim();
		if (/^\d+$/.test(trimmed)) {
			return this.getById(Number(trimmed));
		}
		return this.getByName(trimmed);
	}

	/** Cards matching `query`, cheapest first (then by name), at most `limit` of them. */
	search(query: CardQuery, limit = 200): Card[] {
		const raw = query.text?.toLowerCase().trim() ?? "";
		// British spelling ("immortalise", "immortalised") finds the same cards.
		const tokens = raw.split(/\s+/).filter(Boolean).map((t) => t.replace(/immortalis/g, "immortaliz"));
		const out: Card[] = [];
		for (const c of this.cards) {
			if (query.syndicates?.length && !query.syndicates.some((s) => c.syndicates.includes(s))) continue;
			if (query.types?.length && !query.types.includes(c.type)) continue;
			if (query.rarities?.length && !query.rarities.includes(c.rarity)) continue;
			if (query.keywords?.length && !query.keywords.every((k) => c.keywords.includes(k))) continue;
			if (query.spellSpeeds?.length) {
				const ss = c.spellSpeed ?? "";
				if (!ss || !query.spellSpeeds.includes(ss)) continue;
			}
			if (query.sets?.length && !query.sets.includes(c.set ?? "")) continue;
			if (query.costs?.size && !query.costs.has(costBucket(c.cost))) continue;
			if (tokens.length) {
				const hay = searchHaystack(c);
				if (tokens.some((t) => !hay.includes(t))) continue;
			}
			out.push(c);
		}
		return out.sort(byCostThenName).slice(0, limit);
	}
}

function byCostThenName(a: Card, b: Card): number {
	return a.cost - b.cost || a.name.localeCompare(b.name);
}

/**
 * Searching "immortalize" finds the cards whose effect is about it ("When I
 * Immortalize", "Revive an Immortalized ally"), not every Agent:
 * - almost every base Agent has an "Immortalize: <condition>" line, so that
 *   label is left out (the condition stays searchable);
 * - the immortalized sides are searched as "Agent" (the Type filter still finds them).
 */
const IMMORTALIZE_LABEL = /(^|[.\n]\s*)immortali[sz]e:/gi;

function searchHaystack(c: Card): string {
	const pieces: string[] = [
		c.name,
		c.text.replace(IMMORTALIZE_LABEL, "$1"),
		isImmortalized(c) ? "Agent" : c.type,
		c.rarity,
		c.set ?? "",
		c.flavor ?? "",
		c.artist ?? "",
		c.spellSpeed ?? "",
		String(c.id),
		String(c.cost),
		...c.keywords,
		...c.syndicates,
		...(c.subtypes ?? []),
	];
	if (c.attack !== undefined) pieces.push(String(c.attack));
	if (c.health !== undefined) pieces.push(String(c.health));
	if (c.attack !== undefined && c.health !== undefined) {
		pieces.push(`${c.attack}/${c.health}`);
	}
	return pieces.join(" ").toLowerCase();
}
