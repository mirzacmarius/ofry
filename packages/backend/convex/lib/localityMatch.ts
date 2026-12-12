import { LOCALITIES } from "./localities";
import { normalize } from "./searchText";

// Maps, not objects: what is looked up is typed by a person, and "constructor" is not a town.
const TOWNS = new Map(Object.entries(LOCALITIES));

/** Short and old spellings of a name's words, without diacritics. */
const WORDS = new Map([
  ["tg", "targu"],
  ["tirgu", "targu"],
  ["rm", "ramnicu"],
  ["rimnicu", "ramnicu"],
  ["sf", "sfantu"],
  ["sfintu", "sfantu"],
  ["sect", "sectorul"],
  ["sector", "sectorul"],
  ["municipiul", ""],
  ["orasul", ""],
]);

/** Names people use for a town, by key. */
const ALIASES = new Map([
  ["cluj", "Cluj-Napoca"],
  ["severin", "Drobeta-Turnu Severin"],
  ["turnuseverin", "Drobeta-Turnu Severin"],
  ["valcea", "Râmnicu Vâlcea"],
  ["sighet", "Sighetu Marmației"],
  ["odorhei", "Odorheiu Secuiesc"],
  ["campulungmuscel", "Câmpulung"],
]);

const keyOf = (text: string) =>
  normalize(text)
    .split(/[^a-z0-9]+/)
    .map((word) => WORDS.get(word) ?? word)
    .join("");

/**
 * A locality as it is stored: the town's name from the list when what was typed is that town
 * ("cluj napoca", "Tg. Mures", "sector 3"), so the locality filter finds it; otherwise as typed.
 */
export function canonicalCity(county: string, city: string) {
  const typed = city.trim().replace(/\s+/g, " ");
  const towns = TOWNS.get(county);
  if (!towns) return typed;
  const key = keyOf(typed);
  const town = towns.find((name) => keyOf(name) === key) ?? towns.find((name) => name === ALIASES.get(key));
  if (town) return town;
  // "București, sector 3" and "Sect. 3, Titan" are the sector.
  const sector = county === "București" ? /\bsect(?:or|orul)?[^a-z0-9]*([1-6])\b/.exec(normalize(typed)) : null;
  return sector ? `Sectorul ${sector[1]}` : typed;
}
