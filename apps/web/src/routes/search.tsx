import { api } from "@ofry/backend/convex/_generated/api";
import {
  CARS_SUBCATEGORY,
  CATEGORIES,
  COUNTIES,
  FUELS,
  GEARBOXES,
  getCategory,
  OTHER_MAKE,
} from "@ofry/backend/convex/lib/constants";
import { SheetCard } from "@ofry/ui/components/ofry-feedback";
import { AffixField, PriceRange, Segmented, Switch } from "@ofry/ui/components/ofry-forms";
import { cn } from "@ofry/ui/lib/utils";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { usePaginatedQuery, useQuery } from "convex/react";
import { Search, SearchX, SlidersHorizontal, X } from "lucide-react";
import { useRef, useState } from "react";

import { CategoryIcon } from "@/components/category-icon";
import { EmptyState } from "@/components/empty-state";
import { ListingGrid, ListingGridSkeleton } from "@/components/listing-card";
import { Modal } from "@/components/modal";
import { SaveSearchButton } from "@/components/save-search-button";
import { useFirstView } from "@/lib/first-view";
import { SEARCH_PAGE_SIZE } from "@/lib/first-view-queries";
import { categoryName, formatNumber, formatPrice, subcategoryName } from "@/lib/format";
import { listOf, useLists } from "@/lib/lists";
import { rememberSearch } from "@/lib/local-history";

type SearchParams = {
  q?: string;
  category?: string;
  subcategory?: string;
  county?: string;
  condition?: "new" | "used";
  minPrice?: number;
  maxPrice?: number;
  minYear?: number;
  maxYear?: number;
  maxMileage?: number;
  fuel?: string;
  gearbox?: string;
  minRooms?: number;
  minArea?: number;
  maxArea?: number;
  make?: string;
  model?: string;
  city?: string;
  sort?: "newest" | "price_asc" | "price_desc";
};

// Hand-written so the search page's URL check does not pull a validation library into every page.
// A value of the wrong type is dropped, as before.
const text = (v: unknown) => (typeof v === "string" ? v : undefined);
const number = (v: unknown, ok: (n: number) => boolean = () => true) =>
  typeof v === "number" && Number.isFinite(v) && ok(v) ? v : undefined;
const oneOf = <T extends string>(v: unknown, options: readonly T[]) => options.find((o) => o === v);
const atLeastZero = (n: number) => n >= 0;

function validateSearch(raw: Record<string, unknown>): SearchParams {
  return {
    q: text(raw.q),
    category: text(raw.category),
    subcategory: text(raw.subcategory),
    county: text(raw.county),
    condition: oneOf(raw.condition, ["new", "used"]),
    minPrice: number(raw.minPrice, atLeastZero),
    maxPrice: number(raw.maxPrice, atLeastZero),
    minYear: number(raw.minYear, Number.isInteger),
    maxYear: number(raw.maxYear, Number.isInteger),
    maxMileage: number(raw.maxMileage, atLeastZero),
    fuel: text(raw.fuel),
    gearbox: text(raw.gearbox),
    minRooms: number(raw.minRooms, (n) => Number.isInteger(n) && n > 0),
    minArea: number(raw.minArea, atLeastZero),
    maxArea: number(raw.maxArea, atLeastZero),
    make: text(raw.make),
    model: text(raw.model),
    city: text(raw.city),
    sort: oneOf(raw.sort, ["newest", "price_asc", "price_desc"]),
  };
}

/** A make and its model are a car's: cleared when the search leaves Autoturisme. */
const CAR_FILTERS = { make: undefined, model: undefined };

/** Filters that only make sense inside one category, cleared when it changes. */
const CATEGORY_FILTERS = {
  ...CAR_FILTERS,
  minYear: undefined,
  maxYear: undefined,
  maxMileage: undefined,
  fuel: undefined,
  gearbox: undefined,
  minRooms: undefined,
  minArea: undefined,
  maxArea: undefined,
};

export const Route = createFileRoute("/search")({
  validateSearch,
  component: SearchPage,
});

