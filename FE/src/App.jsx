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

import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { NavigationProvider, useNavigation } from './contexts/NavigationContext';
import { DesignProvider } from './contexts/DesignContext';
import { CartProvider } from './contexts/CartContext';
import { ToastProvider } from './contexts/ToastContext';
import { registerLenis } from './motion/scrollToTop';

import LeftSidebar from './components/LeftSidebar';
import ChatbotAI from './components/ChatbotAI';

import HomeScreen from './screens/HomeScreen';
import GalleryScreen from './screens/GalleryScreen';
import AICoCreatorScreen from './screens/AICoCreatorScreen';
import StudioScreen from './screens/StudioScreen';
import CartScreen from './screens/CartScreen';
import CheckoutScreen from './screens/CheckoutScreen';

// Lazy-load ScheduleScreen — only fetched when user navigates to it
const ScheduleScreen = lazy(() => import('./screens/ScheduleScreen'));
const NewsroomScreen = lazy(() => import('./screens/NewsroomScreen'));

import './index.css';

import PageTransition from './motion/PageTransition';
import Icon from './ui/Icon';

// Screens that own the full viewport (fixed layout, no page scroll) must not
// get an entering transform — it would cut off the 3D canvas. They still get
// an opacity-only fade so tab switches never snap abruptly.
const FULL_BLEED_TABS = new Set(['studio-3d', 'ai-creator']);

function LoadingFallback({ label }) {
  return (
    <div className="w-full h-full min-h-[60dvh] flex flex-col items-center justify-center gap-4 bg-ceramic-paper animate-fade-in">
      <div className="w-8 h-8 rounded-full border-[3px] border-ceramic-terracotta border-t-transparent animate-spin" />
      <div className="text-ceramic-slate font-body text-xs">{label}</div>
    </div>
  );
}

function ScreenRouter() {
  const { activeTab } = useNavigation();

  const screens = {
    home: <HomeScreen />,
    gallery: <GalleryScreen />,
    'ai-creator': <AICoCreatorScreen />,
    'studio-3d': <StudioScreen />,
    cart: <CartScreen />,
    checkout: <CheckoutScreen />,
    schedule: (
      <Suspense fallback={<LoadingFallback label="Đang tải trang đặt lịch…" />}>
        <ScheduleScreen />
      </Suspense>
    ),
    newsroom: (
      <Suspense fallback={<LoadingFallback label="Đang tải bảng tin…" />}>
        <NewsroomScreen />
      </Suspense>
    ),
  };

  const content = screens[activeTab] ?? screens.home;

  if (FULL_BLEED_TABS.has(activeTab)) {
    return (
      <PageTransition key={activeTab} variant="fade" className="h-full min-h-0 flex flex-col">
        {content}
      </PageTransition>
    );
  }

  return (
    <PageTransition key={activeTab} className="min-h-full">
      {content}
    </PageTransition>
  );
}

