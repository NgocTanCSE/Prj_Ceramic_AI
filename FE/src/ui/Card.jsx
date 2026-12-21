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

import React, { useState } from 'react';
import { useCart } from '../contexts/CartContext';
import { useToast } from '../contexts/ToastContext';
import { useDesign } from '../contexts/DesignContext';
import { useNavigation } from '../contexts/NavigationContext';
import { cn } from '../lib/utils';

export default function Card({
  children,
  variant = 'default',
  padding = 'md',
  className = '',
  hover = false,
  onClick,
  ...rest
}) {
  const variantClasses = {
    default: 'bg-ceramic-paper border border-ceramic-border shadow-paper',
    elevated: 'bg-ceramic-paper border border-ceramic-border shadow-card',
    interactive: 'bg-ceramic-paper border border-ceramic-border shadow-paper hover:border-ceramic-terracotta hover:shadow-card-hover cursor-pointer',
    glass: 'bg-ceramic-cream/90 backdrop-blur-md border border-ceramic-border',
  };

  const paddingClasses = {
    sm: 'p-4',
    md: 'p-6',
    lg: 'p-8',
    xl: 'p-10',
    none: 'p-0',
  };

  return (
    <div
      className={cn(
        variantClasses[variant],
        paddingClasses[padding],
        hover && 'hover-lift',
        className
      )}
      onClick={onClick}
      {...rest}
    >
      {children}
    </div>
  );
}

Card.Header = function CardHeader({ children, className = '' }) {
  return <div className={cn('mb-4', className)}>{children}</div>;
};

Card.Body = function CardBody({ children, className = '' }) {
  return <div className={cn('space-y-3', className)}>{children}</div>;
};

Card.Footer = function CardFooter({ children, className = '' }) {
  return <div className={cn('mt-4 border-t border-ceramic-border pt-4', className)}>{children}</div>;
};

export function ProductCard({ product, index, onSelect }) {
  const [imgError, setImgError] = useState(false);
  const fallbackImg = 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=600&q=80';

  const { addItem } = useCart();
  const { showToast } = useToast();
  const { setSelectedProduct, setModelType } = useDesign();
  const { setActiveTab } = useNavigation();

  const displayPrice = product.formattedPrice || (product.price ? product.price.toLocaleString('vi-VN') + ' ₫' : 'Liên hệ');
  const ratingValue = Number(product.rating || 5).toFixed(1);
  const reviews = product.reviewCount || 10;

  const handleAddToCart = (e) => {
    e?.stopPropagation();
    addItem({
      id: product.id || product.slug || `PROD-${Date.now()}`,
      name: product.name,
      price: Number(product.price) || 1320000,
      image: product.image || product.thumbnail || fallbackImg,
      modelType: product.type || 'vase',
      glazeName: product.glaze || 'Men Cổ Truyền Thống',
      glazeColor: product.glazeHex || '#2A6B5C',
      customText: '',
      isPreMade: true,
    });
    showToast(`Đã thêm "${product.name}" vào giỏ hàng!`);
  };

  const handleAddToSchedule = (e) => {
    e?.stopPropagation();
    // Booking flow only needs the sample; it deliberately skips the 3D-design reset.
    if (setSelectedProduct) setSelectedProduct(product);
    if (setModelType) setModelType(product.type || product.modelType || 'vase');
    if (setActiveTab) setActiveTab('schedule');
    showToast(`Đã đưa "${product.name}" vào lịch đặt lịch ngắm mẫu!`);
  };

  return (
    <article
      className="hover-lift sheen group flex h-full flex-col justify-between overflow-hidden border border-ceramic-border bg-ceramic-paper shadow-paper"
    >
      <div className="relative aspect-[4/3] overflow-hidden border-b border-ceramic-border bg-ceramic-cream/50">
        <img
          src={imgError ? fallbackImg : (product.image || product.thumbnail)}
          alt={product.name}
          onError={() => setImgError(true)}
          className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
          loading="lazy"
        />
      </div>

      <div className="flex flex-1 flex-col justify-between space-y-3 p-4">
        <div className="space-y-1.5">
          <h3
            className="line-clamp-2 font-editorial text-base font-bold leading-snug text-ceramic-charcoal transition-colors group-hover:text-ceramic-terracotta"
            title={product.name}
          >
            {product.name}
          </h3>

          {product.tag && (
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ceramic-slate/90">
              {product.tag}
            </div>
          )}

          <div className="flex items-center gap-1.5 pt-0.5 font-mono text-xs text-ceramic-slate">
            <span className="text-sm leading-none text-ceramic-terracotta">★</span>
            <span className="font-semibold text-ceramic-charcoal">{ratingValue}</span>
            <span className="text-[11px] text-ceramic-slate/70">({reviews} đánh giá)</span>
          </div>
        </div>

        <div className="space-y-3 border-t border-ceramic-border pt-3">
          <div className="flex items-baseline gap-2">
            <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-wider text-ceramic-slate">Giá gốm:</span>
            <span className="truncate font-editorial text-base font-bold leading-tight text-ceramic-terracotta sm:text-lg">
              {displayPrice}
            </span>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={onSelect}
              title="Đưa phôi vào Bàn Xoay 3D để tùy biến hoa văn & khắc chữ"
              className="w-full rounded-full bg-ceramic-terracotta px-3.5 py-2 text-center text-xs font-medium text-ceramic-paper shadow-paper transition-all duration-200 hover:bg-ceramic-terracotta/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 active:scale-95"
            >
              Nạp vào 3D
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleAddToCart}
                title="Thêm sản phẩm thành phẩm vào giỏ hàng để đặt mua ngay"
                className="flex items-center justify-center gap-1.5 rounded-full border border-ceramic-terracotta px-2.5 py-1.5 text-xs font-medium text-ceramic-terracotta shadow-paper transition-all duration-200 hover:bg-ceramic-terracotta hover:text-ceramic-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 active:scale-95"
              >
                <svg className="h-3.5 w-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                </svg>
                <span className="truncate">+ Giỏ</span>
              </button>

              <button
                type="button"
                onClick={handleAddToSchedule}
                title="Đặt lịch ngắm mẫu gốm trực tiếp tại xưởng — hệ thống sẽ chuyển đến trang đặt lịch"
                className="flex items-center justify-center gap-1.5 rounded-full border border-ceramic-terracotta px-2.5 py-1.5 text-xs font-medium text-ceramic-terracotta shadow-paper transition-all duration-200 hover:bg-ceramic-terracotta hover:text-ceramic-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 active:scale-95"
              >
                <svg className="h-3.5 w-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 9h12m-6 6h.01M9 18a3 3 0 100-6 3 3 0 000 6z" />
                </svg>
                <span className="truncate">Đặt lịch</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

Card.Product = ProductCard;