const PAGE_SIZE = SEARCH_PAGE_SIZE;

type FilterProps = { params: SearchParams; update: (p: Partial<SearchParams>) => void };

const parseNumber = (s: string) => {
  const n = Number(s.replace(/\s|\./g, "").replace(",", "."));
  return s.trim() === "" || !Number.isFinite(n) ? undefined : n;
};

/** Number field that applies on Enter or when it loses focus. */
function NumberFilter({
  value,
  onCommit,
  ...props
}: { value: number | undefined; onCommit: (n: number | undefined) => void } & Omit<
  React.ComponentProps<typeof AffixField>,
  "value" | "onChange"
>) {
  const [text, setText] = useState(value?.toString() ?? "");
  // Follow the address when it changes from outside (a cleared filter, the back button).
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value?.toString() ?? "");
  }
  const commit = () => {
    const n = parseNumber(text);
    if (n !== value) onCommit(n);
  };
  return (
    <AffixField
      inputMode="numeric"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      {...props}
    />
  );
}

function PriceFilter({ params, update }: FilterProps) {
  const histogram = useQuery(api.listings.priceHistogram, {
    category: params.category,
    subcategory: params.subcategory,
  });
  const free = params.maxPrice === 0;
  const max = histogram?.max ?? 0;
  const fromAddress = (): [number, number] => [
    Math.min(params.minPrice ?? 0, max),
    Math.min(params.maxPrice ?? max, max),
  ];
  const [range, setRange] = useState<[number, number]>(fromAddress);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Follow the address and the histogram's maximum when they change.
  const source = `${params.minPrice}|${params.maxPrice}|${max}|${free}`;
  const [synced, setSynced] = useState(source);
  if (source !== synced) {
    setSynced(source);
    if (!free) setRange(fromAddress());
  }

  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">Preț</h3>
      {histogram && !free ? (
        <PriceRange
          min={0}
          max={max}
          step={histogram.step}
          histogram={histogram.buckets}
          value={range}
          format={(n) => (n >= max ? `${formatNumber(max)}+ lei` : `${formatNumber(n)} lei`)}
          onValueChange={(r) => {
            setRange(r);
            clearTimeout(timer.current);
            timer.current = setTimeout(
              () => update({ minPrice: r[0] > 0 ? r[0] : undefined, maxPrice: r[1] < max ? r[1] : undefined }),
              350,
            );
          }}
        />
      ) : (
        !free && (
          <div className="grid grid-cols-2 gap-2">
            <NumberFilter
              end="lei"
              placeholder="De la"
              aria-label="Preț minim"
              value={params.minPrice}
              onCommit={(n) => update({ minPrice: n })}
            />
            <NumberFilter
              end="lei"
              placeholder="Până la"
              aria-label="Preț maxim"
              value={params.maxPrice}
              onCommit={(n) => update({ maxPrice: n })}
            />
          </div>
        )
      )}
      <Switch
        className="mt-4"
        label="Doar gratuite"
        description="Lucruri pe care oamenii le dau"
        checked={free}
        onCheckedChange={(on) => update({ minPrice: undefined, maxPrice: on ? 0 : undefined })}
      />
    </div>
  );
}

/** The towns of the chosen county. A listing in a village is found by typing its name in the search box. */
function LocalityFilter({ county, params, update }: FilterProps & { county: string }) {
  const towns = listOf(useLists("localities", true), county);
  return (
    <div>
      <label className="mb-2 block text-sm font-semibold" htmlFor="locality">
        Localitate
      </label>
      <select
        id="locality"
        className="field"
        value={params.city ?? ""}
        onChange={(e) => update({ city: e.target.value || undefined })}
      >
        <option value="">Tot județul</option>
        {/* The address's town first, so the choice shows before the list arrives. */}
        {params.city && !towns.includes(params.city) && <option>{params.city}</option>}
        {towns.map((town) => (
          <option key={town}>{town}</option>
        ))}
      </select>
    </div>
  );
}

