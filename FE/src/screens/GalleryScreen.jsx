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

import React, { useState, useEffect, useMemo } from 'react';
import { BUNDLED_PRODUCTS, loadProducts, CATEGORY_LABELS } from '../data/products';
import { ProductCard } from '../ui/Card';
import PageShell, { PageHeader } from '../components/PageShell';
import { useDesign } from '../contexts/DesignContext';
import { useNavigation } from '../contexts/NavigationContext';
import { useToast } from '../contexts/ToastContext';
import { useReveal, useCountUp } from '../motion';
import Icon from '../ui/Icon';

export default function GalleryScreen() {
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [products, setProducts] = useState(BUNDLED_PRODUCTS);
  const [categories, setCategories] = useState(['vase', 'mug', 'bowl', 'plate']);

  const { selectProductForDesign, setModelType } = useDesign();
  const { setActiveTab } = useNavigation();
  const { showToast } = useToast();

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => setIsLoading(false), 200);
    loadProducts().then((result) => {
      if (cancelled) return;
      setProducts(result.products);
      if (Array.isArray(result.categories) && result.categories.length) {
        setCategories(result.categories);
      }
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const gridRef = useReveal({ stagger: 55 }, [categoryFilter, isLoading]);

  const handleSelect = (product) => {
    if (selectProductForDesign) {
      selectProductForDesign(product);
    } else if (setModelType) {
      setModelType(product.type || 'vase');
    }
    showToast(`Đang nạp "${product.name}" vào Bàn Xoay 3D qua AI...`);
    setActiveTab('studio-3d');
  };

  const categoryTabs = useMemo(() => {
    const uniqueCategories = Array.from(
      new Set([...categories, ...products.map((p) => p.category)])
    ).filter(Boolean);

    const tabs = [
      { id: 'all', label: 'Toàn bộ phôi thực tế', count: products.length },
    ];

    uniqueCategories.forEach((catKey) => {
      const count = products.filter((p) => p.category === catKey).length;
      if (count > 0) {
        tabs.push({
          id: catKey,
          label: CATEGORY_LABELS[catKey] || (catKey.charAt(0).toUpperCase() + catKey.slice(1)),
          count,
        });
      }
    });

    return tabs;
  }, [categories, products]);

  const displayItems =
    categoryFilter === 'all'
      ? products
      : products.filter((item) => item.category === categoryFilter);

  const animatedCount = useCountUp(displayItems.length, { duration: 420 });

  return (
    <div ref={gridRef} className="w-full bg-ceramic-paper">
      <PageShell className="py-14 lg:py-20">
        <PageHeader
          className="reveal"
          level={1}
          eyebrow="Thư viện phôi gốm"
          title="Phôi gốm thực tế & tác phẩm tuyển"
          dek="Danh mục sinh trực tiếp từ dữ liệu xưởng: bình hoa, ly cốc, bát chén, đĩa mỹ nghệ và tượng đắp tay."
          actions={
            <span className="font-mono text-[11px] uppercase tracking-wider text-ceramic-slate tabular-nums">
              Hiện có {animatedCount} mẫu gốm
            </span>
          }
        />

        <div
          className="reveal mt-8 flex flex-wrap items-center gap-2"
          role="tablist"
          aria-label="Lọc danh mục"
        >
          {categoryTabs.map((tab) => {
            const isActive = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls="gallery-grid"
                onClick={() => setCategoryFilter(tab.id)}
                className={`
                  link-sweep flex items-center gap-2 rounded-xl border px-3.5 py-1.5 font-mono text-xs transition-all duration-200 active:scale-95
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                  ${isActive
                    ? 'border-ceramic-terracotta bg-ceramic-terracotta font-medium text-ceramic-paper shadow-paper'
                    : 'border-ceramic-border bg-ceramic-paper text-ceramic-slate hover:-translate-y-0.5 hover:border-ceramic-terracotta hover:text-ceramic-charcoal'
                  }
                `}
              >
                <span>{tab.label}</span>
                <span className={`text-[10px] ${isActive ? 'text-ceramic-paper/80' : 'text-ceramic-slate/60'}`}>
                  [{String(tab.count).padStart(2, '0')}]
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-8">
          {isLoading ? (
            <div className="animate-fade-in">
              <ProductGridSkeleton count={8} />
            </div>
          ) : (
            <div
              id="gallery-grid"
              key={categoryFilter}
              className="swap-enter grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8 2xl:grid-cols-4"
            >
              {displayItems.map((p, index) => (
                <div key={p.id || p.slug} className="reveal h-full" data-reveal-step={index % 8}>
                  <ProductCard
                    product={p}
                    index={index}
                    onSelect={() => handleSelect(p)}
                  />
                </div>
              ))}
            </div>
          )}

          {!isLoading && displayItems.length === 0 && (
            <div className="animate-scale-in border border-dashed border-ceramic-border bg-ceramic-paper p-8 py-24 text-center">
              <Icon name="search" size={22} className="mx-auto mb-3 text-ceramic-slate/50" />
              <h3 className="font-editorial text-lg font-bold text-ceramic-charcoal">Không tìm thấy tiêu bản</h3>
              <p className="mt-1 text-xs text-ceramic-slate">Không có mẫu nào tương ứng trong bộ lọc đã chọn.</p>
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className="mt-4 rounded-xl border border-ceramic-terracotta px-4 py-2 font-mono text-xs text-ceramic-terracotta transition-all duration-200 hover:bg-ceramic-terracotta hover:text-ceramic-paper active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
              >
                Xem toàn bộ phôi
              </button>
            </div>
          )}
        </div>
      </PageShell>
    </div>
  );
}

function ProductGridSkeleton({ count = 8 }) {
  const placeholders = Array.from({ length: Math.min(count, 8) });

  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8 2xl:grid-cols-4">
      {placeholders.map((_, i) => (
        <div key={i} className="border border-ceramic-border bg-ceramic-paper">
          <div className="aspect-[4/3] border-b border-ceramic-border skeleton" />
          <div className="space-y-3 p-5">
            <div className="h-5 w-3/4 rounded skeleton" />
            <div className="h-3 w-full rounded skeleton" />
            <div className="h-3 w-2/3 rounded skeleton" />
            <div className="mt-4 h-10 w-full rounded-full skeleton" />
          </div>
        </div>
      ))}
    </div>
  );
}
