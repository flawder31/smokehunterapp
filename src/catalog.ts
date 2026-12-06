import library from "./catalog-library.json";

export const categories = {
  vapes: "Электронные сигареты",
  cartridges: "Картриджи",
  tobacco: "Жевательный табак",
  liquids: "Жидкости",
} as const;

export type Category = keyof typeof categories;
export const categoryIds = Object.keys(categories) as Category[];
export type Metrics = { strength: number; sweetness: number; cold: number };
export type Product = {
  id: string;
  name: string;
  category: Category;
  brand: string;
  description: string;
  metrics?: Metrics;
  nicotine?: number;
  color?: string;
  image?: string | null;
  keywords?: string;
  price?: number | null;
};

/** Formats catalog prices consistently in the admin UI and product cards. */
export function formatPrice(price: number | null | undefined, currency = "RUB") {
  if (price === null || price === undefined || !Number.isFinite(price)) {
    return "Цена по запросу";
  }
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(price);
}

// Backward-compatible alias for existing UI code using the lowercase name.
export const formatprice = formatPrice;

export function isCategory(value: string): value is Category {
  return Object.prototype.hasOwnProperty.call(categories, value);
}

export const libraryProducts: Product[] = library.map((entry) => ({
  ...entry,
  category: isCategory(entry.category) ? entry.category : "vapes",
  description: "",
}));

export function isComingSoon(category: string) {
  return category === "tobacco" || category === "liquids";
}

export function normalizeSearch(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const russianLetters = "абвгдежзийклмнопрстуфхцчшщъыьэюя";
const latinLetters = [
  "a", "b", "v", "g", "d", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o",
  "p", "r", "s", "t", "u", "f", "h", "ts", "ch", "sh", "sch", "", "y", "", "e", "yu", "ya",
];

function transliterate(word: string) {
  return word.replace(/[а-я]/g, (letter) => latinLetters[russianLetters.indexOf(letter)]);
}

export function matchesSearch(product: Product, terms: string[]) {
  const text = normalizeSearch([
    product.name, product.brand, categories[product.category], product.keywords, product.description,
  ].join(" "));
  const compact = text.replace(/ /g, "");
  const latin = transliterate(compact);
  return terms.every((term) => {
    const latinTerm = transliterate(term);
    return compact.includes(term) || (latinTerm !== "" && latin.includes(latinTerm));
  });
}
