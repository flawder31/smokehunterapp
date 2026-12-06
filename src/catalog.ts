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

const flavorWords: Record<string, string> = {
  berry: "ягоды", soda: "газировка", ice: "лёд", blackcurrant: "чёрная смородина",
  pomegranate: "гранат", cranberry: "клюква", lemon: "лимон", granatovii: "гранатовый",
  vsplesk: "всплеск", jasmin: "жасмин", malina: "малина", juicy: "сочный", lychee: "личи",
  kislaya: "кислая", ejevika: "ежевика", led: "лёд", kislii: "кислый",
  vinograd: "виноград", kisloe: "кислое", yabloko: "яблоко", kiwi: "киви", ananas: "ананас",
  persik: "персик", marakuya: "маракуйя", guava: "гуава", ledianoi: "ледяной", arbuz: "арбуз",
  lime: "лайм", mint: "мята", limoncello: "лимончелло", passion: "маракуйя", fruit: "фрукт",
  perechnaya: "перечная", miata: "мята", smorodina: "смородина", wild: "лесные", berries: "ягоды",
  aksu: "аксу", ananasmarakujya: "ананас-маракуйя", apelsinovijsok: "апельсиновый сок",
  klubnichnoemoloko: "клубничное молоко", klubnika: "клубника", banan: "банан", limonad: "лимонад",
  oblepiha: "облепиха", tropicheskoemango: "тропическое манго", yagodnijdzhem: "ягодный джем",
  cherry: "вишня", mango: "манго", cola: "кола", peach: "персик", grapefruit: "грейпфрут",
  pineapple: "ананас", coconut: "кокос", watermelon: "арбуз", strawberry: "клубника",
};

export function displayProductName(name: string) {
  return name.replace(/( — )(.*)$/u, (_full, separator: string, flavor: string) => {
    const localized = flavor
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .split(/[ _-]+/)
      .map((word) => flavorWords[word.toLowerCase()] ?? word)
      .join(" ");
    return `${separator}${localized.charAt(0).toUpperCase()}${localized.slice(1)}`;
  });
}

export function displayProductDescription(product: Product) {
  if (product.description) return product.description;
  const kind = product.category === "cartridges" ? "Картридж" : "Электронная сигарета";
  return `${kind} ${displayProductName(product.name)}. Вкус ${displayProductName(product.name).split(" — ")[1] ?? "классический"}. Уточните наличие и актуальную стоимость у менеджера.`;
}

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
