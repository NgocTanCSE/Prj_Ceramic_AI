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

import React, { useState, useEffect, useMemo, useId } from 'react';
import confetti from 'canvas-confetti';
import { useCart } from '../contexts/CartContext';
import { useDesign } from '../contexts/DesignContext';
import { useNavigation } from '../contexts/NavigationContext';
import { WORKSHOP_SLOTS, WORKSHOP_PRICE_PER_PERSON } from '../data/workshopSlots';
import { usePersistentForm } from '../hooks/usePersistentForm';
import { generateOrthographicViews } from '../utils/orthographicRenderer';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import PageShell, { PageHeader } from '../components/PageShell';
import { useReveal, useCountUp } from '../motion';
import { scrollToTop } from '../motion/scrollToTop';

const MONO_LABEL = 'font-mono text-[11px] uppercase tracking-wider text-ceramic-slate';

export default function CheckoutScreen() {
  const revealRef = useReveal({ stagger: 60 });
  const [fulfillmentType, setFulfillmentType] = useState('artisan_craft');
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmedData, setConfirmedData] = useState(null);
  const [formErrors, setFormErrors] = useState({});
  const [fallbackImg, setFallbackImg] = useState(null);

  const {
    items: cartItems,
    selectedItems,
    removeSelectedItems,
    clearCart,
  } = useCart();
  const { activeDesign, selectedProduct } = useDesign();
  const { setActiveTab } = useNavigation();

  const beApiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

  const checkoutItems = useMemo(() => {
    if (selectedItems && selectedItems.length > 0) return selectedItems;
    if (cartItems && cartItems.length > 0) return cartItems;
    if (selectedProduct) {
      return [{
        name: selectedProduct.name,
        image: selectedProduct.image || selectedProduct.thumbnail,
        glazeName: activeDesign?.glazeName || 'Chưa chọn sắc màu',
        glazeColor: activeDesign?.glazeColor || '#B85D38',
        pattern: activeDesign?.pattern || 'Chưa chọn họa tiết',
        customText: activeDesign?.customText || '',
        price: selectedProduct.price || 0,
        quantity: 1,
      }];
    }
    return [];
  }, [selectedItems, cartItems, selectedProduct, activeDesign]);

  const currentItem = checkoutItems.length > 0 ? checkoutItems[0] : null;

  // Render a preview when the cart item has no 3D snapshot; the cart payload is always preferred.
  useEffect(() => {
    if (currentItem && !currentItem.image) {
      try {
        const views = generateOrthographicViews(
          null,
          currentItem.modelType || 'mug',
          currentItem.glazeColor || '#2A6B5C',
          currentItem.glazeRoughness ?? 0.15,
          currentItem.customLathePoints || null,
          currentItem.pattern || 'none',
          currentItem.customText || '',
          currentItem.glazeName || '',
          currentItem.patternImage || null
        );
        if (views && views[0]?.previewImg) {
          setFallbackImg(views[0].previewImg);
        }
      } catch (err) {
        console.error('Không thể tự động sinh ảnh tiêu bản:', err);
      }
    }
  }, [currentItem]);

  useEffect(() => {
    if (confirmedData) scrollToTop();
  }, [confirmedData]);

  const [shippingForm, setShippingForm] = usePersistentForm(
    'ceramic_checkout_shipping',
    { name: '', phone: '', address: '', notes: '' }
  );
  const [workshopForm, setWorkshopForm] = usePersistentForm(
    'ceramic_checkout_workshop',
    { name: '', phone: '', email: '', date: '', timeSlot: WORKSHOP_SLOTS[1], attendees: 2, notes: '' }
  );

  const isDelivery = fulfillmentType === 'artisan_craft';
  const totalItemPrice = checkoutItems.reduce((sum, item) => sum + ((item.price || 0) * (item.quantity || 0)), 0);
  const totalItemCount = checkoutItems.reduce((sum, item) => sum + (item.quantity || 0), 0);
  const shippingFee = checkoutItems.length > 0 ? 30000 : 0;
  const workshopTotal = WORKSHOP_PRICE_PER_PERSON * workshopForm.attendees;
  const totalPrice = isDelivery ? totalItemPrice + shippingFee : workshopTotal;
  const animatedHeaderTotal = useCountUp(isDelivery ? totalItemPrice + shippingFee : workshopTotal, { duration: 480 });

  const validatePhone = (val) => {
    if (!val || typeof val !== 'string') return false;
    const digits = val.replace(/\D/g, '');
    return digits.length >= 9 && digits.length <= 11;
  };

  const validateDate = (val) => {
    if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
    const d = new Date(`${val}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return !isNaN(d.getTime()) && d >= today;
  };

  const triggerSuccessConfetti = () => {
    try {
      confetti({
        particleCount: 50,
        spread: 70,
        origin: { y: 0.6 },
        scalar: 2.0,
        zIndex: 9999,
      });
    } catch {
      /* confetti is decorative */
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});

    if (isDelivery) {
      const errors = {};
      if (!shippingForm.name.trim()) errors.name = 'Vui lòng nhập họ tên';
      if (!validatePhone(shippingForm.phone)) errors.phone = 'Số điện thoại không hợp lệ';
      if (!shippingForm.address.trim()) errors.address = 'Vui lòng nhập địa chỉ nhận hàng';
      if (Object.keys(errors).length > 0) {
        setFormErrors(errors);
        return;
      }
    } else {
      const errors = {};
      if (!workshopForm.name.trim()) errors.wName = 'Vui lòng nhập họ tên';
      if (!validatePhone(workshopForm.phone)) errors.wPhone = 'Số điện thoại không hợp lệ';
      if (!validateDate(workshopForm.date)) errors.date = 'Ngày không hợp lệ';
      if (!WORKSHOP_SLOTS.includes(workshopForm.timeSlot)) errors.timeSlot = 'Chọn ca giờ hợp lệ';
      if (workshopForm.attendees < 1 || workshopForm.attendees > 10) errors.attendees = 'Số lượng 1-10 khách';
      if (Object.keys(errors).length > 0) {
        setFormErrors(errors);
        return;
      }
    }

    if (paymentMethod === 'momo' && !paymentConfirmed) {
      setFormErrors({ submit: 'Vui lòng quét QR và xác nhận đã thanh toán trước khi gửi đơn' });
      return;
    }

    setIsSubmitting(true);

    try {
      if (isDelivery) {
        const payload = {
          customerName: shippingForm.name,
          customerPhone: shippingForm.phone,
          customerAddress: shippingForm.address,
          customerNotes: shippingForm.notes,
          items: checkoutItems,
          designData: activeDesign,
          paymentMethod,
          totalAmount: totalPrice,
        };

        const res = await fetch(`${beApiBase}/api/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        const data = await res.json();
        if (data.success) {
          triggerSuccessConfetti();
          const snapshot = {
            items: checkoutItems,
            currentItem,
            totalPrice,
            paymentMethod,
          };
          setConfirmedData({ type: 'order', data: data.order, snapshot });
          if (removeSelectedItems) {
            removeSelectedItems();
          } else {
            clearCart();
          }
        } else {
          throw new Error(data.message || 'Lỗi đặt hàng');
        }
      } else {
        const payload = {
          customerName: workshopForm.name,
          customerPhone: workshopForm.phone,
          customerEmail: workshopForm.email,
          date: workshopForm.date,
          timeSlot: workshopForm.timeSlot,
          attendees: workshopForm.attendees,
          notes: workshopForm.notes,
          designData: activeDesign,
        };

        const res = await fetch(`${beApiBase}/api/workshops`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        const data = await res.json();
        if (data.success) {
          triggerSuccessConfetti();
          const snapshot = {
            items: checkoutItems,
            currentItem,
            totalPrice,
            paymentMethod,
          };
          setConfirmedData({ type: 'workshop', data: data.booking, snapshot });
          clearCart();
        } else {
          throw new Error(data.message || 'Lỗi đặt workshop');
        }
      }
    } catch (err) {
      // Surface a friendly failure instead of raw "Failed to fetch" and never
      // fabricate a local success.
      const raw = err?.message || '';
      const isNetworkError = err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(raw);
      const msg = isNetworkError
        ? 'Không kết nối được máy chủ xưởng gốm. Vui lòng kiểm tra kết nối và thử lại.'
        : (raw || 'Lỗi không xác định. Vui lòng thử lại.');
      console.error('[Checkout] submission error:', err);
      setFormErrors((prev) => ({ ...prev, submit: msg }));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div ref={revealRef} className="h-full w-full bg-ceramic-paper font-body text-ceramic-charcoal">
      <PageShell className="py-14 lg:py-20">
        {confirmedData ? (
          <div className="mx-auto max-w-3xl">
            <ConfirmationView
              data={confirmedData}
              checkoutItems={confirmedData.snapshot?.items || checkoutItems}
              currentItem={confirmedData.snapshot?.currentItem || currentItem}
              fallbackImg={fallbackImg}
              totalPrice={confirmedData.snapshot?.totalPrice ?? totalPrice}
              onBackHome={() => setActiveTab('home')}
              onNewDesign={() => setActiveTab('studio-3d')}
            />
          </div>
        ) : checkoutItems.length === 0 ? (
          <div className="swap-enter mx-auto max-w-xl">
            <PageHeader
              align="center"
              eyebrow="Phiếu giao kết chế tác"
              title="Chưa có sản phẩm được chọn để thanh toán"
              dek="Hãy vào Giỏ hàng để tích chọn các phôi gốm muốn đặt chế tác, hoặc khám phá Thư viện mẫu."
            />
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Button variant="primary" size="md" onClick={() => setActiveTab('cart')}>
                Xem Giỏ hàng
              </Button>
              <Button variant="secondary" size="md" onClick={() => setActiveTab('gallery')}>
                Chọn từ Thư viện mẫu
              </Button>
            </div>
          </div>
        ) : (
          <>
            <PageHeader
              className="reveal"
              level={1}
              eyebrow="Phiếu giao kết chế tác"
              title="Hoàn tất đơn gốm tại lò Biên Hòa"
              dek="Chọn cách nhận sản phẩm, để lại thông tin liên hệ và xác nhận thanh toán với xưởng."
              actions={
                <span className={`${MONO_LABEL} tabular-nums`}>
                  {totalItemCount} món · {animatedHeaderTotal.toLocaleString('vi-VN')}₫
                </span>
              }
            />

            <form onSubmit={handleSubmit} className="mt-10 grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
              <div className="space-y-6 lg:col-span-7">
                <div className="reveal" data-reveal-step="0">
                  <ItemSummaryDocket
                    checkoutItems={checkoutItems}
                    currentItem={currentItem}
                    fallbackImg={fallbackImg}
                    onEditCart={() => setActiveTab('cart')}
                  />
                </div>

                <div className="reveal" data-reveal-step="1">
                  <FulfillmentSelector
                    fulfillmentType={fulfillmentType}
                    setFulfillmentType={setFulfillmentType}
                  />
                </div>

                <div key={fulfillmentType} className="swap-enter">
                  {isDelivery ? (
                    <ShippingForm
                      form={shippingForm}
                      setForm={setShippingForm}
                      errors={formErrors}
                    />
                  ) : (
                    <WorkshopForm
                      form={workshopForm}
                      setForm={setWorkshopForm}
                      errors={formErrors}
                      slots={WORKSHOP_SLOTS}
                    />
                  )}
                </div>
              </div>

              <div data-lenis-prevent className="reveal space-y-6 lg:col-span-5 sticky-panel" data-reveal-step="3">
                <PaymentSection
                  fulfillmentType={fulfillmentType}
                  paymentMethod={paymentMethod}
                  setPaymentMethod={setPaymentMethod}
                  paymentConfirmed={paymentConfirmed}
                  setPaymentConfirmed={setPaymentConfirmed}
                  totalItemPrice={totalItemPrice}
                  shippingFee={isDelivery ? shippingFee : 0}
                  workshopFee={isDelivery ? 0 : workshopTotal}
                  totalPrice={totalPrice}
                  isSubmitting={isSubmitting}
                  formErrors={formErrors}
                />
              </div>
            </form>
          </>
        )}
      </PageShell>
    </div>
  );
}

