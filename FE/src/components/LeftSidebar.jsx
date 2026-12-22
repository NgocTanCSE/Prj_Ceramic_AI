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

import React, { useState, useEffect, useRef } from 'react';
import { useCart } from '../contexts/CartContext';
import { useNavigation } from '../contexts/NavigationContext';
import Badge from '../ui/Badge';
import Icon from '../ui/Icon';

const USER = {
  name: 'Visionary Team',
  role: 'Creative Studio',
  avatar: 'V',
};

const menuItems = [
  { id: 'home', label: 'Trang chủ', desc: null, badge: null },
  { id: 'gallery', label: 'Thư viện mẫu', desc: null, badge: null },
  { id: 'ai-creator', label: 'Phác thảo mẫu', desc: null, badge: null },
  { id: 'studio-3d', label: 'Xưởng tạo hình', desc: null, badge: null },
  { id: 'newsroom', label: 'Bảng tin', desc: null, badge: null },
];

const MENU_ICONS = {
  home: 'home',
  gallery: 'grid',
  'ai-creator': 'cube',
  'studio-3d': 'vase',
  newsroom: 'news',
};

export default function LeftSidebar({
  mobileOpen,
  setMobileOpen,
  desktopOpen = true,
  setDesktopOpen,
  isChatOpen = false,
  setIsChatOpen,
}) {
  const { totalItems } = useCart();
  const { activeTab, setActiveTab } = useNavigation();
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [newsroomSeen, setNewsroomSeen] = useState(true);
  const settingsCloseRef = useRef(null);
  const drawerCloseRef = useRef(null);

  useEffect(() => {
    try {
      setNewsroomSeen(window.localStorage.getItem('gomviet_newsroom_seen') === '1');
    } catch (_) {
      setNewsroomSeen(true);
    }
  }, []);

  // Escape closes overlays; focus moves to the close button when settings opens.
  useEffect(() => {
    if (!showSettingsModal && !mobileOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      if (showSettingsModal) setShowSettingsModal(false);
      else if (mobileOpen) setMobileOpen?.(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSettingsModal, mobileOpen, setMobileOpen]);

  useEffect(() => {
    if (!showSettingsModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => settingsCloseRef.current?.focus(), 0);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(focusTimer);
    };
  }, [showSettingsModal]);

  const items = menuItems;

  // Sidebar - shared content, used for both desktop (always visible)
  // and mobile (slide-in drawer)
  const sidebarContent = (
    <>
      {/* Close button for mobile overlay */}
      {setMobileOpen && (
        <div className="lg:hidden absolute top-4 right-4 z-10">
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="w-8 h-8 rounded-lg bg-ceramic-stone/20 hover:bg-ceramic-stone/30 text-ceramic-charcoal flex items-center justify-center transition-all duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            aria-label="Đóng menu"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <div className="flex flex-col h-full">
        <div
          className="mb-8 cursor-pointer group rounded-lg transition-transform duration-300 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
          onClick={() => {
            setActiveTab('home');
            setMobileOpen?.(false);
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setActiveTab('home');
              setMobileOpen?.(false);
            }
          }}
          aria-label="Trang chủ Gốm Việt"
        >
          <p
            role="heading"
            aria-level="2"
            className="font-editorial text-2xl font-bold tracking-wide text-ceramic-charcoal uppercase leading-none group-hover:text-ceramic-terracotta transition-colors"
          >
            LÀNG GỐM BIÊN HÒA
          </p>
          <p className="text-[10px] tracking-[0.2em] uppercase text-ceramic-terracotta font-semibold mt-1.5">
            Bảo tồn và Phát triển Nghề Gốm Truyền Thống Việt Nam
          </p>
        </div>

        <nav aria-label="Điều hướng chính" className="flex-1">
          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-ceramic-slate/80 px-3.5 mb-2.5">

            </div>

            {items.map((item, index) => {
              const isActive = activeTab === item.id;
              const showNewBadge = item.id === 'newsroom' && !newsroomSeen;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'newsroom') {
                      try {
                        window.localStorage.setItem('gomviet_newsroom_seen', '1');
                      } catch (_) {
                        /* bỏ qua khi localStorage bị chặn */
                      }
                      setNewsroomSeen(true);
                    }
                    setActiveTab(item.id);
                    setMobileOpen?.(false);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`
                    relative w-full flex items-center justify-between px-3.5 py-3 rounded-2xl
                    transition-all duration-200 text-left group outline-none active:scale-[0.985]
                    focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-inset
                    ${isActive
                      ? 'bg-ceramic-paper text-ceramic-charcoal shadow-card ring-1 ring-ceramic-charcoal/5 font-semibold'
                      : 'text-ceramic-slate hover:bg-ceramic-cream/60 hover:text-ceramic-charcoal'
                    }
                  `}
                >
                  <span
                    aria-hidden="true"
                    className={`absolute left-0 top-1/2 -translate-y-1/2 h-6 w-[3px] rounded-r-full bg-ceramic-terracotta transition-all duration-300 ${
                      isActive ? 'opacity-100 scale-y-100' : 'opacity-0 scale-y-50'
                    }`}
                  />
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span
                      className={`flex-shrink-0 transition-all duration-300 ${isActive
                        ? 'text-ceramic-terracotta scale-105'
                        : 'text-ceramic-slate group-hover:text-ceramic-terracotta group-hover:scale-105'
                        }`}
                    >
                      <Icon name={MENU_ICONS[item.id]} size={20} />
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-[15px] font-medium leading-snug">{item.label}</div>
                      <div className="text-xs text-ceramic-slate truncate mt-0.5">
                        {item.desc}
                      </div>
                    </div>
                  </div>

                  {item.badge && (
                    <Badge
                      variant={isActive ? 'primary' : 'soft'}
                      size="xs"
                      className="ml-auto"
                    >
                      {item.badge}
                    </Badge>
                  )}
                  {showNewBadge && (
                    <Badge variant="primary" size="xs" className="ml-auto">
                      MỚI
                    </Badge>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="pt-4 border-t border-ceramic-border space-y-2.5">
          <button
            type="button"
            onClick={() => {
              setIsChatOpen && setIsChatOpen((prev) => !prev);
              setMobileOpen?.(false);
            }}
            className={`w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border text-sm transition-all duration-200 active:scale-[0.98] shadow-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 ${isChatOpen
              ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta font-semibold shadow-paper'
              : 'bg-ceramic-paper hover:bg-ceramic-cream text-ceramic-charcoal border-ceramic-border'
              }`}
            title="Tư vấn nghệ nhân gốm Biên Hòa"
            aria-label="Tư vấn nghệ nhân"
          >
            <Icon
              name="chat"
              size={16}
              className={`transition-colors ${isChatOpen ? 'text-ceramic-paper' : 'text-ceramic-charcoal'}`}
            />
            <span className="font-medium text-center">Tư vấn</span>
          </button>

          {/* Quick Đặt Lịch Button */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('schedule');
              setMobileOpen?.(false);
            }}
            className={`w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border text-sm transition-all duration-200 active:scale-[0.98] shadow-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 ${
              activeTab === 'schedule'
                ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta font-semibold shadow-paper'
                : 'bg-ceramic-paper hover:bg-ceramic-cream text-ceramic-charcoal border-ceramic-border'
            }`}
            title="Đặt lịch đến ngắm mẫu tại xưởng gốm"
            aria-label="Đặt lịch ngắm mẫu"
          >
            <Icon
              name="calendar"
              size={16}
              className={`transition-colors ${activeTab === 'schedule' ? 'text-ceramic-paper' : 'text-ceramic-charcoal'}`}
            />
            <span className="font-medium text-center">Đặt lịch ngắm mẫu</span>
          </button>

          {/* Quick Cart Button */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('cart');
              setMobileOpen?.(false);
            }}
            className={`w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border text-sm transition-all duration-200 active:scale-[0.98] shadow-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 ${activeTab === 'cart'
              ? 'bg-ceramic-paper text-ceramic-charcoal border-ceramic-border shadow-card ring-1 ring-ceramic-charcoal/5 font-semibold'
              : 'bg-ceramic-paper hover:bg-ceramic-cream text-ceramic-charcoal border-ceramic-border'
              }`}
          >
            <Icon
              name="bag"
              size={16}
              className={`transition-colors ${activeTab === 'cart' ? 'text-ceramic-terracotta' : 'text-ceramic-charcoal'}`}
            />
            <span className="font-medium text-center">Giỏ hàng</span>
            {totalItems > 0 && (
              <Badge key={totalItems} variant="primary" size="xs" className="animate-pop">
                {totalItems}
              </Badge>
            )}
          </button>



          {/* User Avatar & Controls (Bánh răng & Ẩn Sidebar) */}
          <div className="flex items-center justify-between gap-2 px-1 py-1">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div className="relative flex-shrink-0">
                <div className="w-9 h-9 rounded-xl bg-ceramic-terracotta text-ceramic-paper flex items-center justify-center font-editorial text-base font-bold shadow-paper">
                  {USER.avatar}
                </div>
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-state-success ring-2 ring-ceramic-paper" />
              </div>
              <div className="overflow-hidden">
                <div className="text-xs font-bold text-ceramic-charcoal truncate">
                  {USER.name}
                </div>
                <div className="text-[10px] text-ceramic-slate truncate">
                  {USER.role}
                </div>
              </div>
            </div>

            {/* Action buttons: Gear Settings & Collapse Sidebar */}
            <div className="flex items-center gap-1 flex-shrink-0">
              {/* Nút Bánh Răng */}
              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="w-7 h-7 rounded-lg hover:bg-ceramic-paper text-ceramic-slate hover:text-ceramic-charcoal border border-transparent hover:border-ceramic-border flex items-center justify-center transition-all duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                title="Cài đặt xưởng"
                aria-label="Cài đặt xưởng"
              >
                <Icon name="settings" size={14} />
              </button>

              {/* Nút Ẩn Sidebar */}
              <button
                type="button"
                onClick={() => {
                  if (setDesktopOpen) setDesktopOpen(false);
                  if (setMobileOpen) setMobileOpen(false);
                }}
                className="w-7 h-7 rounded-lg hover:bg-ceramic-paper text-ceramic-slate hover:text-ceramic-charcoal border border-transparent hover:border-ceramic-border flex items-center justify-center transition-all duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                title="Ẩn thanh điều hướng"
                aria-label="Ẩn thanh điều hướng"
              >
                <Icon name="panelLeftClose" size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );

  // On mobile: we render the sidebar as a slide-in drawer triggered by App.
  // On desktop: always visible fixed sidebar.
  return (
    <>
      {/* Desktop fixed sidebar */}
      {desktopOpen && (
        <aside
          data-lenis-prevent
          className="animate-sidebar-in hidden lg:flex lg:w-72 lg:h-[100dvh] lg:flex-shrink-0 lg:bg-ceramic-cream lg:border-r lg:border-ceramic-border lg:flex-col lg:overflow-y-auto lg:overscroll-contain lg:select-none lg:z-30 lg:transition-all"
        >
          <div className="p-6 h-full">{sidebarContent}</div>
        </aside>
      )}

      {/* Collapsed sidebar rail: takes layout space instead of floating over
          the page heading and blocking clicks when the sidebar is hidden. */}
      {!desktopOpen && (
        <aside className="animate-fade-in hidden lg:flex lg:w-14 lg:h-[100dvh] lg:flex-shrink-0 lg:flex-col lg:items-center lg:py-4 lg:bg-ceramic-cream lg:border-r lg:border-ceramic-border lg:z-30">
          <button
            type="button"
            onClick={() => setDesktopOpen && setDesktopOpen(true)}
            className="w-9 h-9 rounded-xl bg-ceramic-paper border border-ceramic-border shadow-paper text-ceramic-charcoal hover:bg-ceramic-cream hover:border-ceramic-terracotta flex items-center justify-center transition-all group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
            title="Mở thanh điều hướng"
            aria-label="Mở thanh điều hướng"
          >
            <Icon
              name="panelLeftOpen"
              size={16}
              className="text-ceramic-slate group-hover:text-ceramic-terracotta transition-colors"
            />
          </button>
        </aside>
      )}

      {/* Mobile drawer */}
      {setMobileOpen !== undefined && (
        <>
          {/* Overlay - only on mobile */}
          {mobileOpen && (
            <div
              className="animate-fade-in lg:hidden fixed inset-0 bg-ceramic-charcoal/40 z-40"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
          )}

          {/* Drawer. `invisible` while closed keeps its buttons out of the tab
              order and screen readers; `data-lenis-prevent` lets the drawer
              scroll natively instead of scrolling the page behind it. */}
          <aside
            className={`
              lg:hidden fixed top-0 left-0 h-[100dvh] w-72 z-50
              bg-ceramic-cream border-r border-ceramic-border flex flex-col
              transform transition-all duration-300 ease-out will-change-transform
              select-none
              ${mobileOpen
                ? 'translate-x-0 visible opacity-100'
                : '-translate-x-full invisible opacity-0 pointer-events-none'}
            `}
            aria-label="Điều hướng di động"
            aria-hidden={!mobileOpen}
          >
            <div data-lenis-prevent className="p-6 pt-14 h-full overflow-y-auto overscroll-contain">
              {sidebarContent}
            </div>
          </aside>

          {/* Floating hamburger trigger - always visible on mobile */}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="
              lg:hidden fixed top-5 left-5 z-30
              w-11 h-11 rounded-2xl bg-ceramic-paper shadow-card
              flex items-center justify-center
              text-ceramic-charcoal
              hover:bg-ceramic-cream hover:border-ceramic-terracotta active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
              transition-all duration-200
            "
            aria-label="Mở menu"
          >
            <Icon name="menu" size={20} />
          </button>
        </>
      )}

      {/* Settings Modal (Cài đặt) */}
      {showSettingsModal && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-ceramic-charcoal/40 p-4 animate-fade-in"
          onClick={() => setShowSettingsModal(false)}
          role="presentation"
        >
          <div
            className="bg-ceramic-paper border border-ceramic-border w-full max-w-sm rounded-2xl shadow-card p-6 space-y-5 animate-scale-in"
            role="dialog"
            aria-modal="true"
            aria-label="Cài đặt xưởng gốm"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-ceramic-border pb-3">
              <div className="flex items-center gap-2">
                <Icon name="settings" size={16} className="text-ceramic-terracotta" />
                <h3 className="font-editorial text-lg font-bold text-ceramic-charcoal">Cài đặt xưởng gốm</h3>
              </div>
              <button
                ref={settingsCloseRef}
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="w-8 h-8 rounded-lg hover:bg-ceramic-cream text-ceramic-slate hover:text-ceramic-charcoal flex items-center justify-center transition-all duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
                aria-label="Đóng cài đặt"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <div className="space-y-3.5 text-xs font-mono">
              <div className="flex items-center justify-between py-1 border-b border-ceramic-border/50">
                <span className="text-ceramic-slate">Chế độ hiển thị 3D</span>
                <span className="font-bold text-ceramic-charcoal">WebGL Phản Xạ Cao</span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-ceramic-border/50">
                <span className="text-ceramic-slate">Hệ thống lò</span>
                <span className="font-bold text-ceramic-terracotta">Lò rồng 1220°C Tân Vạn</span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-ceramic-border/50">
                <span className="text-ceramic-slate">Đơn vị sáng tạo</span>
                <span className="font-bold text-ceramic-charcoal">Visionary Team</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-ceramic-slate">Phiên bản</span>
                <span className="text-ceramic-slate">Atelier Biên Hòa v1.2.0</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowSettingsModal(false)}
              className="w-full py-2.5 bg-ceramic-terracotta hover:bg-ceramic-terracotta/90 text-ceramic-paper text-xs font-mono uppercase tracking-wider rounded-xl transition-all duration-200 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              Đóng cài đặt
            </button>
          </div>
        </div>
      )}
    </>
  );
}
