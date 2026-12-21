// Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import ecommerceData from './ecommerce_pottery_products.json';

const BE_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

export const CATEGORY_LABELS = {
  vase: 'Bình hoa dáng khí',
  mug: 'Ly & Cốc vuốt tay',
  bowl: 'Bát trà & Bát cơm',
  plate: 'Đĩa mỹ nghệ',
};

export function mapProduct(item) {
  const baseType = item.category || item.type || item.aiDeconstructed?.base3DType || 'vase';
  const image = item.image || item.thumbnail || `/assets/products/${item.id}.png`;

  return {
    id: item.id,
    name: item.name,
    slug: item.id,
    category: baseType,
    type: baseType,
    price: item.price,
    formattedPrice: item.formattedPrice,
    dimensions: item.aiDeconstructed?.dimensions || item.dimensions || 'Chưa có tham chiếu xưởng',
    dimensionsSource: item.dimensionsSource || 'reference',
    volume: item.aiDeconstructed?.volume || item.volume || '—',
    clayType: item.aiDeconstructed?.recommendedClay || item.clayType || 'Đất sét Tân Vạn pha cát thạch anh',
    firingTemp: item.aiDeconstructed?.firingTemp || item.firingTemp || '1200°C',
    wallThickness: item.aiDeconstructed?.wallThickness || item.wallThickness || '5.5 - 6.5mm',
    shrinkageRate: item.aiDeconstructed?.shrinkageRate || item.shrinkageRate || '10% (Ủ lò rồng)',
    craftDifficulty: item.aiDeconstructed?.craftDifficulty || item.craftDifficulty || 'Bàn xoay thủ công',
    estimatedCraftTime: item.aiDeconstructed?.estimatedCraftTime || item.estimatedCraftTime || '60 - 90 phút',
    image,
    thumbnail: item.thumbnail || image,
    difficulty: item.aiDeconstructed?.craftDifficulty || 'Dễ tạo hình',
    tag: item.tag || 'Gốm mỹ nghệ',
    description:
      item.vietnameseArtisanStory
      || item.description
      || 'Tiêu bản đối chiếu thực tế từ dữ liệu xưởng gốm.',
    recommendedGlazes: item.recommendedGlazes || [],
    craftOptions: item.craftOptions || null,
    aiDeconstructed: item.aiDeconstructed || null,
    rating: item.rating || 5,
    reviewCount: item.reviewCount || 10,
    isRealEcommerce: true,
  };
}

export const BUNDLED_PRODUCTS = (ecommerceData.products || []).map(mapProduct);
export const PRODUCTS = BUNDLED_PRODUCTS;
export const SIGNATURE_PRODUCTS = [];

export const MODEL_LABELS = {
  mug: 'Ly Cốc Vuốt Tay',
  vase: 'Bình Dáng Khí',
  bowl: 'Bát Trà & Bát Cơm',
  plate: 'Đĩa Mỹ Nghệ Chạm Lộng',
};

export async function loadProducts(timeoutMs = 4000) {
  try {
    const res = await fetch(`${BE_BASE}/api/products`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { products: BUNDLED_PRODUCTS, categories: ecommerceData.categories || [], source: 'bundled' };
    const json = await res.json();
    const items = Array.isArray(json.data) ? json.data : [];
    if (!items.length) return { products: BUNDLED_PRODUCTS, categories: ecommerceData.categories || [], source: 'bundled' };
    return {
      products: items.map(mapProduct),
      categories: json.categories || ecommerceData.categories || [],
      source: 'backend',
    };
  } catch (_) {
    return { products: BUNDLED_PRODUCTS, categories: ecommerceData.categories || [], source: 'bundled' };
  }
}
