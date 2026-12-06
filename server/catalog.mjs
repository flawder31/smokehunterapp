// Каталог: библиотека из src/catalog-library.json + товары, созданные в админ-панели.
import fs from "node:fs";
import { config } from "./config.mjs";

export const categories = {
  vapes: "Электронные сигареты",
  cartridges: "Картриджи",
  tobacco: "Жевательный табак",
  liquids: "Жидкости",
};

export const categoryIds = Object.keys(categories);

// Эти разделы пока не продаются — показываем плашку «Скоро».
export const comingSoonCategories = ["tobacco", "liquids"];

export function isCategory(value) {
  return Object.prototype.hasOwnProperty.call(categories, value);
}

export function isComingSoon(category) {
  return comingSoonCategories.includes(category);
}

let libraryCache = null;

export function loadLibrary() {
  if (libraryCache) return libraryCache;
  try {
    const raw = fs.readFileSync(config.catalogFile, "utf8");
    const parsed = JSON.parse(raw);
    libraryCache = parsed.map((entry) => ({
      id: entry.id,
      name: entry.name,
      brand: entry.brand ?? entry.name.split(/\s+/)[0],
      category: isCategory(entry.category) ? entry.category : "vapes",
      description: entry.description ?? "",
      image: entry.image ?? null,
      keywords: entry.keywords ?? "",
      color: entry.color ?? "#baff29",
    }));
  } catch (error) {
    console.error(`[catalog] не удалось прочитать ${config.catalogFile}: ${error.message}`);
    libraryCache = [];
  }
  return libraryCache;
}

export function buildCatalog(store) {
  const overrides = store?.data.productOverrides ?? {};
  const products = [
    ...loadLibrary().map((product) => ({ ...product, ...(overrides[product.id] ?? {}) })),
    ...(store?.data.products ?? []),
  ];
  return products.filter((product) => !isComingSoon(product.category));
}

export function findProduct(store, idOrName) {
  const needle = String(idOrName ?? "").trim().toLowerCase();
  if (!needle) return null;
  return buildCatalog(store).find(
    (product) =>
      product.id.toLowerCase() === needle ||
      product.name.trim().toLowerCase() === needle,
  ) ?? null;
}

export function catalogPayload(store) {
  return {
    categories,
    categoryIds,
    comingSoonCategories,
    hasPrices: false,
    products: buildCatalog(store),
  };
}