function AppShell() {
  const { activeTab } = useNavigation();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [isChatOpen, setIsChatOpen] = useState(false);

  const mainRef = useRef(null);
  const contentRef = useRef(null);
  const lenisRef = useRef(null);
  const progressBarRef = useRef(null);

  const isFullBleed = FULL_BLEED_TABS.has(activeTab);

  // Lenis owns scrolling on <main> for scrollable screens. Full-bleed screens
  // (studio / AI creator) keep native scrolling for their internal panels.
  useEffect(() => {
    const mainEl = mainRef.current;
    const contentEl = contentRef.current;
    if (!mainEl || !contentEl) return undefined;

    const reduced = typeof window !== 'undefined'
      && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (isFullBleed || reduced) {
      registerLenis(null);
      return undefined;
    }

    const lenis = new Lenis({
      wrapper: mainEl,
      content: contentEl,
      duration: 0.85,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      gestureOrientation: 'vertical',
      smoothWheel: true,
      wheelMultiplier: 1,
      touchMultiplier: 1.5,
      infinite: false,
    });
    lenisRef.current = lenis;
    registerLenis(lenis);

    const updateProgress = (progress) => {
      const bar = progressBarRef.current;
      if (!bar) return;
      const value = Math.min(1, Math.max(0, Number(progress) || 0));
      bar.style.transform = `scaleX(${value})`;
      bar.style.opacity = value > 0.01 ? '1' : '0';
    };

    lenis.on('scroll', (e) => {
      updateProgress(e?.progress ?? (lenis.limit ? lenis.scroll / lenis.limit : 0));
    });

    let rafId;
    function raf(time) {
      lenis.raf(time);
      rafId = requestAnimationFrame(raf);
    }
    rafId = requestAnimationFrame(raf);

    return () => {
      cancelAnimationFrame(rafId);
      lenis.destroy();
      lenisRef.current = null;
      registerLenis(null);
    };
  }, [activeTab, isFullBleed]);

  // Reset scroll to top when changing screens.
  useEffect(() => {
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
    } else if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
    const bar = progressBarRef.current;
    if (bar) {
      bar.style.transform = 'scaleX(0)';
      bar.style.opacity = '0';
    }
  }, [activeTab]);

  return (
    <div className="min-h-[100dvh] bg-ceramic-paper text-ceramic-charcoal font-body flex">
      {/* Left Editorial Sidebar */}
      <LeftSidebar
        mobileOpen={mobileSidebarOpen}
        setMobileOpen={setMobileSidebarOpen}
        desktopOpen={desktopSidebarOpen}
        setDesktopOpen={setDesktopSidebarOpen}
        isChatOpen={isChatOpen}
        setIsChatOpen={setIsChatOpen}
      />

      {/* Main Content Well with Smooth Lenis Momentum Scroll */}
      <main
        ref={mainRef}
        className={`flex-1 min-w-0 h-[100dvh] bg-ceramic-paper relative ${isFullBleed ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain'}`}
      >
        {/* Zero-height sticky track: the 3px progress bar never adds scroll height
            or shifts layout, and it updates through a ref (no per-frame re-render). */}
        {!isFullBleed && (
          <div className="sticky top-0 z-50 h-0 pointer-events-none" aria-hidden="true">
            <div
              ref={progressBarRef}
              className="h-[3px] w-full origin-left bg-ceramic-terracotta"
              style={{ transform: 'scaleX(0)', opacity: 0, transition: 'opacity 0.2s ease' }}
            />
          </div>
        )}

        <div
          ref={contentRef}
          className={`w-full min-h-full ${isFullBleed ? 'h-full flex flex-col overflow-hidden' : ''}`}
        >
          <ScreenRouter />
        </div>
      </main>

      {/* Mobile chat trigger: the sidebar is closed on small screens, so the
          advisor entry point must stay reachable without opening the menu.
          Hidden on full-bleed studio/AI screens where it would cover toolbars. */}
      {!isChatOpen && !isFullBleed && (
        <button
          type="button"
          onClick={() => setIsChatOpen(true)}
          className="lg:hidden fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full border border-ceramic-border bg-ceramic-paper px-4 py-2.5 text-xs font-medium text-ceramic-charcoal shadow-card transition-all duration-200 animate-scale-in hover:-translate-y-0.5 hover:border-ceramic-terracotta hover:text-ceramic-terracotta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 active:scale-95"
          aria-label="Mở tư vấn nghệ nhân"
          title="Tư vấn nghệ nhân"
        >
          <Icon name="chat" size={16} className="text-ceramic-terracotta" />
          <span>Tư vấn</span>
        </button>
      )}

      {/* Float Agent Assistant */}
      <ChatbotAI isOpen={isChatOpen} setIsOpen={setIsChatOpen} />
    </div>
  );
}

function Root() {
  return (
    <NavigationProvider>
      <DesignProvider>
        <CartProvider>
          <ToastProvider>
            <AppShell />
          </ToastProvider>
        </CartProvider>
      </DesignProvider>
    </NavigationProvider>
  );
}

export default Root;
