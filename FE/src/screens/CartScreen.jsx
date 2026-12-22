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

import React, { useEffect, useRef, useState } from 'react';
import { useCart } from '../contexts/CartContext';
import { useDesign } from '../contexts/DesignContext';
import { useNavigation } from '../contexts/NavigationContext';
import { useToast } from '../contexts/ToastContext';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import { MODEL_LABELS } from '../data/products';
import PageShell, { PageHeader } from '../components/PageShell';
import { useReveal, useCountUp } from '../motion';

export default function CartScreen() {
  const revealRef = useReveal({ stagger: 60 });
  const [removingId, setRemovingId] = useState(null);
  const removeTimerRef = useRef(null);

  useEffect(() => () => {
    if (removeTimerRef.current) window.clearTimeout(removeTimerRef.current);
  }, []);

  const {
    items,
    totalItems,
    selectedItems,
    selectedIds,
    selectedTotalPrice,
    selectedTotalItems,
    toggleSelectItem,
    selectAll,
    deselectAll,
    isItemSelected,
    updateQuantity,
    removeItem,
    removeSelectedItems,
    clearCart,
  } = useCart();

  const {
    setModelType,
    setGlazeColor,
    setGlazeName,
    setPattern,
    setPatternImage,
    setPatternTransform,
    setCustomText,
    setTextTransform,
    setCustomLathePoints,
    activateStudioDesign,
  } = useDesign();
  const { setActiveTab } = useNavigation();
  const { showToast } = useToast();

  const animatedTotal = useCountUp(selectedTotalPrice);
  const isAllSelected = items.length > 0 && selectedIds.length === items.length;

  const handleRemoveItem = (item) => {
    if (removingId) return;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finish = () => {
      removeTimerRef.current = null;
      removeItem(item.id);
      setRemovingId(null);
      showToast(`Đã xóa "${item.name}" khỏi giỏ hàng!`);
    };
    if (reduced) {
      finish();
      return;
    }
    setRemovingId(item.id);
    removeTimerRef.current = window.setTimeout(finish, 230);
  };

  const handleProceedToCheckout = () => {
    if (selectedItems.length === 0) {
      showToast('Vui lòng chọn ít nhất một sản phẩm để thanh toán!', 'error');
      return;
    }
    setActiveTab('checkout');
  };

  const handleEditInStudio = (item) => {
    if (item.modelType) setModelType(item.modelType);
    if (item.glazeColor) setGlazeColor(item.glazeColor);
    if (item.glazeName) setGlazeName(item.glazeName);
    if (item.pattern) setPattern(item.pattern);
    if (item.patternImage !== undefined) setPatternImage(item.patternImage);
    if (item.patternTransform) setPatternTransform(item.patternTransform);
    if (item.customText !== undefined) setCustomText(item.customText);
    if (item.textTransform) setTextTransform(item.textTransform);
    if (item.customLathePoints !== undefined) setCustomLathePoints(item.customLathePoints);
    if (activateStudioDesign) activateStudioDesign();
    setActiveTab('studio-3d');
    showToast('Đã nạp lại thiết kế vào Bàn Xoay 3D để tùy biến!');
  };

  return (
    <div ref={revealRef} className="min-h-full bg-ceramic-paper">
      <PageShell className="py-14 lg:py-20">
        <PageHeader
          className="reveal"
          level={1}
          eyebrow="Phiếu chọn phôi"
          title="Giỏ Phôi & Thiết Kế Gốm"
          dek="Tích chọn từng món để gửi xưởng chế tác, hoặc mở lại bản vẽ 3D để chỉnh sửa trước khi đặt."
        />

        {items.length === 0 ? (
          <div className="swap-enter mx-auto mt-10 max-w-xl space-y-6 rounded-2xl border border-dashed border-ceramic-border/80 bg-ceramic-cream/40 p-8 py-20 text-center">
            <div className="space-y-2">
              <h3 className="font-editorial text-2xl font-bold text-ceramic-charcoal">
                Giỏ phôi hiện đang trống
              </h3>
              <p className="mx-auto max-w-sm font-body text-xs text-ceramic-slate">
                Bạn chưa thêm mẫu gốm nào vào giỏ. Hãy chọn một tác phẩm từ Thư viện mẫu hoặc tự tay phối men trên Bàn Xoay 3D.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Button variant="primary" size="sm" onClick={() => setActiveTab('gallery')}>
                Khám phá Thư viện mẫu
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setActiveTab('studio-3d')}>
                Tạo phôi trên Studio 3D
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-10 grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
            <div className="space-y-4 lg:col-span-8">
              <div className="flex items-center justify-between rounded-xl border border-ceramic-border bg-ceramic-paper px-4 py-3 font-mono text-xs shadow-paper">
                <label className="flex cursor-pointer select-none items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    onChange={(e) => {
                      if (e.target.checked) selectAll();
                      else deselectAll();
                    }}
                    className="h-4 w-4 cursor-pointer rounded accent-ceramic-terracotta"
                  />
                  <span className="font-semibold text-ceramic-charcoal">
                    Chọn tất cả ({items.length} sản phẩm)
                  </span>
                </label>

                <div className="flex items-center gap-3">
                  {selectedIds.length > 0 && selectedIds.length < items.length && (
                    <button
                      type="button"
                      onClick={removeSelectedItems}
                      className="cursor-pointer rounded text-[11px] text-state-error transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                    >
                      Xóa {selectedIds.length} mục đã chọn
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('Bạn có chắc muốn xóa tất cả sản phẩm khỏi giỏ hàng?')) {
                        clearCart();
                        showToast('Đã làm trống giỏ hàng!');
                      }
                    }}
                    className="cursor-pointer rounded text-[11px] text-ceramic-slate transition-colors hover:text-ceramic-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    Xóa tất cả
                  </button>
                </div>
              </div>

              <div className="hidden gap-4 border-b border-ceramic-border/60 px-5 py-2 font-mono text-[11px] uppercase tracking-wider text-ceramic-slate md:grid md:grid-cols-12">
                <div className="col-span-6">Sản phẩm & Chi tiết</div>
                <div className="col-span-2 text-center">Đơn giá</div>
                <div className="col-span-2 text-center">Số lượng</div>
                <div className="col-span-2 text-right">Thành tiền</div>
              </div>

              <div className="space-y-3">
                {items.map((item, index) => {
                  const isChecked = isItemSelected(item.id);
                  const modelName = MODEL_LABELS[item.modelType] || (item.modelType ? `Dáng ${item.modelType}` : 'Gốm Thủ Công');

                  return (
                    <div
                      key={item.id}
                      className={`reveal ${removingId === item.id ? 'cart-item-leaving' : ''}`}
                      data-reveal-step={index % 8}
                    >
                      <div
                        className={`
                          hover-lift rounded-2xl border p-4 shadow-paper sm:p-5
                          ${isChecked
                            ? 'border-ceramic-terracotta/60 bg-ceramic-paper ring-1 ring-ceramic-terracotta/20'
                            : 'border-ceramic-border opacity-80 hover:border-ceramic-slate/40'
                          }
                        `}
                      >
                        <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-12">
                          <div className="flex min-w-0 items-center gap-3 sm:gap-4 md:col-span-6">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelectItem(item.id)}
                              className="h-4 w-4 flex-shrink-0 cursor-pointer rounded accent-ceramic-terracotta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                              aria-label={`Chọn ${item.name}`}
                            />

                            <div className="group relative h-16 w-16 flex-shrink-0 overflow-hidden rounded-xl border border-ceramic-border bg-ceramic-cream sm:h-20 sm:w-20">
                              {item.image ? (
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
                                />
                              ) : (
                                <div className="flex h-full w-full flex-col items-center justify-center font-mono text-[10px] text-ceramic-slate/60">
                                  <span>PHÔI 3D</span>
                                </div>
                              )}

                              {item.glazeColor && (
                                <span
                                  className="absolute left-1.5 top-1.5 h-3 w-3 rounded-full border border-ceramic-paper"
                                  style={{ backgroundColor: item.glazeColor }}
                                  title={`Men: ${item.glazeName || item.glazeColor}`}
                                />
                              )}
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="rounded border border-ceramic-border/60 bg-ceramic-cream px-2 py-0.5 font-mono text-[10px] uppercase text-ceramic-slate">
                                  {modelName}
                                </span>
                                {item.isPreMade && (
                                  <span className="font-mono text-[10px] font-semibold text-ceramic-terracotta">
                                    Mẫu có sẵn
                                  </span>
                                )}
                              </div>

                              <h3 className="truncate font-editorial text-base font-bold leading-snug text-ceramic-charcoal sm:text-lg" title={item.name}>
                                {item.name}
                              </h3>

                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs text-ceramic-slate">
                                {item.glazeName && (
                                  <span>
                                    Men: <strong className="text-ceramic-charcoal">{item.glazeName}</strong>
                                  </span>
                                )}
                                {item.customText && (
                                  <span className="text-ceramic-terracotta">
                                    Dấu: <strong>"{item.customText}"</strong>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between font-mono text-xs md:col-span-2 md:flex-col md:justify-center md:items-center">
                            <span className="uppercase text-ceramic-slate md:hidden md:text-[10px]">Đơn giá:</span>
                            <span className="text-sm font-semibold text-ceramic-charcoal">
                              {(item.price || 0).toLocaleString('vi-VN')}₫
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-1 font-mono text-xs md:col-span-2 md:flex-col md:justify-center md:items-center">
                            <span className="uppercase text-ceramic-slate md:hidden md:text-[10px]">Số lượng:</span>
                            <div className="flex items-center overflow-hidden rounded-lg border border-ceramic-border bg-ceramic-paper">
                              <button
                                type="button"
                                onClick={() => updateQuantity(item.id, item.quantity - 1)}
                                disabled={item.quantity <= 1}
                                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition-all duration-200 hover:bg-ceramic-cream active:scale-90 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
                                title="Giảm số lượng"
                                aria-label="Giảm số lượng"
                              >
                                <Icon name="minus" size={13} />
                              </button>
                              <span
                                key={item.quantity}
                                className="w-8 select-none text-center font-bold text-ceramic-charcoal animate-pop"
                              >
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateQuantity(item.id, item.quantity + 1)}
                                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition-all duration-200 hover:bg-ceramic-cream active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
                                title="Tăng số lượng"
                                aria-label="Tăng số lượng"
                              >
                                <Icon name="plus" size={13} />
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-1.5 border-t border-ceramic-border/60 pt-2 md:col-span-2 md:flex-col md:items-end md:justify-center md:border-t-0 md:pt-0">
                            <div className="text-left md:text-right">
                              <div className="font-mono text-[10px] uppercase text-ceramic-slate md:hidden">Thành tiền:</div>
                              <div className="font-editorial text-lg font-bold text-ceramic-charcoal sm:text-xl">
                                {((item.price || 0) * item.quantity).toLocaleString('vi-VN')}₫
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 pt-0.5">
                              {!item.isPreMade && (
                                <button
                                  type="button"
                                  onClick={() => handleEditInStudio(item)}
                                  className="link-sweep cursor-pointer rounded font-mono text-[11px] text-ceramic-slate transition-colors hover:text-ceramic-terracotta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                                  title="Tải lại vào Bàn Xoay 3D"
                                >
                                  Sửa 3D
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(item)}
                                disabled={removingId === item.id}
                                className="link-sweep cursor-pointer rounded font-mono text-[11px] text-state-error/80 transition-colors hover:text-state-error disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                                title="Xóa khỏi giỏ hàng"
                              >
                                Xóa
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div data-lenis-prevent className="sticky-panel z-10 lg:col-span-4">
              <div className="reveal space-y-6 rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 shadow-card">
                <div className="border-b border-ceramic-border pb-4">
                  <h3 className="font-editorial text-2xl font-bold text-ceramic-charcoal">
                    Tổng Kết Đơn Hàng
                  </h3>
                  <p className="pt-1 font-mono text-[11px] text-ceramic-slate">
                    Giao kết chế tác tại lò gốm Biên Hòa
                  </p>
                </div>

                <div className="space-y-3 font-mono text-xs">
                  <div className="flex justify-between text-ceramic-slate">
                    <span>Tổng số sản phẩm trong giỏ:</span>
                    <span className="font-semibold text-ceramic-charcoal">{totalItems}</span>
                  </div>

                  <div className="flex justify-between text-ceramic-slate">
                    <span>Sản phẩm được chọn:</span>
                    <span className="font-semibold text-ceramic-terracotta">
                      {selectedTotalItems} món ({selectedItems.length} loại)
                    </span>
                  </div>

                  <div className="flex justify-between text-ceramic-slate">
                    <span>Tạm tính các món đã chọn:</span>
                    <span className="font-semibold tabular-nums text-ceramic-charcoal">
                      {animatedTotal.toLocaleString('vi-VN')}₫
                    </span>
                  </div>

                  <div className="flex justify-between text-ceramic-slate">
                    <span>Phí vận chuyển dự kiến:</span>
                    <span className="text-ceramic-slate/80">Tính ở bước thanh toán</span>
                  </div>

                  <div className="flex flex-col gap-1 border-t border-ceramic-border pt-4">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ceramic-terracotta">
                      TỔNG TIỀN THANH TOÁN
                    </span>
                    <span className="font-editorial text-2xl font-bold tabular-nums text-ceramic-charcoal sm:text-3xl">
                      {animatedTotal.toLocaleString('vi-VN')}₫
                    </span>
                  </div>
                </div>

                <div className="space-y-3 pt-2">
                  <Button
                    variant="primary"
                    size="lg"
                    className="sheen group w-full justify-center text-sm font-bold tracking-wide shadow-card"
                    disabled={selectedItems.length === 0}
                    onClick={handleProceedToCheckout}
                  >
                    {selectedItems.length === 0
                      ? 'Chọn sản phẩm để thanh toán'
                      : (
                        <>
                          <span>Tiến hành thanh toán ({selectedTotalItems} món)</span>
                          <Icon name="arrowRight" size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                        </>
                      )}
                  </Button>
                </div>

                <ul className="space-y-2 border-t border-ceramic-border/60 pt-4 font-mono text-[11px] leading-relaxed text-ceramic-slate">
                  <li>100% Gốm vuốt tay nung lò rồng truyền thống</li>
                  <li>Hoàn tiền nếu sản phẩm không giống cam kết</li>
                  <li>Hỗ trợ nghệ nhân hướng dẫn chỉnh sửa bản vẽ</li>
                </ul>
              </div>
            </div>
          </div>
        )}
      </PageShell>
    </div>
  );
}
