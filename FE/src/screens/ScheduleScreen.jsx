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

import React, { useState, useEffect, useId } from 'react';
import { useNavigation } from '../contexts/NavigationContext';
import { useToast } from '../contexts/ToastContext';
import { useDesign } from '../contexts/DesignContext';
import { usePersistentForm } from '../hooks/usePersistentForm';
import { WORKSHOP_VENUE } from '../data/workshopSlots';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import PageShell, { PageHeader } from '../components/PageShell';
import { useReveal, useMagnetic, useCountUp } from '../motion';
import { scrollToTop } from '../motion/scrollToTop';

let productsCache = null;
function useLazyProducts() {
  const [products, setProducts] = useState(() => productsCache);
  useEffect(() => {
    if (productsCache) return undefined;
    let active = true;
    import('../data/products')
      .then((mod) => {
        productsCache = mod.PRODUCTS;
        if (active) setProducts(productsCache);
      })
      .catch(() => {
        if (active) setProducts([]);
      });
    return () => {
      active = false;
    };
  }, []);
  return products;
}

let confettiModule = null;
async function loadConfetti() {
  if (!confettiModule) {
    confettiModule = await import('canvas-confetti');
  }
  return confettiModule;
}

const VISIT_SLOTS = [
  '08:30 - 10:30 (Sáng)',
  '10:30 - 12:30 (Trưa)',
  '14:00 - 16:00 (Chiều)',
  '16:00 - 18:00 (Hoàng hôn)',
];

const todayISO = () => {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60 * 1000).toISOString().slice(0, 10);
};

