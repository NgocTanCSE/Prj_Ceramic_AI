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

import React, { useState, useRef, useCallback } from 'react';
import RightSidebar from '../components/RightSidebar';
import CeramicCanvas3D from '../components/CeramicCanvas3D';
import { useDesign } from '../contexts/DesignContext';
import { useToast } from '../contexts/ToastContext';
import { useNavigation } from '../contexts/NavigationContext';
import { useScrollReveal } from '../hooks/useScrollReveal';
import Button from '../ui/Button';

/**
 * StudioScreen — Xưởng tạo hình 3D.
 *
 * S2: màn này KHÔNG được tự dựng scene Three.js nữa. Trước đây nó có một bản
 * sao ~400 dòng của `CeramicCanvas3D` (renderer, camera, đèn, rotationGroup,
 * bóng đổ, controls, vòng animate) và bản sao đó KHÔNG gọi `attachCeramicDecals`.
 * Hệ quả: chọn họa tiết / tải decal / nhập chữ khắc ở bảng bên phải không làm
 * đổi một pixel nào — "cài đặt không dùng được".
 *
 * Giờ chỉ còn MỘT đường dựng hình. Camera và thao tác đi qua `apiRef` (S3).
 */
export default function StudioScreen() {
  const [showRightSidebar, setShowRightSidebar] = useState(true);
  const [isRotating, setIsRotating] = useState(true);
  const [zoomLevel, setZoomLevel] = useState(100);
  const [modelScale, setModelScale] = useState(1);

  const {
    modelType,
    glazeColor,
    glazeRoughness,
    glazeName,
    pattern,
    patternImage,
    patternTransform,
    customText,
    textTransform,
    interactionMode,
    setInteractionMode,
    activeElement,
    setActiveElement,
    customLathePoints,
    customGlbUrl,
    photoViewElevationDeg,
    selectedProduct,
    isAiDeconstructing,
    aiAnalysisResult,
    glazeOverride,
  } = useDesign();
  const { showToast } = useToast();
  const { setActiveTab } = useNavigation();

  const hasSelectedProduct = !!selectedProduct;
  const hasAnyDesign = hasSelectedProduct || !!customLathePoints || !!customGlbUrl || !!patternImage;
  const containerRef = useRef(null);
  const canvasApiRef = useRef(null);
  useScrollReveal(containerRef);

  const isDragMode = interactionMode === 'drag-pattern' || interactionMode === 'drag-text';
  const isAltPressed = false;

  /** S3: ảnh chụp cho giỏ hàng / trang đặt lịch — đi qua API của canvas. */
  const getSnapshot = useCallback(() => {
    try {
      return canvasApiRef.current?.captureSnapshot?.() || null;
    } catch (_) {
      return null;
    }
  }, []);

  const handleSnapshot = () => {
    const dataUrl = getSnapshot();
    if (!dataUrl) {
      showToast('Không thể chụp ảnh từ canvas WebGL.', 'error');
      return;
    }
    const link = document.createElement('a');
    link.download = `tieu-ban-gom-${modelType}-${Date.now()}.png`;
    link.href = dataUrl;
    link.click();
    showToast('Đã chụp tiêu bản kết quả render vào máy!');
  };

  return (
    <div ref={containerRef} className="relative w-full h-[100dvh] md:h-full flex-1 flex overflow-hidden bg-ceramic-cream select-none">
      <div className="absolute bottom-5 left-5 pointer-events-none hidden sm:flex flex-col gap-1.5 z-10">
        <div className="bg-ceramic-paper/80 backdrop-blur-md px-3 py-2 rounded-full border border-ceramic-border text-[11px] font-mono text-ceramic-warmGray shadow-paper flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-state-success animate-pulse" />
          <span>Kéo xoay 360° • Cuộn phóng to ({zoomLevel}%)</span>
        </div>
        <div className="bg-ceramic-paper/70 backdrop-blur-md px-3 py-1.5 rounded-full border border-ceramic-border/60 text-[10px] font-mono text-ceramic-slate shadow-paper hidden lg:flex items-center gap-2.5">
          <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">Alt</kbd> + kéo: di chuyển họa tiết</span>
          <span className="w-px h-3 bg-ceramic-border" />
          <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">R</kbd> đặt lại</span>
          <span className="w-px h-3 bg-ceramic-border" />
          <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">Space</kbd> xoay</span>
        </div>
      </div>

      <div className="relative flex-1 h-full min-w-0 flex flex-col">
        {showRightSidebar && (
          <button
            type="button"
            onClick={() => setShowRightSidebar(false)}
            className="
              absolute top-5 right-6 z-20
              bg-ceramic-paper/95 backdrop-blur-md hover:bg-ceramic-terracotta hover:text-ceramic-paper text-ceramic-charcoal
              p-2.5 border border-ceramic-border hover:border-ceramic-terracotta transition-all rounded-xl shadow-paper cursor-pointer
              flex items-center justify-center group focus-visible:ring-2 focus-visible:ring-ceramic-terracotta
            "
            title="Ẩn bảng tạo tác"
            aria-label="Ẩn bảng tạo tác"
          >
            <svg className="w-4 h-4 transition-transform group-hover:translate-x-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        )}

        {!showRightSidebar && (
          <button
            type="button"
            onClick={() => setShowRightSidebar(true)}
            className="
              absolute top-5 right-6 z-30
              px-3.5 py-2.5 bg-ceramic-paper/95 backdrop-blur-md border border-ceramic-border rounded-xl shadow-card
              text-ceramic-charcoal hover:bg-ceramic-cream hover:border-ceramic-terracotta flex items-center gap-2 text-xs font-medium
              transition-all group cursor-pointer focus-visible:ring-2 focus-visible:ring-ceramic-terracotta animate-in fade-in duration-200
            "
            title="Mở bảng điều khiển tạo tác"
            aria-label="Mở bảng điều khiển tạo tác"
          >
            <svg className="w-4 h-4 text-ceramic-slate group-hover:text-ceramic-terracotta transition-colors" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect width="18" height="18" x="3" y="3" rx="2" />
              <path d="M15 3v18" />
              <path d="m11 9-3 3 3 3" />
            </svg>
            <span className="font-mono text-[11px] uppercase tracking-wider font-semibold">Bảng tạo tác</span>
          </button>
        )}

        <div className="w-full flex-1 min-h-0 relative">
          {isAiDeconstructing && (
            <div className="absolute top-5 left-5 z-20 flex items-center gap-2.5 bg-ceramic-paper/95 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-ceramic-terracotta/40 shadow-card text-xs font-mono text-ceramic-charcoal animate-in fade-in">
              <span className="w-2.5 h-2.5 rounded-full bg-ceramic-terracotta animate-ping flex-shrink-0" />
              <span className="font-semibold text-ceramic-terracotta">✦ AI Nghệ Nhân:</span>
              <span className="text-ceramic-slate">Đang bóc tách phôi 3D & hoa văn từ ảnh thật...</span>
            </div>
          )}
          {!isAiDeconstructing && (customLathePoints || patternImage) && (
            <div className="absolute top-5 left-5 z-20 hidden md:flex items-center gap-2.5 bg-ceramic-paper/90 backdrop-blur-md px-3 py-1.5 rounded-2xl border border-ceramic-border shadow-paper text-xs font-mono text-ceramic-charcoal animate-in fade-in">
              <span className="w-2 h-2 rounded-full bg-state-success flex-shrink-0" />
              <span className="font-semibold text-ceramic-charcoal">✦ AI Phôi Thực Tế:</span>
              <span className="text-ceramic-slate text-[11px]">
                {customLathePoints ? 'Biên dạng tiện độc bản' : 'Dáng gốm chuẩn'} • {patternImage ? 'Hoa văn bóc tách độc bản' : 'Men độc bản'}
                {aiAnalysisResult?.family ? ` • ${aiAnalysisResult.family}` : ''}
              </span>
            </div>
          )}

          {(isAltPressed || isDragMode) && (
            <div className="absolute top-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 bg-ceramic-charcoal/92 text-ceramic-paper px-4 py-2 rounded-2xl shadow-card backdrop-blur-md text-xs font-mono border border-ceramic-paper/10 animate-in fade-in duration-200">
              <span className="w-2.5 h-2.5 rounded-full bg-state-success animate-pulse flex-shrink-0" />
              <span className="font-semibold text-ceramic-paper">
                {activeElement === 'text' || interactionMode === 'drag-text' ? '✍️ Di chuyển Chữ khắc' : '🎨 Di chuyển Hoa văn'}
              </span>
              <span className="hidden sm:inline text-[11px] text-ceramic-paper/80 border-l border-ceramic-paper/20 pl-2.5">
                Kéo chuột trên gốm để đặt vị trí (đáy mộc, lòng trong, miệng, thân)
              </span>
              {pattern !== 'none' && customText?.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const next = (activeElement === 'pattern' && interactionMode !== 'drag-text') ? 'text' : 'pattern';
                    setActiveElement(next);
                    if (interactionMode !== 'orbit') {
                      setInteractionMode(next === 'pattern' ? 'drag-pattern' : 'drag-text');
                    }
                  }}
                  className="ml-1 px-2.5 py-1 bg-ceramic-paper/20 hover:bg-ceramic-paper/30 rounded-lg text-[10px] text-ceramic-paper transition-colors cursor-pointer font-semibold flex items-center gap-1"
                  title="Chuyển đổi đối tượng di chuyển trên gốm"
                >
                  <span>Đổi sang:</span>
                  <span className="text-ceramic-terracotta font-bold">{activeElement === 'pattern' ? '✍️ Chữ' : '🎨 Hoa văn'}</span>
                </button>
              )}
            </div>
          )}

          {/* S2: MỘT đường dựng hình duy nhất — có decal, có men, có chữ khắc. */}
          <CeramicCanvas3D
            apiRef={canvasApiRef}
            glbUrl={customGlbUrl}
            modelType={modelType}
            glazeColor={glazeColor}
            glazeRoughness={glazeRoughness}
            glazeName={glazeName}
            glazeOverride={glazeOverride}
            pattern={pattern}
            patternImage={patternImage}
            patternTransform={patternTransform}
            rimStyle="brown"
            customText={customText}
            textTransform={textTransform}
            customLathePoints={customLathePoints}
            modelScale={modelScale}
            showControls={false}
            showInteractionPill={false}
            defaultElevationDeg={photoViewElevationDeg}
            onRotateChange={setIsRotating}
            onZoomChange={setZoomLevel}
          />

          {!hasAnyDesign && (
            <div className="absolute inset-0 bg-ceramic-paper/70 backdrop-blur-sm flex items-center justify-center z-30">
              <div className="text-center space-y-5 max-w-sm px-6">
                <div className="text-3xl text-ceramic-terracotta font-editorial">●</div>
                <div className="space-y-2">
                  <h4 className="font-editorial text-xl font-bold text-ceramic-charcoal">
                    Chưa chọn sản phẩm gốm
                  </h4>
                  <p className="text-xs text-ceramic-slate font-body">
                    Hãy chọn một mẫu gốm từ Thư viện, tạo mới qua AI Creator,
                    hoặc nhấn nút bên dưới để chuyển đến Thư viện mẫu.
                  </p>
                </div>
                <div className="flex gap-2 justify-center">
                  <Button variant="primary" size="sm" onClick={() => setActiveTab('gallery')}>
                    Chọn từ Thư viện
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setActiveTab('ai-co-creator')}>
                    Tạo bởi AI
                  </Button>
                </div>
              </div>
            </div>
          )}

          {isAiDeconstructing && (
            <div className="absolute inset-0 bg-ceramic-paper/80 backdrop-blur-sm flex items-center justify-center z-30">
              <div className="text-center space-y-4 max-w-sm px-6">
                <div className="w-12 h-12 mx-auto text-ceramic-terracotta animate-spin border-3 border-ceramic-terracotta border-t-transparent rounded-full" />
                <div className="space-y-1.5">
                  <h4 className="font-editorial text-lg font-bold text-ceramic-charcoal">
                    Đang đúc phôi 3D từ ảnh
                  </h4>
                  <p className="text-xs text-ceramic-slate font-body">
                    Hệ thị giác đang tách nền, đo biên dạng và áp men thật từ ảnh gốc.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Thanh công cụ khung nhìn 3D */}
          <div className="absolute bottom-5 right-5 flex flex-wrap items-center gap-1.5 bg-ceramic-paper/92 backdrop-blur-md px-3 py-1.5 rounded-2xl border border-ceramic-border shadow-card text-xs font-mono text-ceramic-charcoal z-10 max-w-[calc(100%-2.5rem)]">
            <span
              className="px-2 py-1 text-[10px] font-bold tabular-nums text-ceramic-slate border-r border-ceramic-border/60"
              title="Mức phóng hiện tại"
            >
              {zoomLevel}%
            </span>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.toggleAutoRotate?.()}
              title="Bật/Tắt xoay tự động 360 độ (Space)"
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer font-semibold ${isRotating
                ? 'bg-ceramic-terracotta text-ceramic-paper shadow-paper'
                : 'hover:bg-ceramic-beige text-ceramic-slate'
                }`}
            >
              {isRotating ? 'Đang xoay 360°' : 'Tạm dừng xoay'}
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.fitCamera?.()}
              title="Thu phóng vừa khung nhìn"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Vừa khung
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.resetCamera?.()}
              title="Đặt lại góc nhìn chính diện (R)"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Chính diện
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.viewTop?.()}
              title="Soi thẳng miệng gốm & lòng bên trong"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Xem miệng
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.viewBottom?.()}
              title="Soi thẳng đáy gốm & dấu khắc chân mộc"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate cursor-pointer"
            >
              Xem đáy
            </button>

            <button
              type="button"
              onClick={handleSnapshot}
              title="Chụp ảnh render độ nét cao về máy"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all text-ceramic-slate flex items-center gap-1 cursor-pointer"
            >
              <span>Chụp ảnh</span>
            </button>
          </div>
        </div>
      </div>

      <div
        className={`
          h-full flex-shrink-0 z-20 transition-all duration-300 ease-in-out
          ${showRightSidebar ? 'w-84 md:w-96 translate-x-0 opacity-100' : 'w-0 translate-x-full opacity-0 pointer-events-none overflow-hidden'}
        `}
      >
        <RightSidebar
          onClose={() => setShowRightSidebar(false)}
          modelScale={modelScale}
          onModelScaleChange={setModelScale}
          onGetSnapshot={getSnapshot}
        />
      </div>
    </div>
  );
}
