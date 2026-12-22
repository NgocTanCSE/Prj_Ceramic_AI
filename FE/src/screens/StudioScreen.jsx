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
import ConfirmDialog from '../components/ConfirmDialog';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import { useDesign } from '../contexts/DesignContext';
import { useNavigation } from '../contexts/NavigationContext';
import { useToast } from '../contexts/ToastContext';
import { useScrollReveal } from '../hooks/useScrollReveal';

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
  // Desktop: the tool panel is open beside the canvas. Mobile: it is an
  // overlay drawer, so start closed to keep the 3D stage usable.
  const [showRightSidebar, setShowRightSidebar] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia('(min-width: 768px)').matches;
  });
  const [isRotating, setIsRotating] = useState(true);
  const [isAltPressed, setIsAltPressed] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(100);
  const [modelScale, setModelScale] = useState(1);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const {
    hasActiveDesign,
    clearStudioDesign,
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
    isAiDeconstructing,
    aiAnalysisResult,
    glazeOverride,
  } = useDesign();
  const { setActiveTab } = useNavigation();
  const { showToast } = useToast();

  const containerRef = useRef(null);
  const canvasApiRef = useRef(null);
  useScrollReveal(containerRef);

  const isDragMode = interactionMode === 'drag-pattern' || interactionMode === 'drag-text';

  const handleConfirmClearDesign = () => {
    setShowClearConfirm(false);
    clearStudioDesign();
    showToast('Đã xóa thiết kế hiện tại.');
  };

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
      {hasActiveDesign && (
        <div className="absolute bottom-5 left-5 pointer-events-none hidden sm:flex flex-col gap-1.5 z-10">
          <div className="bg-ceramic-paper/80 backdrop-blur-md px-3 py-2 rounded-full border border-ceramic-border text-[11px] font-mono text-ceramic-warmGray shadow-paper flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-state-success animate-pulse" />
            <span>Kéo để xoay 360° • Cuộn phóng to ({zoomLevel}%)</span>
          </div>
          <div className="bg-ceramic-paper/70 backdrop-blur-md px-3 py-1.5 rounded-full border border-ceramic-border/60 text-[10px] font-mono text-ceramic-slate shadow-paper hidden lg:flex items-center gap-2.5">
            <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">Alt</kbd> + kéo: dời họa văn/chữ</span>
            <span className="w-px h-3 bg-ceramic-border" />
            <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">R</kbd> đặt lại</span>
            <span className="w-px h-3 bg-ceramic-border" />
            <span><kbd className="px-1 py-0.5 bg-ceramic-paper border border-ceramic-border rounded text-[9px] font-bold">Space</kbd> xoay</span>
          </div>
        </div>
      )}

      <div className="relative flex-1 h-full min-w-0 flex flex-col">
        {hasActiveDesign && showRightSidebar && (
          <button
            type="button"
            onClick={() => setShowRightSidebar(false)}
            className="
              absolute top-5 right-6 z-20
              bg-ceramic-paper/95 backdrop-blur-md hover:bg-ceramic-terracotta hover:text-ceramic-paper text-ceramic-charcoal
              p-2.5 border border-ceramic-border hover:border-ceramic-terracotta transition-all duration-200 rounded-xl shadow-paper cursor-pointer active:scale-90
              flex items-center justify-center group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
            "
            title="Ẩn bảng tạo tác"
            aria-label="Ẩn bảng tạo tác"
          >
            <Icon
              name="panelRightClose"
              size={16}
              className="transition-transform group-hover:translate-x-0.5"
            />
          </button>
        )}

        {hasActiveDesign && !showRightSidebar && (
          <button
            type="button"
            onClick={() => setShowRightSidebar(true)}
            className="
              absolute top-5 right-5 md:right-6 z-30
              px-3.5 py-2.5 bg-ceramic-paper/95 backdrop-blur-md border border-ceramic-border rounded-xl shadow-card
              text-ceramic-charcoal hover:bg-ceramic-cream hover:border-ceramic-terracotta flex items-center gap-2 text-xs font-medium
              transition-all duration-200 group cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 animate-fade-in
            "
            title="Mở bảng điều khiển tạo tác"
            aria-label="Mở bảng điều khiển tạo tác"
          >
            <Icon
              name="panelRightOpen"
              size={16}
              className="text-ceramic-slate group-hover:text-ceramic-terracotta transition-colors"
            />
            <span className="font-mono text-[11px] uppercase tracking-wider font-semibold">Bảng tạo tác</span>
          </button>
        )}

        <div className="w-full flex-1 min-h-0 relative">
          {hasActiveDesign ? (
            <>
          {isAiDeconstructing && (
            <div className="absolute top-5 left-5 z-20 flex items-center gap-2.5 bg-ceramic-paper/95 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-ceramic-terracotta/40 shadow-card text-xs font-mono text-ceramic-charcoal animate-fade-in">
              <span className="w-2.5 h-2.5 rounded-full bg-ceramic-terracotta animate-ping flex-shrink-0" />
              <span className="font-semibold text-ceramic-terracotta">AI Nghệ Nhân:</span>
              <span className="text-ceramic-slate">Đang bóc tách phôi 3D & hoa văn từ ảnh thật...</span>
            </div>
          )}
          {!isAiDeconstructing && (customLathePoints || patternImage) && (
            <div className="absolute top-5 left-5 z-20 hidden md:flex items-center gap-2.5 bg-ceramic-paper/90 backdrop-blur-md px-3 py-1.5 rounded-2xl border border-ceramic-border shadow-paper text-xs font-mono text-ceramic-charcoal animate-fade-in">
              <span className="w-2 h-2 rounded-full bg-state-success flex-shrink-0" />
              <span className="font-semibold text-ceramic-charcoal">AI Phôi Thực Tế:</span>
              <span className="text-ceramic-slate text-[11px]">
                {customLathePoints ? 'Biên dạng tiện độc bản' : 'Dáng gốm chuẩn'} • {patternImage ? 'Hoa văn bóc tách độc bản' : 'Men độc bản'}
                {aiAnalysisResult?.family ? ` • ${aiAnalysisResult.family}` : ''}
              </span>
            </div>
          )}

          {(isAltPressed || isDragMode) && (
            <div className="absolute top-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 bg-ceramic-charcoal/95 text-ceramic-paper px-4 py-2 rounded-2xl shadow-card backdrop-blur-md text-xs font-mono border border-ceramic-paper/10 animate-fade-in max-w-[calc(100%-1rem)] whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-full bg-state-success animate-pulse flex-shrink-0" />
              <span className="font-semibold text-ceramic-paper flex items-center gap-1.5 flex-shrink-0">
                {activeElement === 'text' || interactionMode === 'drag-text' ? (
                  <>
                    <Icon name="pen" size={14} />
                    <span>Di chuyển Chữ khắc</span>
                  </>
                ) : (
                  <>
                    <Icon name="pattern" size={14} />
                    <span>Di chuyển Hoa văn</span>
                  </>
                )}
              </span>
              <span className="hidden xl:inline text-[11px] text-ceramic-paper/80 border-l border-ceramic-paper/20 pl-2.5">
                Kéo phần tử để dời • vùng khác để xoay
              </span>
              {pattern !== 'none' && customText?.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const useText = activeElement === 'text' || interactionMode === 'drag-text';
                    const next = useText ? 'pattern' : 'text';
                    setActiveElement(next);
                    if (interactionMode !== 'orbit') {
                      setInteractionMode(next === 'pattern' ? 'drag-pattern' : 'drag-text');
                    }
                  }}
                  className="ml-1 px-2.5 py-1 bg-ceramic-paper/20 hover:bg-ceramic-paper/30 rounded-lg text-[10px] text-ceramic-paper transition-colors cursor-pointer font-semibold flex items-center gap-1 flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-paper/70"
                  title="Chuyển đổi đối tượng di chuyển trên gốm"
                >
                  <span>Đổi sang:</span>
                  <span className="text-ceramic-terracotta font-bold inline-flex items-center gap-1">
                    {activeElement === 'text' || interactionMode === 'drag-text' ? (
                      <>
                        <Icon name="pattern" size={12} />
                        <span>Hoa văn</span>
                      </>
                    ) : (
                      <>
                        <Icon name="pen" size={12} />
                        <span>Chữ</span>
                      </>
                    )}
                  </span>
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
            onAltChange={setIsAltPressed}
          />

          {isAiDeconstructing && (
            <div className="animate-fade-in absolute inset-0 bg-ceramic-paper/80 backdrop-blur-sm flex items-center justify-center z-30">
              <div className="text-center space-y-4 max-w-sm px-6">
                <div className="w-12 h-12 mx-auto text-ceramic-terracotta animate-spin border-[3px] border-ceramic-terracotta border-t-transparent rounded-full" />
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
          <div className="animate-rise absolute bottom-4 right-4 left-4 sm:left-auto sm:bottom-5 sm:right-5 flex flex-wrap items-center justify-center sm:justify-start gap-1.5 bg-ceramic-paper/95 backdrop-blur-md px-3 py-1.5 rounded-2xl border border-ceramic-border shadow-card text-xs font-mono text-ceramic-charcoal z-10 sm:max-w-[calc(100%-2.5rem)]" style={{ animationDelay: '120ms' }}>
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
              aria-pressed={isRotating}
              className={`px-3 py-1.5 rounded-xl transition-all duration-200 cursor-pointer font-semibold active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 inline-flex items-center gap-1.5 ${isRotating
                ? 'bg-ceramic-terracotta text-ceramic-paper shadow-paper'
                : 'hover:bg-ceramic-beige text-ceramic-slate'
                }`}
            >
              <Icon name={isRotating ? 'pause' : 'play'} size={13} />
              <span>{isRotating ? 'Đang xoay 360°' : 'Tạm dừng xoay'}</span>
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.fitCamera?.()}
              title="Thu phóng vừa khung nhìn"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all duration-200 text-ceramic-slate cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 inline-flex items-center gap-1.5"
            >
              <Icon name="frame" size={13} />
              <span>Vừa khung</span>
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.resetCamera?.()}
              title="Đặt lại góc nhìn chính diện (R)"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all duration-200 text-ceramic-slate cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              Chính diện
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.viewTop?.()}
              title="Soi thẳng miệng gốm & lòng bên trong"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all duration-200 text-ceramic-slate cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              Xem miệng
            </button>

            <button
              type="button"
              onClick={() => canvasApiRef.current?.viewBottom?.()}
              title="Soi thẳng đáy gốm & dấu khắc chân mộc"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all duration-200 text-ceramic-slate cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              Xem đáy
            </button>

            <button
              type="button"
              onClick={handleSnapshot}
              title="Chụp ảnh render độ nét cao về máy"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all duration-200 text-ceramic-slate flex items-center gap-1.5 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              <Icon name="camera" size={13} />
              <span>Chụp ảnh</span>
            </button>

            <span className="hidden sm:block w-px h-4 bg-ceramic-border/70 mx-0.5" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setActiveTab('gallery')}
              title="Chọn một mẫu phôi khác trong Thư viện mẫu"
              className="px-2.5 py-1.5 rounded-xl hover:bg-ceramic-beige transition-all duration-200 text-ceramic-slate cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 inline-flex items-center gap-1.5"
            >
              <Icon name="grid" size={13} />
              <span>Chọn mẫu khác</span>
            </button>

            <button
              type="button"
              onClick={() => setShowClearConfirm(true)}
              title="Xóa thiết kế hiện tại và trở về màn trống"
              className="px-2.5 py-1.5 rounded-xl hover:bg-state-error/10 transition-all duration-200 text-state-error cursor-pointer font-semibold flex items-center gap-1 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              <Icon name="trash" size={14} />
              <span>Xóa thiết kế</span>
            </button>
          </div>
            </>
          ) : (
            <div
              data-lenis-prevent
              className="absolute inset-0 flex items-center justify-center overflow-y-auto overscroll-contain bg-ceramic-paper p-4 sm:p-8"
            >
              <div className="w-full max-w-md text-center space-y-6 animate-fade-in py-6">
                <div className="float-soft mx-auto w-16 h-16 rounded-2xl border border-ceramic-border bg-ceramic-cream flex items-center justify-center text-ceramic-terracotta shadow-paper">
                  <Icon name="vase" size={32} />
                </div>
                <div className="animate-rise space-y-2" style={{ animationDelay: '60ms' }}>
                  <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-ceramic-charcoal">
                    Chưa có phôi gốm nào
                  </h2>
                  <p className="text-sm font-body text-ceramic-slate max-w-sm mx-auto">
                    Chọn một mẫu từ Thư viện hoặc tải ảnh mẫu lên ở Phác thảo mẫu để bắt đầu tạo hình 3D. Xưởng không tự nạp phôi mặc định khi chưa có gì.
                  </p>
                </div>
                <div className="animate-rise flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5" style={{ animationDelay: '130ms' }}>
                  <Button
                    variant="primary"
                    size="md"
                    onClick={() => setActiveTab('ai-creator')}
                    className="rounded-xl gap-1.5"
                  >
                    <Icon name="upload" size={14} />
                    <span>Tải ảnh &amp; phác thảo mẫu</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => setActiveTab('gallery')}
                    className="rounded-xl gap-1.5"
                  >
                    <Icon name="grid" size={14} />
                    <span>Chọn từ Thư viện mẫu</span>
                  </Button>
                </div>
                <p className="text-[11px] font-mono text-ceramic-slate/80">
                  Thêm ảnh thủ công: vào <span className="text-ceramic-terracotta font-semibold">Phác thảo mẫu</span> rồi bấm nút tải ảnh.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mobile backdrop for the tool drawer */}
      {hasActiveDesign && showRightSidebar && (
        <div
          className="md:hidden fixed inset-0 z-30 bg-ceramic-charcoal/40 animate-fade-in"
          onClick={() => setShowRightSidebar(false)}
          aria-hidden="true"
        />
      )}

      {/* Tool panel: beside the canvas on desktop, overlay drawer on mobile. */}
      {hasActiveDesign && (
      <div
        aria-hidden={!showRightSidebar}
        className={`
          h-full flex-shrink-0 bg-ceramic-cream overflow-hidden
          absolute inset-y-0 right-0 z-40 md:relative md:inset-auto md:z-20
          transition-all duration-300 ease-out will-change-transform
          ${showRightSidebar
            ? 'w-[min(22rem,88vw)] md:w-96 translate-x-0 opacity-100 visible'
            : 'w-0 translate-x-full opacity-0 pointer-events-none invisible'}
        `}
      >
        <RightSidebar
          onClose={() => setShowRightSidebar(false)}
          modelScale={modelScale}
          onModelScaleChange={setModelScale}
          onGetSnapshot={getSnapshot}
        />
      </div>
      )}

      <ConfirmDialog
        open={showClearConfirm}
        title="Xóa thiết kế hiện tại?"
        description="Toàn bộ phôi, màu men, họa tiết và chữ khắc đang tạo sẽ bị gỡ. Xưởng sẽ trở về màn trống."
        confirmLabel="Xóa thiết kế"
        cancelLabel="Hủy"
        onConfirm={handleConfirmClearDesign}
        onCancel={() => setShowClearConfirm(false)}
      />
    </div>
  );
}