/** Make, then its models. Choosing a make narrows the search to Autoturisme. */
function CarFilters({ params, update }: FilterProps) {
  const makes = useLists("cars", true);
  const models = listOf(makes, params.make);
  return (
    <>
      <div>
        <label className="mb-2 block text-sm font-semibold" htmlFor="make">
          Marcă
        </label>
        <select
          id="make"
          className="field"
          value={params.make ?? ""}
          onChange={(e) =>
            update({
              make: e.target.value || undefined,
              model: undefined,
              ...(e.target.value ? { subcategory: CARS_SUBCATEGORY } : {}),
            })
          }
        >
          <option value="">Oricare</option>
          {params.make && !makes && <option>{params.make}</option>}
          {makes && Object.keys(makes).map((make) => <option key={make}>{make}</option>)}
          {makes && <option>{OTHER_MAKE}</option>}
        </select>
      </div>
      {params.make && params.make !== OTHER_MAKE && (
        <div>
          <label className="mb-2 block text-sm font-semibold" htmlFor="model">
            Model
          </label>
          <select
            id="model"
            className="field"
            value={params.model ?? ""}
            onChange={(e) => update({ model: e.target.value || undefined })}
          >
            <option value="">Oricare</option>
            {params.model && !models.includes(params.model) && <option>{params.model}</option>}
            {models.map((model) => (
              <option key={model}>{model}</option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}

function CategoryFilters({ params, update }: FilterProps) {
  const attrs = getCategory(params.category)?.attributes ?? [];
  if (attrs.length === 0) return null;
  const cars = params.category === "auto" && (!params.subcategory || params.subcategory === CARS_SUBCATEGORY);
  return (
    <div className="space-y-4">
      {cars && <CarFilters params={params} update={update} />}
      {attrs.includes("year") && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">An fabricație</h3>
          <div className="grid grid-cols-2 gap-2">
            <NumberFilter
              placeholder="De la"
              aria-label="An minim"
              value={params.minYear}
              onCommit={(n) => update({ minYear: n })}
            />
            <NumberFilter
              placeholder="Până la"
              aria-label="An maxim"
              value={params.maxYear}
              onCommit={(n) => update({ maxYear: n })}
            />
          </div>
        </div>
      )}
      {attrs.includes("mileage") && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Kilometraj maxim</h3>
          <NumberFilter
            end="km"
            placeholder="ex. 150 000"
            aria-label="Kilometraj maxim"
            value={params.maxMileage}
            onCommit={(n) => update({ maxMileage: n })}
          />
        </div>
      )}
      {attrs.includes("fuel") && (
        <div>
          <label className="mb-2 block text-sm font-semibold" htmlFor="fuel">
            Combustibil
          </label>
          <select
            id="fuel"
            className="field"
            value={params.fuel ?? ""}
            onChange={(e) => update({ fuel: e.target.value || undefined })}
          >
            <option value="">Oricare</option>
            {FUELS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
      )}
      {attrs.includes("gearbox") && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Cutie de viteze</h3>
          <Segmented<string>
            options={[{ value: "", label: "Oricare" }, ...GEARBOXES.map((g) => ({ value: g, label: g }))]}
            value={params.gearbox ?? ""}
            onValueChange={(g) => update({ gearbox: g || undefined })}
            size="sm"
            className="w-full"
          />
        </div>
      )}
      {attrs.includes("rooms") && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Camere</h3>
          <Segmented<string>
            options={[
              { value: "", label: "Oricâte" },
              ...[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n}+` })),
            ]}
            value={params.minRooms ? String(params.minRooms) : ""}
            onValueChange={(r) => update({ minRooms: r ? Number(r) : undefined })}
            size="sm"
            className="w-full"
          />
        </div>
      )}
      {attrs.includes("area") && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Suprafață utilă</h3>
          <div className="grid grid-cols-2 gap-2">
            <NumberFilter
              end="m²"
              placeholder="De la"
              aria-label="Suprafață minimă"
              value={params.minArea}
              onCommit={(n) => update({ minArea: n })}
            />
            <NumberFilter
              end="m²"
              placeholder="Până la"
              aria-label="Suprafață maximă"
              value={params.maxArea}
              onCommit={(n) => update({ maxArea: n })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Filters({ params, update }: FilterProps) {
  const category = getCategory(params.category);

  return (
    <div className="space-y-6">
      <div>
        <h3 className="mb-2 text-sm font-semibold">Categorie</h3>
        <ul className="space-y-0.5 text-sm">
          <li>
            <button
              type="button"
              className={cn(
                "w-full rounded-md px-2.5 py-2 text-left hover:bg-surface",
                !params.category && "bg-surface font-semibold",
              )}
              onClick={() => update({ category: undefined, subcategory: undefined, ...CATEGORY_FILTERS })}
            >
              Toate categoriile
            </button>
          </li>
          {CATEGORIES.map((c) => (
            <li key={c.slug}>
              <button
                type="button"
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-surface",
                  params.category === c.slug && "bg-surface font-semibold",
                )}
                onClick={() =>
                  update({
                    category: c.slug,
                    subcategory: undefined,
                    ...(params.category === c.slug ? {} : CATEGORY_FILTERS),
                  })
                }
              >
                <CategoryIcon icon={c.icon} className="size-4 shrink-0" />
                {c.name}
              </button>
              {params.category === c.slug && (
                <ul className="mt-0.5 ml-6 space-y-0.5 border-l pl-2">
                  {c.subcategories.map((s) => (
                    <li key={s.slug}>
                      <button
                        type="button"
                        className={cn(
                          "w-full rounded-md px-2.5 py-1.5 text-left text-muted-foreground hover:bg-surface hover:text-foreground",
                          params.subcategory === s.slug && "font-semibold text-foreground",
                        )}
                        onClick={() =>
                          update({
                            subcategory: params.subcategory === s.slug ? undefined : s.slug,
                            ...(s.slug === CARS_SUBCATEGORY && params.subcategory !== s.slug ? {} : CAR_FILTERS),
                          })
                        }
                      >
                        {s.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div>
        <label className="mb-2 block text-sm font-semibold" htmlFor="county">
          Județ
        </label>
        <select
          id="county"
          className="field"
          value={params.county ?? ""}
          onChange={(e) => update({ county: e.target.value || undefined, city: undefined })}
        >
          <option value="">Toată țara</option>
          {COUNTIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>

      {params.county && <LocalityFilter county={params.county} params={params} update={update} />}

      <PriceFilter params={params} update={update} />

      <CategoryFilters params={params} update={update} />

      {!(category && ["imobiliare", "locuri-de-munca", "servicii", "animale"].includes(category.slug)) && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Stare</h3>
          <Segmented<"all" | "new" | "used">
            options={[
              { value: "all", label: "Toate" },
              { value: "new", label: "Nou" },
              { value: "used", label: "Folosit" },
            ]}
            value={params.condition ?? "all"}
            onValueChange={(c) => update({ condition: c === "all" ? undefined : c })}
            size="sm"
            className="w-full"
          />
        </div>
      )}
    </div>
  );
}

function SearchPage() {
  const params = Route.useSearch();
  const navigate = useNavigate({ from: "/search" });
  const [showFilters, setShowFilters] = useState(false);
  const [q, setQ] = useState(params.q ?? "");

  const update = (patch: Partial<SearchParams>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const { results, status, loadMore } = usePaginatedQuery(
    api.listings.search,
    {
      q: params.q,
      category: params.category,
      subcategory: params.subcategory,
      county: params.county,
      condition: params.condition,
      minPrice: params.minPrice,
      maxPrice: params.maxPrice,
      minYear: params.minYear,
      maxYear: params.maxYear,
      maxMileage: params.maxMileage,
      fuel: params.fuel,
      gearbox: params.gearbox,
      minRooms: params.minRooms,
      minArea: params.minArea,
      maxArea: params.maxArea,
      make: params.make,
      model: params.model,
      city: params.city,
      sort: params.sort,
    },
    { initialNumItems: PAGE_SIZE },
  );
  // Until the first page arrives live, the one index.html asked for (only on /search with no filters).
  const firstPageLoading = status === "LoadingFirstPage";
  const early = useFirstView<{ page: typeof results }>("search", firstPageLoading ? undefined : results);
  const shown = firstPageLoading ? early?.page : results;
  const { sort: _sort, ...countArgs } = params;
  const total = useQuery(api.listings.searchCount, showFilters ? countArgs : "skip");

  const chips: { label: string; clear: Partial<SearchParams> }[] = [];
  if (params.q) chips.push({ label: `„${params.q}”`, clear: { q: undefined } });
  if (params.category)
    chips.push({
      label: categoryName(params.category),
      clear: { category: undefined, subcategory: undefined, ...CATEGORY_FILTERS },
    });
  if (params.category && params.subcategory)
    chips.push({
      label: subcategoryName(params.category, params.subcategory),
      clear: { subcategory: undefined, ...CAR_FILTERS },
    });
  if (params.make) chips.push({ label: params.make, clear: CAR_FILTERS });
  if (params.make && params.model) chips.push({ label: params.model, clear: { model: undefined } });
  if (params.county) chips.push({ label: params.county, clear: { county: undefined, city: undefined } });
  if (params.county && params.city)
    chips.push({
      // București is a county and a town: two chips must not read the same.
      label: params.city === params.county ? `orașul ${params.city}` : params.city,
      clear: { city: undefined },
    });
  if (params.minPrice !== undefined)
    chips.push({ label: `de la ${formatPrice(params.minPrice)}`, clear: { minPrice: undefined } });
  if (params.maxPrice !== undefined)
    chips.push({
      label: params.maxPrice === 0 ? "Gratuite" : `până la ${formatPrice(params.maxPrice)}`,
      clear: { maxPrice: undefined },
    });
  if (params.condition)
    chips.push({ label: params.condition === "new" ? "Nou" : "Folosit", clear: { condition: undefined } });
  if (params.minYear !== undefined) chips.push({ label: `din ${params.minYear}`, clear: { minYear: undefined } });
  if (params.maxYear !== undefined) chips.push({ label: `până în ${params.maxYear}`, clear: { maxYear: undefined } });
  if (params.maxMileage !== undefined)
    chips.push({ label: `max. ${formatNumber(params.maxMileage)} km`, clear: { maxMileage: undefined } });
  if (params.fuel) chips.push({ label: params.fuel, clear: { fuel: undefined } });
  if (params.gearbox) chips.push({ label: `Cutie ${params.gearbox.toLowerCase()}`, clear: { gearbox: undefined } });
  if (params.minRooms) chips.push({ label: `${params.minRooms}+ camere`, clear: { minRooms: undefined } });
  if (params.minArea !== undefined) chips.push({ label: `de la ${params.minArea} m²`, clear: { minArea: undefined } });
  if (params.maxArea !== undefined)
    chips.push({ label: `până la ${params.maxArea} m²`, clear: { maxArea: undefined } });

  const title =
    params.make && params.make !== OTHER_MAKE
      ? [params.make, params.model].filter(Boolean).join(" ")
      : params.subcategory && params.category
        ? subcategoryName(params.category, params.subcategory)
        : params.category
          ? categoryName(params.category)
          : params.q
            ? `Rezultate pentru „${params.q}”`
            : "Toate anunțurile";

  return (
    <div className="container-page py-4 sm:py-6">
      <form
        className="mb-5 flex gap-2"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          rememberSearch(q);
          void update({ q: q.trim() || undefined });
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-[1.125rem] -translate-y-1/2 text-muted-foreground" />
          <input
            className="field pl-10"
            placeholder="Ce cauți?"
            aria-label="Caută"
            enterKeyHint="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary px-6">
          Caută
        </button>
      </form>

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <aside className="hidden lg:block">
          <div className="panel p-5 lg:sticky lg:top-20">
            <Filters params={params} update={update} />
          </div>
        </aside>
        <Modal open={showFilters} onClose={() => setShowFilters(false)} className="lg:hidden">
          <SheetCard
            className="max-h-[92dvh] overflow-y-auto pb-0 [&>div:last-child]:sticky [&>div:last-child]:bottom-0 [&>div:last-child]:-mx-5 [&>div:last-child]:border-t [&>div:last-child]:border-border [&>div:last-child]:bg-card [&>div:last-child]:px-5 [&>div:last-child]:pt-3 [&>div:last-child]:pb-[max(1rem,env(safe-area-inset-bottom))]"
            title={
              <span className="flex items-center justify-between">
                Filtre
                <Link
                  to="/search"
                  search={{ q: params.q }}
                  data-modal-skip
                  className="text-sm font-semibold text-brand-ink"
                  onClick={() => setShowFilters(false)}
                >
                  Resetează
                </Link>
              </span>
            }
            footer={
              <button
                type="button"
                data-modal-skip
                className="btn btn-primary btn-lg w-full"
                onClick={() => setShowFilters(false)}
              >
                <SlidersHorizontal />
                {total === undefined
                  ? "Arată anunțurile"
                  : total.count === 0
                    ? "Niciun anunț"
                    : `Arată ${formatNumber(total.count)}${total.capped ? "+" : ""} ${total.count === 1 ? "anunț" : "anunțuri"}`}
              </button>
            }
          >
            <Filters params={params} update={update} />
          </SheetCard>
        </Modal>

        <div>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h1 className="mr-auto text-heading font-semibold">{title}</h1>
            <SaveSearchButton params={params} />
            <button type="button" className="chip chip-sm lg:hidden" onClick={() => setShowFilters(true)}>
              <SlidersHorizontal /> Filtre{chips.length > 0 ? ` · ${chips.length}` : ""}
            </button>
            <select
              aria-label="Sortează"
              className="field h-8 w-auto rounded-full pl-3 text-xs"
              // No sort in the URL means the default: by relevance for a search for words, newest first otherwise.
              value={params.sort ?? (params.q ? "relevance" : "newest")}
              onChange={(e) => {
                const sort = e.target.value;
                const isDefault = sort === "relevance" || (sort === "newest" && !params.q);
                void update({ sort: isDefault ? undefined : (sort as SearchParams["sort"]) });
              }}
            >
              {params.q && <option value="relevance">Cele mai relevante</option>}
              <option value="newest">Cele mai noi</option>
              <option value="price_asc">Preț crescător</option>
              <option value="price_desc">Preț descrescător</option>
            </select>
          </div>

          {chips.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {chips.map((c) => (
                <button
                  // What the chip clears names it: two filters can read the same (an address can say anything).
                  key={Object.keys(c.clear).join(",")}
                  type="button"
                  onClick={() => {
                    if ("q" in c.clear) setQ("");
                    void update(c.clear);
                  }}
                  className="chip chip-sm chip-active"
                >
                  {c.label} <X className="size-3" />
                </button>
              ))}
              <Link
                to="/search"
                search={{}}
                onClick={() => setQ("")}
                className="text-xs text-muted-foreground hover:underline"
              >
                Șterge filtrele
              </Link>
            </div>
          )}

          {shown === undefined ? (
            <ListingGridSkeleton />
          ) : shown.length === 0 ? (
            <EmptyState
              icon={<SearchX />}
              title="Niciun anunț găsit"
              action={
                chips.length > 0 ? (
                  <Link to="/search" search={{}} onClick={() => setQ("")} className="btn btn-primary">
                    Șterge filtrele
                  </Link>
                ) : undefined
              }
            >
              Încearcă alte cuvinte sau scoate câteva filtre.
            </EmptyState>
          ) : (
            <>
              {/* Keeps the heading order h1, h2, h3 for the cards' titles. */}
              <h2 className="sr-only">Rezultate</h2>
              <ListingGrid listings={shown} inFirstView />
              <div className="mt-6 flex justify-center">
                {status === "CanLoadMore" && (
                  <button type="button" className="btn btn-secondary" onClick={() => loadMore(PAGE_SIZE)}>
                    Mai multe anunțuri
                  </button>
                )}
                {status === "LoadingMore" && <span className="text-sm text-muted-foreground">Se încarcă...</span>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
