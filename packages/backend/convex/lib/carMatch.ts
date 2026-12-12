import { ConvexError } from "convex/values";

import { CAR_MAKES } from "./cars";
import { CARS_SUBCATEGORY, OTHER_MAKE } from "./constants";
import { normalize } from "./searchText";

export type Car = { make: string | undefined; model: string | undefined };

/** Letters and digits only, so "C-HR", "c hr" and "CHR" are one model and "Citroen" is "Citroën". */
const keyOf = (text: string) => normalize(text).replace(/[^a-z0-9]+/g, "");
const wordsOf = (text: string) =>
  normalize(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** What sellers write instead of a make's full name. */
const MAKE_ALIASES: Record<string, string> = {
  vw: "Volkswagen",
  volkswagen: "Volkswagen",
  mercedes: "Mercedes-Benz",
  merc: "Mercedes-Benz",
  alfa: "Alfa Romeo",
  landrover: "Land Rover",
  chevy: "Chevrolet",
};

const MAKE_BY_KEY = new Map<string, string>([
  ...Object.keys(CAR_MAKES).map((make) => [keyOf(make), make] as const),
  ...Object.entries(MAKE_ALIASES),
]);

const MODELS_BY_MAKE = new Map<string, Map<string, string>>(
  Object.entries(CAR_MAKES).map(([make, models]) => [make, new Map(models.map((model) => [keyOf(model), model]))]),
);

/** Model names that are also everyday words: not enough, without the make, to call a listing that car. */
const EVERYDAY_WORDS = new Set([
  "adam",
  "born",
  "combo",
  "edge",
  "expert",
  "master",
  "note",
  "one",
  "partner",
  "rapid",
  "soul",
  "superb",
  "symbol",
]);

/** Models that only one make has and that a title can name on its own, such as "Logan" or "Octavia". */
const MAKE_BY_LONE_MODEL = (() => {
  const makes = new Map<string, string | null>();
  for (const [make, models] of MODELS_BY_MAKE) {
    for (const key of models.keys()) {
      if (!/^[a-z]{4,}$/.test(key) || EVERYDAY_WORDS.has(key)) continue;
      makes.set(key, makes.has(key) && makes.get(key) !== make ? null : make);
    }
  }
  return makes;
})();

/** Every run of one to three neighbouring words, joined: "land rover" is found as "landrover". */
function runsOf(words: string[]) {
  const runs: string[] = [];
  for (let size = 3; size >= 1; size--) {
    for (let i = 0; i + size <= words.length; i++) runs.push(words.slice(i, i + size).join(""));
  }
  return runs;
}

/** "320d" is a Seria 3; "C 220", "E350" and "C-Class" are a Clasa C or E. */
function modelFromEngine(make: string, words: string[]) {
  if (make === "BMW") {
    for (const word of words) {
      const series = /^([1-8])[0-9]{2}[a-z]{0,2}$/.exec(word);
      if (series) return `Seria ${series[1]}`;
    }
  }
  if (make === "Mercedes-Benz") {
    for (const [i, word] of words.entries()) {
      const joined = /^([abcegsv])[0-9]{2,3}[a-z]*$/.exec(word);
      const next = words[i + 1] ?? "";
      const apart = /^[abcegsv]$/.test(word) && /^([0-9]{3}[a-z]*|class|klasse|klass)$/.test(next);
      const letter = joined?.[1] ?? (apart ? word : undefined);
      if (letter) return `Clasa ${letter.toUpperCase()}`;
    }
  }
  return undefined;
}

const longest = (runs: string[]) =>
  runs.reduce<string | undefined>(
    (best, run) => (best === undefined || run.length > best.length ? run : best),
    undefined,
  );

function modelIn(make: string, words: string[]) {
  const models = MODELS_BY_MAKE.get(make);
  if (!models) return undefined;
  // The longest name wins: "Golf Plus" before "Golf".
  const named = longest(runsOf(words).filter((run) => models.has(run)));
  return named === undefined ? modelFromEngine(make, words) : models.get(named);
}

const NO_CAR: Car = { make: undefined, model: undefined };

/** The make and model a title names, as far as it can be told: "VW Golf 7 1.6 TDI" is a Volkswagen Golf. */
export function detectCar(title: string): Car {
  const words = wordsOf(title);
  const runs = runsOf(words);
  const make = runs.map((run) => MAKE_BY_KEY.get(run)).find((found) => found !== undefined);
  if (make) return { make, model: modelIn(make, words) };
  // No make in the title: a model that only one make has names it.
  const lone = longest(runs.filter((run) => typeof MAKE_BY_LONE_MODEL.get(run) === "string"));
  const loneMake = lone === undefined ? undefined : MAKE_BY_LONE_MODEL.get(lone);
  return lone !== undefined && loneMake ? { make: loneMake, model: MODELS_BY_MAKE.get(loneMake)?.get(lone) } : NO_CAR;
}

const MAX_MODEL_LENGTH = 40;

/**
 * The make and model to store for a listing. Only cars have them. A seller's choice is checked
 * against the list (a model outside it is kept as typed); with no make chosen, the title is read.
 */
export function carOf(input: { subcategory: string; title: string; make?: string; model?: string }): Car {
  if (input.subcategory !== CARS_SUBCATEGORY) return NO_CAR;
  const typedMake = input.make?.trim();
  if (!typedMake) return detectCar(input.title);
  const make = keyOf(typedMake) === keyOf(OTHER_MAKE) ? OTHER_MAKE : MAKE_BY_KEY.get(keyOf(typedMake));
  if (!make) throw new ConvexError("Marca nu este validă.");
  const typedModel = input.model?.trim().replace(/\s+/g, " ");
  if (!typedModel) return { make, model: modelIn(make, wordsOf(input.title)) };
  if (typedModel.length > MAX_MODEL_LENGTH) {
    throw new ConvexError(`Modelul poate avea cel mult ${MAX_MODEL_LENGTH} de caractere.`);
  }
  return { make, model: MODELS_BY_MAKE.get(make)?.get(keyOf(typedModel)) ?? typedModel };
}