export default function ScheduleScreen({ apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000' }) {
  const revealRef = useReveal({ stagger: 70 });
  const { setActiveTab } = useNavigation();
  const { showToast } = useToast();
  const { selectedProduct, modelType, setModelType, setSelectedProduct, setPattern } = useDesign();
  const hasSelectedProduct = !!selectedProduct;

  const lazyProducts = useLazyProducts();

  const [form, setForm, formActions] = usePersistentForm('ceramic_schedule_form', {
    name: '',
    phone: '',
    email: '',
    date: '',
    timeSlot: VISIT_SLOTS[1],
    attendees: 2,
    notes: '',
  });
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [confirmed, setConfirmed] = useState(null);

  const DEPOSIT_PER_PERSON = 50000;
  const depositAmount = form.attendees * DEPOSIT_PER_PERSON;

  const validatePhone = (val) => {
    if (!val || typeof val !== 'string') return false;
    const digits = val.replace(/\D/g, '');
    return digits.length >= 9 && digits.length <= 11;
  };

  const validateDate = (val) => {
    if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
    const picked = new Date(`${val}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return !isNaN(picked.getTime()) && picked >= today;
  };

  useEffect(() => {
    if (confirmed) scrollToTop();
  }, [confirmed]);

  const triggerConfetti = async () => {
    try {
      const { default: confetti } = await loadConfetti();
      confetti({
        particleCount: 40,
        spread: 70,
        origin: { y: 0.6 },
        scalar: 1.6,
        zIndex: 9999,
      });
    } catch {
      /* confetti is decorative */
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});

    const errors = {};
    if (!form.name.trim()) errors.name = 'Vui lòng nhập họ tên';
    if (!validatePhone(form.phone)) errors.phone = 'Số điện thoại không hợp lệ';
    if (!form.email.includes('@')) errors.email = 'Email không hợp lệ';
    if (!validateDate(form.date)) errors.date = 'Chọn ngày hợp lệ';
    if (!VISIT_SLOTS.includes(form.timeSlot)) errors.timeSlot = 'Chọn ca giờ hợp lệ';
    if (form.attendees < 1 || form.attendees > 8) errors.attendees = 'Số lượng 1–8 khách';

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    if (paymentMethod === 'momo' && !paymentConfirmed) {
      setFormErrors({ submit: 'Vui lòng quét QR và xác nhận đã thanh toán trước khi gửi đơn' });
      return;
    }

    setIsSubmitting(true);
    try {
      const notesWithProduct = selectedProduct
        ? `[Mẫu ngắm: ${selectedProduct.name} (${modelType})] ${form.notes || ''}`.trim()
        : (form.notes || '');

      const res = await fetch(`${apiBase}/api/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: form.name,
          customerPhone: form.phone,
          customerEmail: form.email,
          date: form.date,
          timeSlot: form.timeSlot,
          attendees: form.attendees,
          notes: notesWithProduct,
          bookingType: 'visit',
          purpose: 'sample_viewing',
          productName: selectedProduct?.name || 'Tham quan ngắm mẫu tự do',
          productId: selectedProduct?.id || null,
          paymentMethod,
          depositAmount,
          depositStatus: 'pending',
        }),
      });

      const data = await res.json();
      if (data.success) {
        triggerConfetti();
        setConfirmed(data.appointment || data.booking);
        showToast('Đặt lịch ngắm mẫu thành công! Mã số đã được ghi nhận.');
      } else {
        throw new Error(data.message || 'Lỗi đặt lịch');
      }
    } catch (err) {
      const raw = err?.message || '';
      const isNetworkError = err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(raw);
      const msg = isNetworkError
        ? 'Không kết nối được máy chủ xưởng gốm. Vui lòng kiểm tra kết nối và thử lại.'
        : (raw || 'Lỗi không xác định. Vui lòng thử lại.');
      console.error('[Schedule] submission error:', err);
      setFormErrors((prev) => ({ ...prev, submit: msg }));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (confirmed) {
    return (
      <div className="h-full w-full bg-ceramic-paper text-ceramic-charcoal">
        <PageShell width="narrow" className="py-14 lg:py-20">
          <ConfirmationView
            data={confirmed}
            onBackHome={() => setActiveTab('home')}
            onReset={() => {
              setConfirmed(null);
              setFormErrors({});
              scrollToTop();
            }}
          />
        </PageShell>
      </div>
    );
  }

  return (
    <div ref={revealRef} className="h-full w-full bg-ceramic-paper font-body text-ceramic-charcoal">
      <PageShell className="py-14 lg:py-20">
        <PageHeader
          className="reveal"
          level={1}
          eyebrow="ĐẶT LỊCH NGẮM MẪU TẠI XƯỞNG GỐM TÂN VẠN"
          title="Chọn buổi, chọn mẫu, gặp nghệ nhân"
          dek="Đến ngắm phôi thực tế, chọn sắc men truyền thống (Vert de Biên Hòa, đá đỏ Bửu Long...) và thảo luận cùng nghệ nhân."
          actions={
            <span className="font-mono text-[11px] uppercase tracking-wider text-ceramic-slate">
              {WORKSHOP_VENUE.address}
            </span>
          }
        />

        <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8">
          <div className="reveal space-y-6 lg:col-span-7" data-reveal-step="0">
            <div key={hasSelectedProduct ? 'selected' : 'picker'} className="swap-enter">
              {hasSelectedProduct ? (
                <SelectedSampleCard
                  product={selectedProduct}
                  modelType={modelType}
                  onClear={() => {
                    setSelectedProduct(null);
                    setModelType('mug');
                    setPattern('none');
                  }}
                />
              ) : (
                <SamplePicker
                  products={lazyProducts}
                  onPick={(p) => {
                    setSelectedProduct(p);
                    setModelType(p.modelType || p.type || 'vase');
                    setPattern('none');
                    showToast(`Đã chọn mẫu "${p.name}"`);
                  }}
                  onOpenGallery={() => setActiveTab('gallery')}
                />
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="border-t border-ceramic-border pt-4">
                <div className="mb-3 font-mono text-[11px] uppercase tracking-wider text-ceramic-slate">
                  Thông Tin Đặt Lịch
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormInput
                  label="Họ và tên"
                  required
                  value={form.name}
                  onChange={(v) => setForm({ ...form, name: v })}
                  error={formErrors.name}
                  type="text"
                />
                <FormInput
                  label="Số điện thoại"
                  required
                  value={form.phone}
                  onChange={(v) => setForm({ ...form, phone: v })}
                  error={formErrors.phone}
                  type="tel"
                />
              </div>

              <FormInput
                label="Email"
                value={form.email}
                onChange={(v) => setForm({ ...form, email: v })}
                error={formErrors.email}
                type="email"
                placeholder="ten@email.com"
              />

              <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-3">
                <FormInput
                  label="Ngày hẹn"
                  required
                  value={form.date}
                  onChange={(v) => setForm({ ...form, date: v })}
                  error={formErrors.date}
                  type="date"
                  min={todayISO()}
                />

                <div className="md:col-span-2">
                  <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-ceramic-slate">
                    Ca giờ *
                  </label>
                  <select
                    value={form.timeSlot}
                    onChange={(e) => setForm({ ...form, timeSlot: e.target.value })}
                    className="w-full border border-ceramic-border bg-ceramic-cream px-3 py-2.5 font-mono text-xs text-ceramic-charcoal transition-colors focus:border-ceramic-terracotta focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta"
                    aria-label="Chọn ca giờ"
                  >
                    {VISIT_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>{slot}</option>
                    ))}
                  </select>
                  {formErrors.timeSlot && (
                    <p className="animate-slide-down mt-1 font-mono text-[10px] text-ceramic-terracotta">{formErrors.timeSlot}</p>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-ceramic-slate">
                  Số lượng người tham quan
                </label>
                <input
                  type="number"
                  min="1"
                  max="8"
                  value={form.attendees}
                  onChange={(e) => setForm({ ...form, attendees: Math.max(1, Math.min(8, parseInt(e.target.value, 10) || 1)) })}
                  className="w-24 border border-ceramic-border bg-ceramic-cream px-3 py-2.5 font-mono text-xs text-ceramic-charcoal transition-colors focus:border-ceramic-terracotta focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta"
                  aria-label="Số lượng khách tham quan"
                />
                {formErrors.attendees && (
                  <p className="animate-slide-down mt-1 font-mono text-[10px] text-ceramic-terracotta">{formErrors.attendees}</p>
                )}
              </div>

              <FormTextarea
                label="Yêu cầu ngắm mẫu (nếu có)"
                value={form.notes}
                onChange={(v) => setForm({ ...form, notes: v })}
                rows={2}
                placeholder="Ví dụ: Muốn ngắm men xanh đồng Vert de Biên Hòa, họa tiết hoa sen khắc chìm..."
              />

              <div className="border border-ceramic-border bg-ceramic-cream p-4 text-xs text-ceramic-slate">
                <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-ceramic-charcoal">
                  <span className="text-ceramic-terracotta">!</span>
                  <span>Lưu ý khi đến ngắm:</span>
                </div>
                <p className="mt-1 leading-relaxed">
                  Lịch hẹn ngắm mẫu miễn phí, nhưng bắt buộc đặt cọc {DEPOSIT_PER_PERSON.toLocaleString('vi-VN')}₫/người
                  để khóa chỗ. Số tiền cọc sẽ được hoàn trả hoặc khấu trừ khi bạn đặt hàng thực tế tại xưởng.
                </p>
              </div>

              <div className="border-t border-ceramic-border pt-6">
                <DepositLedger
                  depositAmount={depositAmount}
                  attendees={form.attendees}
                  depositPerPerson={DEPOSIT_PER_PERSON}
                  paymentMethod={paymentMethod}
                  setPaymentMethod={setPaymentMethod}
                  paymentConfirmed={paymentConfirmed}
                  setPaymentConfirmed={setPaymentConfirmed}
                  isSubmitting={isSubmitting}
                  formErrors={formErrors}
                />
              </div>

              <div className="flex flex-col items-center justify-between gap-3 border-t border-ceramic-border pt-4 font-mono text-xs text-ceramic-slate sm:flex-row">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-state-success" />
                    Dữ liệu form tự động lưu trình duyệt
                  </span>
                  {formActions.lastSaved && (
                    <span className="text-[10px] text-ceramic-slate/60">
                      Lưu lúc: {formActions.lastSaved.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(form, null, 2)).then(() => {
                      showToast('Đã sao chép JSON form! Dán ở máy khác để khôi phục.', 'success');
                    });
                  }}>
                    Sao chép JSON
                  </Button>
                  <Button variant="secondary" size="sm" onClick={async () => {
                    const pasted = await navigator.clipboard.readText();
                    try {
                      const parsed = JSON.parse(pasted);
                      setForm((prev) => ({ ...prev, ...parsed }));
                      showToast('Đã khôi phục form từ clipboard!', 'success');
                    } catch {
                      const json = window.prompt('Dán JSON form vào đây để khôi phục:');
                      if (json) {
                        try {
                          const parsed = JSON.parse(json);
                          setForm((prev) => ({ ...prev, ...parsed }));
                          showToast('Đã khôi phục form thành công!', 'success');
                        } catch {
                          showToast('JSON không hợp lệ!', 'error');
                        }
                      }
                    }
                  }}>
                    Nhập form
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => {
                    formActions.clear();
                    showToast('Đã xóa dữ liệu form đã lưu!', 'success');
                  }}>
                    Xóa form
                  </Button>
                </div>
              </div>
            </form>
          </div>

          <aside data-lenis-prevent className="reveal space-y-6 lg:col-span-5 sticky-panel" data-reveal-step="1">
            <VisitTimeline />
          </aside>
        </div>
      </PageShell>
    </div>
  );
}

function SelectedSampleCard({ product, modelType, onClear }) {
  return (
    <div className="hover-lift rounded-xl border border-ceramic-border bg-ceramic-cream p-5">
      <div className="flex items-start gap-4">
        <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-lg border-2 border-ceramic-border bg-ceramic-paper">
          {product.image || product.thumbnail ? (
            <img
              src={product.image || product.thumbnail}
              alt={product.name}
              className="h-full w-full object-cover object-center"
              onError={(e) => { e.target.style.display = 'none'; }}
            />
          ) : (
            <span className="flex h-full items-center justify-center font-mono text-[9px] uppercase tracking-widest text-ceramic-slate/50">
              NO IMAGE
            </span>
          )}
        </div>
        <div className="flex-1 space-y-1">
          <div className="flex items-center justify-between gap-3">
            <div className="font-mono text-[11px] uppercase tracking-wider text-ceramic-terracotta">
              MẪU GỐM MUỐN NGẮM THỰC TẾ
            </div>
            <button
              type="button"
              onClick={onClear}
              className="link-sweep cursor-pointer whitespace-nowrap font-mono text-[10px] text-ceramic-slate hover:text-ceramic-terracotta"
            >
              Bỏ chọn / Đổi mẫu khác
            </button>
          </div>
          <h4 className="font-editorial text-lg font-bold text-ceramic-charcoal">
            {product.name}
          </h4>
          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-ceramic-slate">
            <span>Dáng: <strong className="text-ceramic-charcoal">{modelType}</strong></span>
            {product.price && (
              <span>Giá mẫu: <strong className="text-ceramic-terracotta">{product.price.toLocaleString('vi-VN')}₫</strong></span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SamplePicker({ products, onPick, onOpenGallery }) {
  return (
    <section className="space-y-4 rounded-xl border border-ceramic-border/80 bg-ceramic-cream/40 p-5">
      <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-center">
        <div>
          <h3 className="font-editorial text-base font-bold text-ceramic-charcoal">
            Mẫu gốm muốn ngắm (Tùy chọn)
          </h3>
          <p className="text-xs text-ceramic-slate">
            Bạn có thể chọn nhanh một mẫu để xưởng chuẩn bị trước, hoặc để trống để ngắm tự do toàn bộ xưởng:
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={onOpenGallery}>
          Mở Thư viện mẫu
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {products ? products.slice(0, 4).map((p, i) => (
          <button
            key={p.id || p.slug}
            type="button"
            onClick={() => onPick(p)}
            style={{ animationDelay: `${i * 45}ms` }}
            className="hover-lift animate-scale-in group flex cursor-pointer flex-col gap-1.5 rounded-lg border border-ceramic-border bg-ceramic-paper p-2.5 text-center transition-colors hover:border-ceramic-terracotta hover:bg-ceramic-cream active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
          >
            <div className="mx-auto aspect-square w-full overflow-hidden rounded border border-ceramic-border/60 bg-ceramic-cream">
              {p.image || p.thumbnail ? (
                <img
                  src={p.image || p.thumbnail}
                  alt={p.name}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  onError={(e) => { e.target.style.display = 'none'; }}
                />
              ) : (
                <span className="flex h-full items-center justify-center font-mono text-[9px] text-ceramic-slate/50">NO IMG</span>
              )}
            </div>
            <span className="w-full truncate text-[11px] font-medium text-ceramic-charcoal">
              {p.name}
            </span>
            <span className="font-mono text-[10px] text-ceramic-terracotta">
              {(p.price || 0).toLocaleString('vi-VN')}₫
            </span>
          </button>
        )) : (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-[4/3] skeleton rounded-lg border border-ceramic-border" />
          ))
        )}
      </div>
    </section>
  );
}

function DepositLedger({
  depositAmount,
  attendees,
  depositPerPerson,
  paymentMethod,
  setPaymentMethod,
  paymentConfirmed,
  setPaymentConfirmed,
  isSubmitting,
  formErrors,
}) {
  const animatedDeposit = useCountUp(depositAmount, { duration: 420 });
  const options = [
    { value: 'cod', label: 'Thanh Toán Khi Đến Xưởng', code: 'COD' },
    { value: 'momo', label: 'Momo QR', code: 'MOMO' },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-2 border border-ceramic-border bg-ceramic-cream p-4 font-mono text-xs">
        <div className="flex justify-between text-ceramic-slate">
          <span>Cọc đặt chỗ ({attendees} người × {depositPerPerson.toLocaleString('vi-VN')}₫):</span>
          <span className="font-medium tabular-nums text-ceramic-charcoal">
            {animatedDeposit.toLocaleString('vi-VN')}₫
          </span>
        </div>
        <div className="flex justify-between text-ceramic-slate">
          <span>Phí dịch vụ ngắm mẫu:</span>
          <span className="font-medium text-ceramic-charcoal">0₫ (miễn phí)</span>
        </div>
        <div className="flex items-baseline justify-between border-t border-ceramic-border pt-3 text-ceramic-charcoal">
          <span className="text-xs font-bold uppercase tracking-wider text-ceramic-terracotta">
            TỔNG CỘNG PHẢI TRẢ:
          </span>
          <span className="font-editorial text-2xl font-bold tabular-nums">
            {animatedDeposit.toLocaleString('vi-VN')}₫
          </span>
        </div>
      </div>

      <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-ceramic-slate">
        PHƯƠNG THỨC THANH TOÁN CỌC
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {options.map((opt) => {
          const isSelected = paymentMethod === opt.value;
          return (
            <label
              key={opt.value}
              className={`
                flex cursor-pointer items-center justify-between border p-3 transition-all duration-200 active:scale-[0.99]
                ${isSelected
                  ? 'border-ceramic-charcoal bg-ceramic-cream ring-1 ring-ceramic-charcoal/30'
                  : 'border-ceramic-border bg-ceramic-paper hover:border-ceramic-terracotta'}
              `}
            >
              <div className="flex items-center gap-2 font-mono text-xs">
                <input
                  type="radio"
                  name="payment"
                  value={opt.value}
                  checked={isSelected}
                  onChange={() => setPaymentMethod(opt.value)}
                  className="cursor-pointer accent-ceramic-terracotta"
                />
                <span className={`font-bold ${isSelected ? 'text-ceramic-charcoal' : 'text-ceramic-slate'}`}>
                  {opt.label}
                </span>
              </div>
              <span className="font-mono text-[10px] text-ceramic-slate">{opt.code}</span>
            </label>
          );
        })}
      </div>

      <div key={paymentMethod} className="swap-enter">
        {paymentMethod === 'momo' && (
          <div className="space-y-4 border-t border-ceramic-border pt-6">
            <div className="flex items-center justify-between text-ceramic-charcoal">
              <span className="font-mono text-xs uppercase tracking-wider text-ceramic-terracotta">
                PHƯƠNG THỨC: Ví Momo
              </span>
              <span className="font-mono text-xs text-ceramic-slate">
                Số tiền cọc đặt chỗ
              </span>
            </div>

            <div className="flex items-center justify-center gap-2 font-mono text-[10px] text-ceramic-slate">
              <span className="flex items-center gap-1">
                <span className="flex h-3 w-3 items-center justify-center rounded-full bg-ceramic-terracotta/20 text-[7px] text-ceramic-terracotta">1</span>
                Mở app Momo
              </span>
              <span className="h-0.5 w-4 bg-ceramic-border" />
              <span className="flex items-center gap-1">
                <span className="flex h-3 w-3 items-center justify-center rounded-full bg-ceramic-terracotta/20 text-[7px] text-ceramic-terracotta">2</span>
                Quét QR
              </span>
              <span className="h-0.5 w-4 bg-ceramic-border" />
              <span className="flex items-center gap-1">
                <span className="flex h-3 w-3 items-center justify-center rounded-full bg-ceramic-terracotta/20 text-[7px] text-ceramic-terracotta">3</span>
                Xác nhận trả cọc
              </span>
            </div>

            <div className="flex flex-col items-center gap-3">
              <div className="relative">
                <img
                  src="/assets/payments/qr-momo.jpg"
                  alt="Mã QR thanh toán cọc"
                  className="h-48 w-48 rounded-lg border border-ceramic-border bg-ceramic-paper object-cover"
                />
                <div className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-ceramic-paper bg-ceramic-terracotta">
                  <span className="font-mono text-[6px] text-ceramic-paper">MOMO</span>
                </div>
              </div>
              <div className="space-y-1 text-center">
                <div className="font-editorial text-xl font-bold tabular-nums text-ceramic-terracotta">
                  {animatedDeposit.toLocaleString('vi-VN')}₫
                </div>
                <div className="font-mono text-[10px] text-ceramic-slate">
                  Nhập số tiền cọc: {animatedDeposit.toLocaleString('vi-VN')}₫
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-ceramic-border bg-ceramic-cream p-3">
              <input
                type="checkbox"
                id="payment-confirmed-schedule"
                checked={paymentConfirmed}
                onChange={(e) => setPaymentConfirmed(e.target.checked)}
                className="h-4 w-4 rounded border-ceramic-border text-ceramic-terracotta focus:ring-ceramic-terracotta"
              />
              <label
                htmlFor="payment-confirmed-schedule"
                className={`font-mono text-xs ${paymentConfirmed ? 'font-medium text-ceramic-charcoal' : 'text-ceramic-slate'}`}
              >
                Tôi đã hoàn thành thanh toán cọc qua Momo
              </label>
            </div>
          </div>
        )}

        {paymentMethod === 'cod' && (
          <div className="rounded-xl border border-ceramic-border bg-ceramic-cream p-4 text-center shadow-paper">
            <div className="mb-1 font-mono text-xs uppercase tracking-wider text-ceramic-terracotta">
              THANH TOÁN KHI ĐẾN XƯỞNG
            </div>
            <div className="font-editorial text-xl font-bold tabular-nums text-ceramic-terracotta">
              {animatedDeposit.toLocaleString('vi-VN')}₫
            </div>
            <div className="mt-1 font-mono text-[10px] text-ceramic-slate">
              Bạn sẽ thanh toán cọc khi đến xưởng gốm để nhận chỗ.
            </div>
          </div>
        )}
      </div>

      {formErrors.submit && (
        <div className="animate-slide-down flex items-start gap-2 rounded border border-ceramic-border bg-ceramic-cream/30 p-3 font-mono text-[11px] text-ceramic-charcoal" role="alert">
          <Icon name="alert" size={14} className="mt-0.5 flex-shrink-0 text-ceramic-terracotta" />
          <span>{formErrors.submit}</span>
        </div>
      )}

      <Button
        variant="primary"
        size="lg"
        fullWidth
        disabled={isSubmitting || (paymentMethod === 'momo' && !paymentConfirmed)}
        type="submit"
        className="sheen py-4 font-mono text-xs uppercase tracking-widest"
      >
        <span className="flex items-center justify-center gap-2">
          {isSubmitting ? (
            <span
              className="h-3.5 w-3.5 rounded-full border-2 border-ceramic-paper border-t-transparent animate-spin"
              aria-hidden="true"
            />
          ) : (
            <Icon name="check" size={14} />
          )}
          <span>
            {isSubmitting ? 'Đang ghi nhận lịch hẹn...' : 'Xác nhận đặt lịch ngắm mẫu'}
          </span>
        </span>
      </Button>
    </div>
  );
}

function VisitTimeline() {
  const steps = [
    { title: 'Đón khách bên bờ sông', body: 'Nghệ nhân dẫn qua sân phơi đất và khu bể lắng phù sa.' },
    { title: 'Ngắm phôi thực tế', body: 'Xem từng dáng bình, ly, bát trên kệ mộc trước khi chọn men.' },
    { title: 'Chọn sắc men & họa tiết', body: 'Đối chiếu men Vert de Biên Hòa, đá đỏ Bửu Long ngay trên phôi.' },
    { title: 'Chốt đơn chế tác', body: 'Xưởng ghi kích thước, khắc chữ và hẹn ngày nung lò rồng.' },
  ];

  return (
    <div className="rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 shadow-paper">
      <div className="mb-4 border-b border-ceramic-border/60 pb-3">
        <div className="font-mono text-[11px] uppercase tracking-wider text-ceramic-terracotta">
          Lộ trình buổi ngắm mẫu
        </div>
        <h3 className="mt-1 font-editorial text-2xl font-bold text-ceramic-charcoal">
          {WORKSHOP_VENUE.name}
        </h3>
      </div>

      <ol className="relative space-y-4 border-l border-ceramic-border/70 pl-5">
        {steps.map((step, index) => (
          <TimelineStep key={step.title} index={index} {...step} />
        ))}
      </ol>

      <p className="mt-5 border-t border-ceramic-border/60 pt-4 font-mono text-[11px] leading-relaxed text-ceramic-slate">
        {WORKSHOP_VENUE.address}
      </p>
    </div>
  );
}

function TimelineStep({ index, title, body }) {
  const magneticRef = useMagnetic({ max: 4, scale: 1.005 });

  return (
    <li ref={magneticRef} className="reveal relative" data-reveal-step={index}>
      <span className="absolute -left-[26px] top-1 flex h-3 w-3 items-center justify-center rounded-full border border-ceramic-terracotta bg-ceramic-paper">
        <span className="h-1 w-1 rounded-full bg-ceramic-terracotta" />
      </span>
      <div className="font-mono text-[10px] uppercase tracking-wider text-ceramic-slate">
        Bước {index + 1}
      </div>
      <div className="font-editorial text-base font-bold text-ceramic-charcoal">{title}</div>
      <p className="mt-0.5 text-xs leading-relaxed text-ceramic-slate">{body}</p>
    </li>
  );
}

function ConfirmationView({ data, onBackHome, onReset }) {
  const refCode = data.appointmentId || data.bookingId || 'GV-VST-447012';

  return (
    <div className="page-enter space-y-8 border border-ceramic-border bg-ceramic-paper p-8 text-center md:p-12">
      <div className="animate-seal mx-auto flex h-16 w-16 select-none items-center justify-center border-2 border-ceramic-terracotta font-editorial text-2xl font-bold text-ceramic-terracotta">
        ấn
      </div>

      <div className="animate-rise mx-auto max-w-lg space-y-2" style={{ animationDelay: '110ms' }}>
        <div className="font-mono text-[11px] uppercase tracking-widest text-ceramic-terracotta">
          ĐÃ GHI NHẬN LỊCH HẸN NGẮM MẪU TẠI XƯỞNG GỐM
        </div>

        <h2 className="font-editorial text-3xl font-bold text-ceramic-charcoal">
          Mã số: {refCode}
        </h2>

        <p className="pt-1 font-body text-xs leading-relaxed text-ceramic-slate">
          Kính gửi <strong>{data.customerName}</strong>. Xưởng Tân Vạn đã ghi nhận lịch
          đến ngắm mẫu của bạn vào ngày {data.date || 'theo hẹn'} ({data.timeSlot || 'theo ca'})
          với {data.attendees || 1} khách hàng. Đã đặt cọc {data.depositAmount || 0}₫
          qua {data.paymentMethod === 'cod' ? 'thanh toán khi đến xưởng' : 'Momo QR'}.
          Nghệ nhân sẽ đón tiếp và hướng dẫn lựa chọn mẫu men màu, họa tiết và khắc chữ trực tiếp tại xưởng.
        </p>
      </div>

      <div className="animate-rise mx-auto max-w-md space-y-2 border border-ceramic-border bg-ceramic-cream p-5 text-left font-mono text-xs" style={{ animationDelay: '190ms' }}>
        <div className="flex justify-between">
          <span className="text-ceramic-slate">TÊN:</span>
          <span className="font-bold text-ceramic-charcoal">{data.customerName}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ceramic-slate">SĐT:</span>
          <span className="font-bold text-ceramic-charcoal">{data.customerPhone}</span>
        </div>
        <div className="flex justify-between border-t border-ceramic-border pt-2">
          <span className="text-ceramic-slate">NGÀY:</span>
          <span className="font-bold text-ceramic-charcoal">{data.date}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ceramic-slate">CA:</span>
          <span className="font-bold text-ceramic-charcoal">{data.timeSlot}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ceramic-slate">SỐ NGƯỜI:</span>
          <span className="font-bold text-ceramic-charcoal">{data.attendees}</span>
        </div>
        <div className="flex justify-between border-t border-ceramic-border pt-2">
          <span className="text-ceramic-slate">PHƯƠNG THỨC CỌC:</span>
          <span className="font-bold text-ceramic-charcoal">
            {data.paymentMethod === 'cod' ? 'Thanh toán khi đến xưởng' : 'Momo QR'}
          </span>
        </div>
        <div className="flex justify-between border-t border-ceramic-border pt-2 text-ceramic-charcoal">
          <span className="text-ceramic-slate">SỐ TIỀN CỌC:</span>
          <span className="font-bold tabular-nums text-ceramic-terracotta">
            {(data.depositAmount || 0).toLocaleString('vi-VN')}₫
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-ceramic-slate">TRẠNG THÁI CỌC:</span>
          <span className="font-bold text-ceramic-charcoal">
            {data.depositStatus === 'paid' ? 'Đã thanh toán' : data.paymentMethod === 'cod' ? 'Chưa thanh toán (trả khi đến)' : 'Chuyển khoản chưa xác minh'}
          </span>
        </div>
      </div>

      <div className="animate-rise flex flex-col items-center justify-center gap-3 pt-2 sm:flex-row" style={{ animationDelay: '270ms' }}>
        <Button variant="primary" size="md" onClick={onBackHome}>
          Về Trang Chủ Làng Gốm
        </Button>
        <Button variant="secondary" size="md" onClick={onReset || (() => window.location.reload())}>
          Đặt Lịch Khác
        </Button>
      </div>
    </div>
  );
}

function FormInput({ label, type, value, onChange, error, required, placeholder, min, max }) {
  const id = useId();
  return (
    <div className="space-y-1 text-xs">
      <label
        htmlFor={id}
        className="flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-ceramic-slate"
      >
        {label}
        {required && <span className="text-ceramic-terracotta">*</span>}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        min={min}
        max={max}
        aria-invalid={error ? 'true' : 'false'}
        className={`
          w-full rounded border border-ceramic-border bg-ceramic-cream px-3.5 py-2.5 font-mono text-xs
          text-ceramic-charcoal transition-colors focus:border-ceramic-terracotta focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta
          ${error ? 'border-ceramic-terracotta' : ''}
        `}
      />
      {error && (
        <p className="animate-slide-down mt-0.5 font-mono text-[10px] text-ceramic-terracotta" role="alert">{error}</p>
      )}
    </div>
  );
}

function FormTextarea({ label, value, onChange, error, rows = 3, placeholder }) {
  const id = useId();
  return (
    <div className="space-y-1 text-xs">
      <label
        htmlFor={id}
        className="flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-ceramic-slate"
      >
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className={`
          w-full resize-y rounded border border-ceramic-border bg-ceramic-cream px-3 py-2.5 font-mono text-xs
          text-ceramic-charcoal transition-colors focus:border-ceramic-terracotta focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta
          ${error ? 'border-ceramic-terracotta' : ''}
        `}
      />
      {error && (
        <p className="animate-slide-down mt-0.5 font-mono text-[10px] text-ceramic-terracotta" role="alert">{error}</p>
      )}
    </div>
  );
}