function ItemSummaryDocket({ checkoutItems, currentItem, fallbackImg, onEditCart }) {
  const items = checkoutItems && checkoutItems.length > 0 ? checkoutItems : (currentItem ? [currentItem] : []);
  if (items.length === 0) return null;

  return (
    <div className="space-y-5 rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 shadow-card">
      <div className="flex items-center justify-between border-b border-ceramic-border/80 pb-3">
        {onEditCart && (
          <button
            type="button"
            onClick={onEditCart}
            className="link-sweep group flex cursor-pointer items-center gap-1.5 font-mono text-xs text-ceramic-slate transition-colors hover:text-ceramic-terracotta"
          >
            <Icon name="arrowLeft" size={14} className="transition-transform duration-200 group-hover:-translate-x-0.5" />
            <span>Quay lại Giỏ hàng</span>
          </button>
        )}
      </div>

      <div className="divide-y divide-ceramic-border/60">
        {items.map((item, idx) => {
          const displayImage = item.image || (idx === 0 ? fallbackImg : null);
          return (
            <div key={item.id || idx} className="group flex flex-col items-start justify-between gap-4 rounded-lg py-4 transition-colors duration-200 first:pt-1 last:pb-1 hover:bg-ceramic-cream/30 md:flex-row md:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-lg border border-ceramic-border bg-ceramic-cream">
                  {displayImage ? (
                    <img
                      src={displayImage}
                      alt={item.name}
                      className="h-full w-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-105"
                      onError={(e) => { e.target.style.display = 'none'; }}
                    />
                  ) : (
                    <span className="flex h-full items-center justify-center font-mono text-[10px] uppercase tracking-widest text-ceramic-slate/50">
                      NO IMAGE
                    </span>
                  )}
                </div>

                <div className="min-w-0 space-y-1">
                  <h3 className="truncate font-editorial text-xl font-bold text-ceramic-charcoal">
                    {item.name}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-xs text-ceramic-slate">
                    {item.glazeName && (
                      <span>SẮC MEN: <strong className="text-ceramic-charcoal">{item.glazeName}</strong></span>
                    )}
                    {item.customText && (
                      <span>DẤU KHẮC: <strong className="text-ceramic-terracotta">"{item.customText}"</strong></span>
                    )}
                    <span>SỐ LƯỢNG: <strong className="text-ceramic-charcoal">x{item.quantity}</strong></span>
                  </div>
                </div>
              </div>

              <div className="flex w-full items-center justify-between border-t border-ceramic-border/40 pt-2 text-left md:w-auto md:flex-col md:items-end md:border-t-0 md:pt-0 md:text-right">
                <div className="font-mono text-[10px] uppercase text-ceramic-slate">THÀNH TIỀN</div>
                <div className="font-editorial text-xl font-bold tabular-nums text-ceramic-charcoal">
                  {(item.price * item.quantity).toLocaleString('vi-VN')}₫
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FulfillmentSelector({ fulfillmentType, setFulfillmentType }) {
  const options = [
    {
      value: 'artisan_craft',
      label: 'Nghệ Nhân Biên Hòa Chế Tác & Giao Tận Nhà',
      description:
        'Nghệ nhân vuốt phôi theo số đo 3D, khắc chìm hoa văn, chấm men Vert de Biên Hòa truyền thống và nung lò rồng củi. Sản phẩm hoàn thiện được đóng gói gửi tận nhà.',
      leadTime: '7 - 10 ngày nung thủ công',
    },
    {
      value: 'workshop',
      label: 'Đặt Lịch Hẹn Đến Lò Gốm Biên Hòa Tự Nặn (Workshop)',
      description:
        'Đến trực tiếp làng gốm Tân Vạn (Biên Hòa, Đồng Nai) theo lịch hẹn. Bạn tự tay vuốt phôi trên bàn xoay thực tế dưới sự hướng dẫn 1-on-1 từ nghệ nhân xưởng.',
      leadTime: 'Chuẩn bị sẵn nguyên liệu & bàn xoay',
    },
  ];

  return (
    <div className="space-y-3">
      <div className={MONO_LABEL}>PHƯƠNG THỨC TIẾP NHẬN SẢN PHẨM:</div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {options.map((opt) => {
          const selected = fulfillmentType === opt.value;

          return (
            <div
              key={opt.value}
              onClick={() => setFulfillmentType(opt.value)}
              role="radio"
              aria-checked={selected}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setFulfillmentType(opt.value);
                }
              }}
              className={`
                flex cursor-pointer flex-col justify-between rounded-2xl border p-6 transition-all duration-300 active:scale-[0.99]
                hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta
                ${selected
                  ? 'border-ceramic-charcoal bg-ceramic-paper ring-1 ring-ceramic-charcoal/30 shadow-card'
                  : 'border-ceramic-border bg-ceramic-cream hover:border-ceramic-terracotta'
                }
              `}
            >
              <div>
                <h4 className="font-editorial text-[17px] font-bold leading-snug text-ceramic-charcoal">
                  {opt.label}
                </h4>

                <p className="mt-2 font-body text-xs leading-relaxed text-ceramic-slate">
                  {opt.description}
                </p>
              </div>

              <div className="flex items-center gap-2 border-t border-ceramic-border pt-3 font-mono text-[11px] text-ceramic-slate">
                <Icon name="clock" size={13} className="flex-shrink-0 text-ceramic-terracotta" />
                <span>{opt.leadTime}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ShippingForm({ form, setForm, errors }) {
  return (
    <div className="space-y-5 rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 md:p-8">
      <div className="flex items-center justify-between border-b border-ceramic-border/50 pb-3">
        <h4 className="flex items-center gap-2 font-editorial text-lg font-bold text-ceramic-charcoal">
          <span>Thông Tin Người Nhận & Địa Điểm Bàn Giao</span>
        </h4>
        <span className="font-mono text-[10px] uppercase text-ceramic-slate">GIAO HÀNG TOÀN QUỐC</span>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormInput
          label="Họ và tên người nhận"
          required
          value={form.name}
          onChange={(v) => setForm({ ...form, name: v })}
          error={errors.name}
          type="text"
        />
        <FormInput
          label="Số điện thoại liên lạc"
          required
          value={form.phone}
          onChange={(v) => setForm({ ...form, phone: v })}
          error={errors.phone}
          type="tel"
        />
      </div>

      <FormInput
        label="Địa chỉ giao hàng chi tiết"
        required
        value={form.address}
        onChange={(v) => setForm({ ...form, address: v })}
        error={errors.address}
        placeholder="Số nhà, tên phố, phường/xã, quận/huyện, tỉnh/thành phố..."
        type="text"
      />

      <FormTextarea
        label="Chỉ dẫn chế tác & đóng gói đặc biệt (nếu có)"
        value={form.notes}
        onChange={(v) => setForm({ ...form, notes: v })}
        rows={2}
        placeholder="Ví dụ: Đóng gói hộp gỗ mộc làm quà tân gia, chèn rơm lúa..."
      />
    </div>
  );
}

function WorkshopForm({ form, setForm, errors, slots }) {
  return (
    <div className="space-y-5 rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 md:p-8">
      <div className="flex items-center justify-between border-b border-ceramic-border/50 pb-3">
        <h4 className="flex items-center gap-2 font-editorial text-lg font-bold text-ceramic-charcoal">
          <span>Phiếu Hẹn Đến Lò Gốm Biên Hòa (Workshop)</span>
        </h4>
        <span className="font-mono text-[10px] uppercase text-ceramic-slate">1-ON-1 NGHỆ NHÂN KÈM</span>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormInput
          label="Họ tên người đăng ký"
          required
          value={form.name}
          onChange={(v) => setForm({ ...form, name: v })}
          error={errors.wName}
          type="text"
        />
        <FormInput
          label="Số điện thoại"
          required
          value={form.phone}
          onChange={(v) => setForm({ ...form, phone: v })}
          error={errors.wPhone}
          type="tel"
        />
      </div>

      <FormInput
        label="Hòm thư điện tử (Email nhận xác nhận)"
        value={form.email}
        onChange={(v) => setForm({ ...form, email: v })}
        type="email"
        placeholder="ten@email.com"
      />

      <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-3">
        <FormInput
          label="Ngày hẹn tham gia"
          required
          value={form.date}
          onChange={(v) => setForm({ ...form, date: v })}
          error={errors.date}
          type="date"
          min={new Date().toISOString().slice(0, 10)}
        />

        <div className="md:col-span-1">
          <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-ceramic-slate">
            Ca giờ *
          </label>
          <select
            value={form.timeSlot}
            onChange={(e) => setForm({ ...form, timeSlot: e.target.value })}
            className="w-full border border-ceramic-border bg-ceramic-cream px-3 py-2.5 font-mono text-xs text-ceramic-charcoal transition-colors focus:border-ceramic-terracotta focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta"
            aria-label="Chọn ca giờ workshop"
          >
            {slots.map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </select>
          {errors.timeSlot && (
            <p className="animate-slide-down mt-1 font-mono text-[10px] text-ceramic-terracotta">{errors.timeSlot}</p>
          )}
        </div>

        <div className="md:col-span-1">
          <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-ceramic-slate">
            Số lượng người
          </label>
          <input
            type="number"
            min="1"
            max="10"
            value={form.attendees}
            onChange={(e) =>
              setForm({ ...form, attendees: Math.max(1, parseInt(e.target.value, 10) || 1) })
            }
            className="w-full border border-ceramic-border bg-ceramic-cream px-3 py-2.5 font-mono text-xs text-ceramic-charcoal transition-colors focus:border-ceramic-terracotta focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta"
            aria-label="Số lượng khách tham gia"
          />
          {errors.attendees && (
            <p className="animate-slide-down mt-1 font-mono text-[10px] text-ceramic-terracotta">{errors.attendees}</p>
          )}
        </div>
      </div>

      <FormTextarea
        label="Nội dung muốn thực hành sâu (nếu có)"
        value={form.notes}
        onChange={(v) => setForm({ ...form, notes: v })}
        rows={2}
        placeholder="Ví dụ: Muốn tự tay vuốt bình gốm, tập khắc chìm hoa cúc dây và chấm men Vert de Biên Hòa..."
      />
    </div>
  );
}

function PaymentSection({
  fulfillmentType,
  paymentMethod,
  setPaymentMethod,
  paymentConfirmed,
  setPaymentConfirmed,
  totalItemPrice,
  shippingFee,
  workshopFee,
  totalPrice,
  isSubmitting,
  formErrors = {},
}) {
  const animatedTotal = useCountUp(totalPrice, { duration: 480 });
  const paymentOptions = [
    { value: 'cod', label: 'Thanh Toán Khi Nhận Hàng', code: 'COD' },
    { value: 'momo', label: 'Momo QR', code: 'MOMO' },
  ];

  useEffect(() => {
    setPaymentConfirmed(false);
  }, [paymentMethod, setPaymentConfirmed]);

  return (
    <div className="space-y-6 rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 md:p-8">
      <div className="flex items-center justify-between border-b border-ceramic-border/50 pb-3">
        <h4 className="flex items-center gap-2 font-editorial text-lg font-bold text-ceramic-charcoal">
          <span>Hình Thức Thanh Toán & Biên Nhận Chi Phí</span>
        </h4>
        <span className="font-mono text-[10px] uppercase text-ceramic-slate">
          BẢO MẬT GIAO DỊCH
        </span>
      </div>

      <div className="grid grid-rows-2 gap-3">
        {paymentOptions.map((opt) => {
          const isSelected = paymentMethod === opt.value;
          return (
            <label
              key={opt.value}
              className={`
                flex cursor-pointer items-center justify-between border p-3 transition-all duration-200 active:scale-[0.99]
                ${isSelected
                  ? 'border-ceramic-charcoal bg-ceramic-cream ring-1 ring-ceramic-charcoal/30'
                  : 'border-ceramic-border bg-ceramic-paper hover:border-ceramic-terracotta'
                }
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
                <span className={`font-bold ${isSelected ? 'text-ceramic-charcoal' : 'text-ceramic-slate'
                  }`}>
                  {opt.label}
                </span>
              </div>
              <span className="font-mono text-[10px] text-ceramic-slate">{opt.code}</span>
            </label>
          );
        })}
      </div>

      <div className="space-y-2 border border-ceramic-border bg-ceramic-cream p-4 font-mono text-xs">
        <div className="flex justify-between text-ceramic-slate">
          <span>
            {fulfillmentType === 'artisan_craft'
              ? 'Chi phí chế tác gốm độc bản:'
              : 'Vé tham gia Workshop làng nghề:'}
          </span>
          <span className="font-medium text-ceramic-charcoal">
            {(fulfillmentType === 'artisan_craft' ? totalItemPrice : workshopFee).toLocaleString('vi-VN')}₫
          </span>
        </div>

        {shippingFee > 0 && fulfillmentType === 'artisan_craft' && (
          <div className="flex justify-between text-ceramic-slate">
            <span>Phí đóng gói hộp mộc & bảo hiểm:</span>
            <span className="font-medium text-ceramic-charcoal">{shippingFee.toLocaleString('vi-VN')}₫</span>
          </div>
        )}

        <div className="flex items-baseline justify-between border-t border-ceramic-border pt-3 text-ceramic-charcoal">
          <span className="text-xs font-bold uppercase tracking-wider text-ceramic-terracotta">
            TỔNG CỘNG THANH TOÁN:
          </span>
          <span className="font-editorial text-2xl font-bold tabular-nums">
            {animatedTotal.toLocaleString('vi-VN')}₫
          </span>
        </div>
      </div>

      <div key={paymentMethod} className="swap-enter">
        {paymentMethod === 'momo' && (
          <div className="space-y-4 border-t border-ceramic-border pt-6">
            <div className="flex items-center justify-between text-ceramic-charcoal">
              <span className="font-mono text-xs uppercase tracking-wider text-ceramic-terracotta">
                PHƯƠNG THỨC: Ví Momo
              </span>
              <span className="font-mono text-xs text-ceramic-slate">
                Số tiền cần thanh toán
              </span>
            </div>

            <div className="flex items-center justify-center gap-3 font-mono text-[11px] text-ceramic-slate">
              <span className="flex items-center gap-1">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-ceramic-terracotta/20 text-[9px] text-ceramic-terracotta">1</span>
                Mở app Momo
              </span>
              <span className="h-0.5 w-8 bg-ceramic-border" />
              <span className="flex items-center gap-1">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-ceramic-terracotta/20 text-[9px] text-ceramic-terracotta">2</span>
                Quét mã QR
              </span>
              <span className="h-0.5 w-8 bg-ceramic-border" />
              <span className="flex items-center gap-1">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-ceramic-terracotta/20 text-[9px] text-ceramic-terracotta">3</span>
                Xác nhận thanh toán
              </span>
            </div>

            <div className="flex flex-col items-center gap-3">
              <div className="relative">
                <img
                  src="/assets/payments/qr-momo.jpg"
                  alt="Mã QR thanh toán Momo"
                  className="h-40 w-40 rounded-lg border border-ceramic-border bg-ceramic-paper object-cover"
                />
                <div className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-ceramic-paper bg-ceramic-terracotta">
                  <span className="font-mono text-[8px] text-ceramic-paper">MOMO</span>
                </div>
              </div>
              <div className="space-y-1 text-center">
                <div className="font-editorial text-xl font-bold tabular-nums text-ceramic-terracotta">
                  {animatedTotal.toLocaleString('vi-VN')}₫
                </div>
                <div className="font-mono text-[10px] text-ceramic-slate">
                  Nhập số tiền: {animatedTotal.toLocaleString('vi-VN')}₫
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-ceramic-border bg-ceramic-cream p-3">
              <input
                type="checkbox"
                id="payment-confirmed-checkout"
                checked={paymentConfirmed}
                onChange={(e) => setPaymentConfirmed(e.target.checked)}
                className="h-4 w-4 rounded border-ceramic-border text-ceramic-terracotta focus:ring-ceramic-terracotta"
              />
              <label
                htmlFor="payment-confirmed-checkout"
                className={`font-mono text-xs ${paymentConfirmed ? 'font-medium text-ceramic-charcoal' : 'text-ceramic-slate'}`}
              >
                Tôi đã hoàn thành thanh toán qua Momo
              </label>
            </div>
          </div>
        )}

        {paymentMethod === 'cod' && (
          <div className="border-t border-ceramic-border pt-6">
            <div className="space-y-2 rounded-xl border border-ceramic-border bg-ceramic-cream p-4 text-center shadow-paper">
              <div className="font-mono text-xs uppercase tracking-wider text-ceramic-terracotta">
                THANH TOÁN KHI NHẬN HÀNG
              </div>
              <div className="font-editorial text-xl font-bold tabular-nums text-ceramic-terracotta">
                {animatedTotal.toLocaleString('vi-VN')}₫
              </div>
              <div className="font-mono text-[10px] text-ceramic-slate">
                Bạn sẽ thanh toán tiền mặt khi nhận được sản.
              </div>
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
            {isSubmitting
              ? 'Đang lập biên nhận...'
              : fulfillmentType === 'artisan_craft'
                ? 'Xác nhận đặt hàng chế tác thủ công'
                : 'Xác nhận đặt lịch hẹn tại lò gốm'}
          </span>
        </span>
      </Button>
    </div>
  );
}

function ConfirmationView({ data, currentItem, totalPrice, onBackHome, onNewDesign, fallbackImg }) {
  const isOrder = data.type === 'order';
  const refCode = isOrder ? data.data.orderId || 'GV-ORD-682914' : data.data.bookingId || 'GV-WS-114092';
  const displayImage = currentItem?.image || fallbackImg;

  return (
    <div className="page-enter space-y-8 rounded-2xl border border-ceramic-border bg-ceramic-paper p-8 text-center md:p-12">
      <div className="animate-seal mx-auto flex h-16 w-16 select-none items-center justify-center border-2 border-ceramic-terracotta font-editorial text-2xl font-bold text-ceramic-terracotta">
        ấn
      </div>

      {displayImage && (
        <div className="animate-scale-in flex justify-center">
          <div className="h-24 w-24 overflow-hidden border-2 border-ceramic-border bg-ceramic-cream">
            <img
              src={displayImage}
              alt={currentItem?.name || 'Sản phẩm'}
              className="h-full w-full object-cover object-center"
              onError={(e) => { e.target.style.display = 'none'; }}
            />
          </div>
        </div>
      )}

      <div className="animate-rise mx-auto max-w-lg space-y-2" style={{ animationDelay: '110ms' }}>
        <div className="font-mono text-[11px] uppercase tracking-widest text-ceramic-terracotta">
          {isOrder
            ? 'ĐÃ TIẾP NHẬN PHIẾU CHẾ TÁC GỐM ĐỘC BẢN'
            : 'ĐÃ GHI NHẬN LỊCH HẸN TẠI LÒ GỐM BIÊN HÒA (TÂN VẠN)'}
        </div>

        <h2 className="font-editorial text-3xl font-bold text-ceramic-charcoal">
          Mã số: {refCode}
        </h2>

        <p className="pt-1 font-body text-xs leading-relaxed text-ceramic-slate">
          Kính gửi quý khách <strong>{data.data.customerName}</strong>.
          {isOrder
            ? ' Nghệ nhân xưởng Biên Hòa đã tiếp nhận thông số bản vẽ 3D và tiến hành tạo phôi thô. Quá trình phơi se, khắc chìm, chấm men và nung lò rồng dự kiến 7 - 10 ngày.'
            : ` Xưởng Tân Vạn đã xếp bàn xoay riêng và chuẩn bị đất mộc cho bạn vào ngày ${data.data.date || 'theo hẹn'} (${data.data.timeSlot || 'Ca chiều'}).`}
        </p>
      </div>

      <div className="animate-rise mx-auto max-w-md space-y-2 border border-ceramic-border bg-ceramic-cream p-5 text-left font-mono text-xs" style={{ animationDelay: '190ms' }}>
        <div className="flex justify-between">
          <span className="text-ceramic-slate">MẪU GỐM:</span>
          <span className="font-bold text-ceramic-charcoal">{currentItem?.name || 'Sản phẩm gốm'}</span>
        </div>
        {currentItem?.customText && (
          <div className="flex justify-between">
            <span className="text-ceramic-slate">DẤU KHẮC MỘC:</span>
            <span className="font-bold text-ceramic-terracotta">"{currentItem.customText}"</span>
          </div>
        )}
        <div className="flex justify-between border-t border-ceramic-border pt-2 text-ceramic-charcoal">
          <span className="text-ceramic-slate">TỔNG THANH TOÁN:</span>
          <span className="font-bold tabular-nums">{totalPrice.toLocaleString('vi-VN')}₫</span>
        </div>
      </div>

      <div className="animate-rise flex flex-col items-center justify-center gap-3 pt-2 sm:flex-row" style={{ animationDelay: '270ms' }}>
        <Button variant="primary" size="md" onClick={onBackHome}>
          Về Trang Chủ Làng Gốm
        </Button>
        <Button variant="secondary" size="md" onClick={onNewDesign}>
          Tạo Mẫu Gốm Mới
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
          w-full border px-3.5 py-2.5 font-body text-xs
          ${error
            ? 'border-ceramic-terracotta bg-ceramic-cream/30 focus:border-ceramic-terracotta'
            : 'border-ceramic-border bg-ceramic-cream focus:border-ceramic-terracotta'
          }
          text-ceramic-charcoal transition-colors placeholder-ceramic-slate focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta
        `}
      />
      {error && <p className="animate-slide-down font-mono text-[10px] text-ceramic-terracotta" role="alert">{error}</p>}
    </div>
  );
}

function FormTextarea({ label, value, onChange, rows = 3, placeholder }) {
  const id = useId();
  return (
    <div className="space-y-1 text-xs">
      <label
        htmlFor={id}
        className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-ceramic-slate"
      >
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full border border-ceramic-border bg-ceramic-cream px-3.5 py-2.5 font-body text-ceramic-charcoal transition-colors placeholder-ceramic-slate focus:border-ceramic-terracotta focus:outline-none focus-visible:ring-1 focus-visible:ring-ceramic-terracotta"
      />
    </div>
  );
}
