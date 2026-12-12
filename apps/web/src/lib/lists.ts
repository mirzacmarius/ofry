import { useEffect, useState } from "react";

type Lists = Record<string, string[]>;

// Long lists that only some searches need (a car's make, a county's towns): each is a file of its
// own, fetched when a filter first asks for it, so the search page's script does not carry them.
// A fetch that fails reloads the page (main.tsx): fine for a search, whose filters are in the address.
const LOADERS = {
  cars: async () => (await import("@ofry/backend/convex/lib/cars")).CAR_MAKES,
  localities: async () => (await import("@ofry/backend/convex/lib/localities")).LOCALITIES,
} satisfies Record<string, () => Promise<Lists>>;

/** The list under a name that a person or an address gave: none for a name the lists do not have. */
export const listOf = (lists: Lists | undefined, name: string | undefined) =>
  lists && name !== undefined && Object.hasOwn(lists, name) ? lists[name] : [];

const loaded = new Map<string, Lists>();

/** The list once it is here, undefined until then (and while `wanted` is false, when nothing is fetched). */
export function useLists(name: keyof typeof LOADERS, wanted: boolean): Lists | undefined {
  const [, setArrived] = useState(0);
  useEffect(() => {
    if (!wanted || loaded.has(name)) return;
    let showing = true;
    const load = async () => {
      loaded.set(name, await LOADERS[name]());
      if (showing) setArrived((n) => n + 1);
    };
    void load();
    return () => {
      showing = false;
    };
  }, [name, wanted]);
  return wanted ? loaded.get(name) : undefined;
}
