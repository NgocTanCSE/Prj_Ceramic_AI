import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const CATALOG_GROUPS = ['vase', 'mug', 'bowl', 'plate'];

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function aspectOf(product) {
  const dims = product?.aiDeconstructed?.dimensions;
  if (typeof dims !== 'string') return null;
  const numbers = dims.match(/\d+(?:[.,]\d+)?/g);
  if (!numbers || numbers.length < 2) return null;
  const values = numbers.slice(0, 2).map((n) => Number(n.replace(',', '.')));
  if (!values.every((v) => Number.isFinite(v) && v > 0)) return null;
  return Math.max(values[0], values[1]) / Math.min(values[0], values[1]);
}

export function loadCatalog() {
  const raw = readJson('catalog.json', { products: [] });
  const products = (raw.products || []).map((item) => {
    const type = item.category || item.aiDeconstructed?.base3DType || 'vase';
    const image = item.image || `/assets/products/${item.id}.png`;
    return {
      ...item,
      type,
      category: type,
      image,
      thumbnail: item.thumbnail || image,
      imageUrl: image,
      processedImageUrl: `/api/products/${item.id}/image?variant=processed`,
      dimensionsSource: 'reference',
      dimensionAspect: aspectOf(item),
    };
  });

  return {
    generatedAt: raw.generatedAt || null,
    totalCount: products.length,
    categories: CATALOG_GROUPS,
    products,
  };
}

export const catalog = loadCatalog();

export function findProduct(id) {
  return catalog.products.find((p) => p.id === id) || null;
}

export function productImagePath(id, variant = 'processed') {
  const safe = path.basename(String(id));
  const folder = variant === 'raw' ? 'processed' : 'processed';
  return path.join(DATA_DIR, folder, `${safe}.png`);
}
