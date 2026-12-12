import { getCategory, getSubcategory, OTHER_MAKE } from "./constants";

/** Lowercase without diacritics, so "bicicleta" finds "bicicletă" and "iasi" finds "Iași". */
export function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Words people type for a subcategory that its listings rarely spell out: a Corolla's listing
 * says "Corolla", and its buyer types "masina". Without diacritics, as `normalize` leaves them.
 */
const EXTRA_WORDS: Record<string, string> = {
  "apartamente-vanzare": "apartament garsoniera bloc",
  "apartamente-inchiriere": "apartament garsoniera bloc chirie inchiriez",
  case: "casa vila",
  terenuri: "teren",
  "spatii-comerciale": "spatiu comercial birou hala",
  autoturisme: "masina masini auto automobil",
  motociclete: "motocicleta moto scuter",
  "piese-auto": "piese piesa",
  rulote: "rulota autorulota",
  ambarcatiuni: "barca ambarcatiune",
  telefoane: "telefon mobil smartphone",
  laptopuri: "laptop calculator pc",
  "tv-audio": "televizor tv boxe",
  foto: "aparat foto camera",
  console: "consola joc jocuri",
  electrocasnice: "electrocasnic",
  mobila: "mobilier",
  decoratiuni: "decor",
  bricolaj: "scule unelte",
  "haine-dama": "haine femei",
  incaltaminte: "pantofi papuci",
  "haine-copii": "haine copil",
  jucarii: "jucarie",
  carucioare: "carucior",
  biciclete: "bicicleta",
  carti: "carte",
  caini: "caine catel",
  pisici: "pisica",
  "full-time": "job angajare loc de munca",
  "part-time": "job angajare loc de munca",
  freelance: "job colaborare",
};

type Searched = {
  title: string;
  description: string;
  city: string;
  county: string;
  category: string;
  subcategory: string;
  fuel?: string;
  gearbox?: string;
  make?: string;
  model?: string;
};

/**
 * What the full text index reads for a listing (`listings.searchText`): its words, where it is and
 * what it is, without diacritics. The query is normalized the same way (convex/listings.ts), so a
 * search typed without diacritics, for a county or for a category's name finds the listing.
 */
export function buildSearchText(l: Searched) {
  // A name's joining words ("de", "și") would make every listing of the category match them.
  const names = `${getSubcategory(l.category, l.subcategory)?.name ?? ""} ${getCategory(l.category)?.name ?? ""}`
    .split(/[\s,]+/)
    .filter((word) => word.length > 2);
  // "Altă marcă" is not a make to find a car by.
  const make = l.make === OTHER_MAKE ? undefined : l.make;
  return normalize(
    [l.title, l.description, l.city, l.county, ...names, EXTRA_WORDS[l.subcategory], l.fuel, l.gearbox, make, l.model]
      .filter(Boolean)
      .join(" "),
  );
}
