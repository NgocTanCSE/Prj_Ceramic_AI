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

import React, { useState, useMemo, useRef } from 'react';
import { GLAZE_LIST } from '../data/glazes';
import { PATTERNS } from '../data/patterns';
import { MODEL_LABELS } from '../data/products';
import { imageCache, makeImageTransparent } from '../utils/ceramicTextureGenerator';
import { generateOrthographicViews } from '../utils/orthographicRenderer';
import { photoToModel, absoluteModelUrl } from '../utils/visionApi.js';
import { useDesign } from '../contexts/DesignContext';
import { useCart } from '../contexts/CartContext';
import { useNavigation } from '../contexts/NavigationContext';
import { useToast } from '../contexts/ToastContext';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import { PROFILE_META } from '../utils/ceramicProfile';
import { useCountUp } from '../motion';
import { AlignSlider, NudgePad, DragOnModelButton } from './DecalAlignControls';
import {
  DEFAULT_PATTERN_TRANSFORM,
  DEFAULT_TEXT_TRANSFORM,
  defaultPatternYPercent,
  defaultTextYPercent,
  wrapAngleDeg,
} from '../utils/decalDefaults';

// Bảng điều khiển tạo tác: dáng phôi, men, họa tiết và chữ khắc cho khung 3D.

const STANDARD_MODELS = [
  { id: 'mug', name: 'Cốc Trụ', code: 'MOD.01' },
  { id: 'vase', name: 'Bình Khí', code: 'MOD.02' },
  { id: 'bowl', name: 'Bát Thiền', code: 'MOD.03' },
  { id: 'plate', name: 'Đĩa Mộc', code: 'MOD.04' },
  { id: 'vase-narrow-neck', name: 'Bình Cổ Nhỏ', code: 'MOD.05' },
];

export default function RightSidebar({ onClose, onGetSnapshot, modelScale = 1, onModelScaleChange }) {
  const {
    modelType,
    setModelType,
    glazeColor,
    setGlazeColor,
    glazeName,
    setGlazeName,
    glazeRoughness,
    setGlazeRoughness,
    glazeOverride,
    setGlazeOverride,
    rememberGlazeForRevert,
    pattern,
    setPattern,
    patternImage,
    setPatternImage,
    resetPatternToDefault,
    patternTransform,
    setPatternTransform,
    customText,
    setCustomText,
    textTransform,
    setTextTransform,
    customLathePoints,
    setCustomLathePoints,
    customShapes,
    addCustomShape,
    interactionMode,
    setInteractionMode,
    activeElement,
    setActiveElement,
    currentPrice,
    selectedProduct,
    setSelectedProduct,
  } = useDesign();

  const { addItem, setSelectedIds } = useCart();
  const { setActiveTab } = useNavigation();
  const { showToast } = useToast();

  const shapeFileInputRef = useRef(null);
  const decalFileInputRef = useRef(null);

  // Chế độ hiển thị men gốm: 'list' (danh sách tiêu đề gọn không mô tả) hoặc 'palette' (bảng màu trực quan)
  const [glazeViewMode, setGlazeViewMode] = useState('list');
  const [customHexInput, setCustomHexInput] = useState(glazeColor);
  const [isUploadingShape, setIsUploadingShape] = useState(false);

  // Accordion State
  const [openSections, setOpenSections] = useState({
    glaze: true,
    pattern: true,
    inscription: true,
  });

  const toggleSection = (key) => {
    setOpenSections((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const allOpen = useMemo(
    () => Object.values(openSections).every(Boolean),
    [openSections]
  );

  const toggleAll = () => {
    const nextState = !allOpen;
    setOpenSections({
      glaze: nextState,
      pattern: nextState,
      inscription: nextState,
    });
  };

  const allModelOptions = useMemo(() => {
    return [...STANDARD_MODELS, ...(customShapes || [])];
  }, [customShapes]);

  const selectedModel = useMemo(
    () => allModelOptions.find((m) => m.id === modelType),
    [modelType, allModelOptions]
  );

  const selectedPattern = useMemo(
    () => PATTERNS.find((p) => p.id === pattern),
    [pattern]
  );

  const roughnessLabel = useMemo(() => {
    if (glazeRoughness < 0.15) return 'Bóng gương (Glossy)';
    if (glazeRoughness < 0.28) return 'Bóng lụa (Satin)';
    return 'Men mộc mờ (Matte)';
  }, [glazeRoughness]);

  const designName = MODEL_LABELS[modelType] || selectedModel?.name || modelType;
  const animatedPrice = useCountUp(currentPrice, { duration: 450 });

  // ── Căn chỉnh họa văn / chữ khắc trên 3D ──
  const patternYDefault = defaultPatternYPercent(modelType);
  const patternDragActive = interactionMode === 'drag-pattern' && activeElement === 'pattern';
  const textDragActive = interactionMode === 'drag-text' && activeElement === 'text';
  const isBottomText = textTransform?.placement === 'bottom' || (textTransform?.yPercent ?? 82) >= 88;
  const clampPercent = (value) => Math.min(100, Math.max(0, value));

  const updatePatternTransform = (updater) => {
    setPatternTransform((prev) => {
      const base = { ...DEFAULT_PATTERN_TRANSFORM, ...(prev || {}) };
      return typeof updater === 'function' ? updater(base) : { ...base, ...updater };
    });
  };

  const updateTextTransform = (updater) => {
    setTextTransform((prev) => {
      const base = { ...DEFAULT_TEXT_TRANSFORM, ...(prev || {}) };
      return typeof updater === 'function' ? updater(base) : { ...base, ...updater };
    });
  };

  const nudgePattern = (dAngle, dY) => updatePatternTransform((base) => ({
    ...base,
    rotationAngle: wrapAngleDeg((base.rotationAngle ?? 0) + dAngle),
    yPercent: clampPercent((base.yPercent ?? patternYDefault) + dY),
  }));

  const nudgeText = (dAngle, dY) => updateTextTransform((base) => ({
    ...base,
    rotationAngle: wrapAngleDeg((base.rotationAngle ?? 0) + dAngle),
    yPercent: clampPercent((base.yPercent ?? 82) + dY),
  }));

  const togglePatternDrag = () => {
    setActiveElement('pattern');
    setInteractionMode(patternDragActive ? 'orbit' : 'drag-pattern');
  };

  const toggleTextDrag = () => {
    setActiveElement('text');
    setInteractionMode(textDragActive ? 'orbit' : 'drag-text');
  };

  // Thành gốm dày/mỏng theo từng dáng, lấy từ profile chuẩn thay vì số cứng.
  const thicknessMm = PROFILE_META[modelType]?.thicknessMm ?? 5.8;
  const wallThickness = `${thicknessMm.toFixed(1)} mm`;
  const wallThicknessValue = Math.min(1, Math.max(0, (thicknessMm - 4) / 4));

  // Handlers chọn men
  // S4: chọn men = người dùng CHỦ ĐỘNG đổi men, nên phải bật `glazeOverride`.
  // Với phôi tham số, cờ này không ảnh hưởng; với phôi từ ảnh thật (GLB có
  // texture nướng sẵn) nó là thứ khiến texture được tô lại theo men đã chọn.
  const handleGlazeSelect = (g) => {
    rememberGlazeForRevert({ color: glazeColor, name: glazeName, roughness: glazeRoughness });
    setGlazeColor(g.color);
    setGlazeName(g.name);
    setGlazeRoughness(g.roughness);
    setCustomHexInput(g.color);
    setGlazeOverride(true);
  };

  const handleCustomColorChange = (hex) => {
    rememberGlazeForRevert({ color: glazeColor, name: glazeName, roughness: glazeRoughness });
    setGlazeColor(hex);
    setGlazeName(`Men Tự Chọn (${hex.toUpperCase()})`);
    setCustomHexInput(hex);
    setGlazeOverride(true);
  };

  // Tạo dáng phôi mới từ ảnh tải lên
  const handleUploadCustomShape = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    const shapeName = file.name.replace(/\.[^/.]+$/, '').slice(0, 18) || 'Dáng Tự Chọn';
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    if (!dataUrl) {
      showToast('Không thể đọc file ảnh dáng, vui lòng chọn file khác!', 'error');
      return;
    }

    setIsUploadingShape(true);
    try {
      const model = await photoToModel(dataUrl, { modelTypeHint: 'bowl', options: { autoIsolate: true } });
      if (!model) {
        showToast('Dịch vụ dựng 3D chưa sẵn sàng, vui lòng thử lại sau!', 'error');
        return;
      }
      if (model.status === 'rejected') {
        const messages = {
          pile: 'Ảnh có nhiều vật xếp chồng nên đường viền bị gộp. Bạn chụp riêng một vật giúp mình nhé!',
          group: 'Ảnh chụp cả bộ nhiều vật nên đường viền là hợp nhiều vật. Bạn chụp riêng một vật giúp mình nhé!',
          degenerate: 'Ảnh không rõ đường viền dáng gốm, vui lòng dùng ảnh có nền sáng hoặc rõ nét hơn!',
        };
        showToast(
          messages[model.reason] || 'Ảnh không rõ đường viền dáng gốm, vui lòng dùng ảnh nền sáng!',
          'error'
        );
        return;
      }

      const pts = Array.isArray(model.lathePoints) ? model.lathePoints : null;
      const glbUrl = absoluteModelUrl(model.glbUrl);
      if ((!pts || pts.length < 8) && !glbUrl) {
        showToast('Ảnh không rõ đường viền dáng gốm, vui lòng dùng ảnh có nền sáng hoặc rõ nét hơn!', 'error');
        return;
      }

      addCustomShape({
        name: shapeName,
        lathePoints: pts,
        glbUrl,
        base3DType: model.modelType || 'bowl',
        shapeSource: model.shapeSource,
      });
      const partial = model.status === 'partial';
      showToast(
        partial
          ? `Đã dựng "${shapeName}" từ vành đo được; chiều sâu lấy theo dáng mẫu.`
          : `Đã tạo thành công dáng phôi 3D "${shapeName}" từ ảnh!`,
        'success'
      );
    } finally {
      setIsUploadingShape(false);
    }
  };

  // Thêm nhanh các dáng gốm độc bản từ thư viện
  const handleAddPresetCustomShape = (name, pts) => {
    addCustomShape({
      name,
      lathePoints: pts,
      base3DType: 'vase',
    });
    showToast(`Đã thêm dáng "${name}" vào bàn xoay 3D!`, 'success');
  };

  // Tải decal họa tiết riêng
  const handleUploadDecal = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      const img = new Image();
      img.onload = () => {
        // Tự động lọc nền trắng nếu có để dán trong suốt lên thân gốm
        const processed = makeImageTransparent(img);
        const finalUrl = (processed && typeof processed.toDataURL === 'function')
          ? processed.toDataURL('image/png')
          : dataUrl;
        imageCache.set(finalUrl, processed);
        imageCache.set(dataUrl, processed);
        setPattern('custom_uploaded');
        setPatternImage(finalUrl);
        setActiveElement('pattern');
        setInteractionMode('drag-pattern');
        showToast('Đã áp dụng ảnh họa tiết riêng lên thân gốm 3D!', 'success');
      };
      img.onerror = () => {
        showToast('Không thể giải mã file ảnh, vui lòng thử ảnh PNG/JPG khác!', 'error');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAddToCart = () => {
    let snapshot = null;
    if (typeof onGetSnapshot === 'function') {
      try {
        snapshot = onGetSnapshot();
      } catch (_) {}
    }
    if (!snapshot && selectedProduct?.image) {
      snapshot = selectedProduct.image;
    }
    if (!snapshot) {
      try {
        const views = generateOrthographicViews(
          null,
          modelType,
          glazeColor,
          glazeRoughness,
          customLathePoints,
          pattern,
          customText,
          glazeName,
          patternImage
        );
        if (views && views[0]?.previewImg) {
          snapshot = views[0].previewImg;
        }
      } catch (_) {}
    }

    const newItem = addItem({
      modelType,
      name: `${designName} (${glazeName})`,
      image: snapshot,
      glazeColor,
      glazeName,
      glazeRoughness,
      pattern,
      patternImage,
      patternTransform,
      customText,
      textTransform,
      customLathePoints,
      price: currentPrice,
      quantity: 1,
    });
    showToast('Đã ghi nhận mẫu thiết kế vào Giỏ Phôi!');
    return newItem;
  };

  const handleDirectCheckout = () => {
    const newItem = handleAddToCart();
    if (newItem && newItem.id && setSelectedIds) {
      setSelectedIds([newItem.id]);
    }
    setActiveTab('checkout');
  };

  // Đặt lịch ngắm mẫu tại xưởng
  // Nếu chưa chọn sản phẩm từ Thư viện, đóng gói thiết kế hiện tại
  // (dáng + men + ảnh snapshot + giá ước tính) thành "mẫu đã chọn" cho ScheduleScreen.
  // KHÔNG gọi selectProductForDesign — không reset hoa văn/chữ đang thiết kế dở.
  const handleScheduleVisit = () => {
    let product = selectedProduct;
    if (!product) {
      let snapshot = null;
      if (typeof onGetSnapshot === 'function') {
        try { snapshot = onGetSnapshot(); } catch (_) {}
      }
      product = {
        id: `studio-design-${Date.now()}`,
        name: `${designName} (${glazeName})`,
        type: modelType,
        modelType,
        image: snapshot || undefined,
        price: currentPrice,
      };
      setSelectedProduct(product);
    }
    setActiveTab('schedule');
    showToast(`Đã đưa "${product.name}" vào lịch đặt lịch ngắm mẫu!`);
  };

  return (
    <aside
      className="w-full h-full flex-shrink-0 bg-ceramic-cream border-l border-ceramic-border flex flex-col overflow-hidden select-none"
      aria-label="Công cụ thiết kế xưởng"
    >
      {/* Mobile drawer header (the side panel overlays the canvas on small screens). */}
      <div className="md:hidden flex items-center justify-between px-4 py-3 border-b border-ceramic-border bg-ceramic-paper flex-shrink-0">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ceramic-charcoal">
          Bảng tạo tác
        </span>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-lg border border-ceramic-border bg-ceramic-paper text-ceramic-charcoal hover:border-ceramic-terracotta hover:text-ceramic-terracotta flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
          aria-label="Đóng bảng tạo tác"
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div
        data-lenis-prevent
        className="p-6 space-y-5 flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        {/* 1. Sắc men truyền thống & bảng màu */}
        <div className="border-b border-ceramic-border/60 pb-5">
          <button
            type="button"
            onClick={() => toggleSection('glaze')}
            aria-expanded={openSections.glaze}
            className="w-full flex items-center justify-between text-xs font-mono text-ceramic-slate hover:text-ceramic-charcoal transition-colors py-1 cursor-pointer group"
          >
            <div className="flex items-center gap-1.5 text-left">
              <span className={`w-1.5 h-1.5 transition-colors ${openSections.glaze ? 'bg-ceramic-terracotta' : 'bg-ceramic-slate/50 group-hover:bg-ceramic-terracotta'}`} />
              <span className="font-bold uppercase tracking-wide text-ceramic-charcoal text-xs">
                Màu sắc
              </span>
              {!openSections.glaze && (
                <span className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 bg-ceramic-paper border border-ceramic-border text-ceramic-terracotta font-mono font-medium ml-1">
                  <span className="w-2.5 h-2.5 inline-block border border-ceramic-border rounded-xs" style={{ backgroundColor: glazeColor }} />
                  <span className="truncate max-w-[90px]">{glazeName}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`w-5 h-5 rounded-lg border border-ceramic-border bg-ceramic-paper flex items-center justify-center transition-transform duration-200 group-hover:border-ceramic-terracotta ${openSections.glaze ? 'rotate-180 bg-ceramic-cream' : ''
                  }`}
                title={openSections.glaze ? 'Thu gọn' : 'Xổ ra'}
              >
                <Icon name="chevronDown" size={12} className="text-ceramic-charcoal" />
              </span>
            </div>
          </button>

          <div className={`accordion-panel ${openSections.glaze ? 'is-open' : ''}`} aria-hidden={!openSections.glaze}>
            <div className="accordion-inner space-y-3">
              {/* Thanh Chuyển Chế Độ Xem: Bảng Màu Đa Sắc / Danh Sách Gọn */}
              <div className="flex items-center justify-between bg-ceramic-paper p-1 rounded-xl border border-ceramic-border/80 text-[11px] font-mono gap-1">
                <button
                  type="button"
                  onClick={() => setGlazeViewMode('palette')}
                  className={`flex-1 py-1.5 px-2 text-center rounded-lg transition-all duration-200 active:scale-95 cursor-pointer font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta ${glazeViewMode === 'palette'
                    ? 'bg-ceramic-terracotta text-ceramic-paper font-semibold shadow-paper'
                    : 'text-ceramic-slate hover:text-ceramic-charcoal hover:bg-ceramic-cream/50'
                    }`}
                >
                  Bảng Màu
                </button>
                <button
                  type="button"
                  onClick={() => setGlazeViewMode('list')}
                  className={`flex-1 py-1.5 px-2 text-center rounded-lg transition-all duration-200 active:scale-95 cursor-pointer font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta ${glazeViewMode === 'list'
                    ? 'bg-ceramic-terracotta text-ceramic-paper font-semibold shadow-paper'
                    : 'text-ceramic-slate hover:text-ceramic-charcoal hover:bg-ceramic-cream/50'
                    }`}
                >
                  Màu truyền thống
                </button>
              </div>

              {/* Color Picker Tự Chọn Tự Do */}
              <div className="bg-ceramic-paper p-2.5 rounded-xl border border-ceramic-border flex items-center justify-between gap-2.5 shadow-paper">
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={glazeColor}
                    onChange={(e) => handleCustomColorChange(e.target.value)}
                    className="w-7 h-7 p-0 rounded-lg cursor-pointer bg-transparent"
                    title="Mở bảng chọn màu tùy chỉnh"
                  />
                </div>
                <div>
                  <div className="text-[10px] font-mono text-ceramic-slate uppercase">Màu Đang Chọn:</div>
                  <div className="text-xs font-mono font-bold text-ceramic-charcoal truncate max-w-[130px]">
                    {glazeName}
                  </div>
                </div>
                <input
                  type="text"
                  value={customHexInput}
                  onChange={(e) => {
                    setCustomHexInput(e.target.value);
                    if (/^#[0-9A-Fa-f]{6}$/.test(e.target.value)) {
                      handleCustomColorChange(e.target.value);
                    }
                  }}
                  placeholder="#HEX"
                  className="w-[100px] font-mono px-2 py-1 rounded-lg border border-ceramic-border bg-ceramic-paper text-ceramic-charcoal uppercase text-center transition-all duration-200 focus:outline-none focus:border-ceramic-terracotta focus:ring-2 focus:ring-ceramic-terracotta/20"
                />
              </div>

              <div key={glazeViewMode} className="swap-enter space-y-1.5">
              {/* View 1: Bảng Màu Đa Sắc (Lưới Swatches) */}
              {glazeViewMode === 'palette' && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-5 gap-1.5 bg-ceramic-paper p-2.5 rounded-xl border border-ceramic-border">
                    {GLAZE_LIST.map((g) => {
                      const isSelected = glazeColor.toLowerCase() === g.color.toLowerCase();
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => handleGlazeSelect(g)}
                          title={`${g.name} (${g.origin})`}
                          className={`
                            aspect-square w-full rounded-lg border transition-all duration-200 active:scale-95 relative group cursor-pointer
                            focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                            ${isSelected
                              ? 'ring-2 ring-ceramic-terracotta ring-offset-1 scale-105 z-10'
                              : 'hover:scale-105 hover:-translate-y-0.5 border-ceramic-charcoal/15'
                            }
                          `}
                          style={{ backgroundColor: g.color }}
                        >
                          {isSelected && (
                            <span className="animate-pop absolute inset-0 flex items-center justify-center text-ceramic-paper drop-shadow-[0_1px_1px_rgba(18,18,18,0.3)]">
                              <Icon name="check" size={13} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* View 2: Dạng Danh Sách Gọn Chỉ Có Tiêu Đề (Không Mô Tả) */}
              {glazeViewMode === 'list' && (
                <div data-lenis-prevent className="space-y-1.5 max-h-56 overflow-y-auto overscroll-contain pr-1">
                  {GLAZE_LIST.map((g) => {
                    const isSelected = glazeColor.toLowerCase() === g.color.toLowerCase();
                    return (
                      <div
                        key={g.id}
                        onClick={() => handleGlazeSelect(g)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleGlazeSelect(g);
                          }
                        }}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        className={`
                          p-2.5 rounded-xl border transition-all duration-200 active:scale-[0.99] cursor-pointer flex items-center justify-between
                          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta
                          ${isSelected
                            ? 'bg-ceramic-paper border-ceramic-terracotta shadow-paper font-semibold ring-1 ring-ceramic-terracotta/20'
                            : 'bg-ceramic-paper border-ceramic-border hover:border-ceramic-charcoal hover:bg-ceramic-paper'
                          }
                        `}
                      >
                        <div className="flex items-center gap-2.5 truncate">
                          <span
                            className="w-4 h-4 border border-ceramic-charcoal/20 flex-shrink-0 rounded-md flex items-center justify-center"
                            style={{ backgroundColor: g.color }}
                          />
                          <span className="text-xs font-bold text-ceramic-charcoal truncate">
                            {g.name}
                          </span>
                        </div>
                        {isSelected && (
                          <span className="animate-pop text-[10px] font-mono text-ceramic-terracotta font-bold flex-shrink-0 ml-2">
                            ĐANG CHỌN
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              </div>

              {/* Điều Chỉnh Độ Bóng Của Men (Roughness Slider) */}
              <div className="bg-ceramic-paper p-3 rounded-xl border border-ceramic-border space-y-1.5 shadow-paper">
                <div className="flex justify-between text-xs font-mono text-ceramic-slate">
                  <span>ĐỘ BÓNG MEN:</span>
                  <span className="font-bold text-ceramic-charcoal">{roughnessLabel}</span>
                </div>
                <input
                  type="range"
                  min="0.05"
                  max="0.55"
                  step="0.05"
                  value={glazeRoughness}
                  onChange={(e) => {
                    setGlazeRoughness(parseFloat(e.target.value));
                    setGlazeOverride(true);
                  }}
                  className="w-full accent-ceramic-terracotta cursor-pointer"
                  aria-label="Điều chỉnh độ bóng men"
                />
                {/* S4: phôi dựng từ ảnh thật mang men THẬT của ảnh. Khi người dùng
                    chọn men khác, texture được tô lại theo men đó (giữ độ sáng,
                    đổi sắc). Nút này trả về men gốc để không mất bản sắc tiêu bản. */}
                {glazeOverride && (
                  <button
                    type="button"
                    onClick={() => setGlazeOverride(false)}
                    title="Trả về đúng màu men của ảnh gốc"
                    className="animate-slide-down w-full mt-1 py-1.5 text-[10px] font-mono rounded-lg border border-ceramic-border bg-ceramic-paper hover:border-ceramic-terracotta hover:text-ceramic-terracotta text-ceramic-slate transition-all duration-200 active:scale-[0.98] cursor-pointer font-medium flex items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    <Icon name="rotateCcw" size={12} />
                    <span>Men thật từ ảnh gốc</span>
                  </button>
                )}
              </div>

              {/* Độ dày thành (chỉ đọc — lấy từ profile chuẩn của dáng gốm) */}
              <div className="bg-ceramic-paper p-3 rounded-xl border border-ceramic-border space-y-2 shadow-paper">
                <div className="flex justify-between text-xs font-mono text-ceramic-slate">
                  <span>ĐỘ DÀY THÀNH:</span>
                  <span className="font-bold text-ceramic-charcoal">{wallThickness}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={wallThicknessValue}
                  readOnly
                  disabled
                  aria-label="Độ dày thành gốm (chỉ đọc)"
                  className="w-full accent-ceramic-terracotta/60 cursor-not-allowed opacity-80"
                />
                <div className="flex justify-between text-[10px] font-mono text-ceramic-slate/70">
                  <span>Mỏng</span>
                  <span>Dày</span>
                </div>
              </div>

              {/* Kích thước tổng thể: áp lên rotationGroup.scale trong khung 3D */}
              <div className="bg-ceramic-paper p-3 rounded-xl border border-ceramic-border space-y-1.5 shadow-paper">
                <div className="flex justify-between text-xs font-mono text-ceramic-slate">
                  <span>KÍCH THƯỚC:</span>
                  <span className="font-bold text-ceramic-charcoal">{modelScale.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min="0.8"
                  max="1.2"
                  step="0.01"
                  value={modelScale}
                  onChange={(e) => onModelScaleChange && onModelScaleChange(parseFloat(e.target.value))}
                  className="w-full accent-ceramic-terracotta cursor-pointer"
                  aria-label="Điều chỉnh kích thước mô hình 3D"
                />
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => onModelScaleChange && onModelScaleChange(1)}
                    className="rounded text-[10px] text-ceramic-slate hover:text-ceramic-terracotta underline cursor-pointer font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    Mặc định (1.00×)
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 2. Họa tiết vẽ tay */}
        <div className="border-b border-ceramic-border/60 pb-5">
          <div className="w-full flex items-center justify-between text-xs font-mono text-ceramic-slate py-1">
            <button
              type="button"
              onClick={() => toggleSection('pattern')}
              aria-expanded={openSections.pattern}
              className="flex items-center gap-1.5 text-left cursor-pointer group flex-1"
            >
              <span className={`w-1.5 h-1.5 transition-colors ${openSections.pattern ? 'bg-ceramic-terracotta' : 'bg-ceramic-slate/50 group-hover:bg-ceramic-terracotta'}`} />
              <span className="font-bold uppercase tracking-wide text-ceramic-charcoal text-xs">
                Họa Tiết
              </span>
              {!openSections.pattern && selectedPattern && (
                <span className="text-[10px] px-1.5 py-0.5 bg-ceramic-paper border border-ceramic-border text-ceramic-terracotta font-mono font-medium ml-1">
                  {selectedPattern.label}
                </span>
              )}
            </button>

            <div className="flex items-center gap-1.5">
              {/* Nút Mặc Định - Khôi phục họa tiết ban đầu của phôi */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  resetPatternToDefault();
                  showToast('Đã khôi phục họa tiết ban đầu của phôi!');
                }}
                title="Khôi phục họa tiết ban đầu của phôi"
                className="px-2 py-0.5 text-[10px] font-mono rounded-lg border border-ceramic-border bg-ceramic-paper hover:bg-ceramic-cream hover:border-ceramic-terracotta text-ceramic-slate hover:text-ceramic-terracotta transition-all flex items-center gap-1 shadow-paper cursor-pointer font-medium"
              >
                <Icon name="rotateCcw" size={12} />
                <span>Mặc định</span>
              </button>

              <button
                type="button"
                onClick={() => toggleSection('pattern')}
                className={`w-5 h-5 rounded-lg border border-ceramic-border bg-ceramic-paper flex items-center justify-center transition-transform duration-200 hover:border-ceramic-terracotta cursor-pointer ${openSections.pattern ? 'rotate-180 bg-ceramic-cream' : ''
                  }`}
                title={openSections.pattern ? 'Thu gọn' : 'Xổ ra'}
              >
                <Icon name="chevronDown" size={12} className="text-ceramic-charcoal" />
              </button>
            </div>
          </div>

          <div className={`accordion-panel ${openSections.pattern ? 'is-open' : ''}`} aria-hidden={!openSections.pattern}>
            <div className="accordion-inner space-y-3">
              {/* Danh sách họa tiết */}
              <div className="grid grid-cols-2 gap-2">
                {PATTERNS.map((p) => {
                  const isSelected = pattern === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPattern(p.id);
                        if (p.id !== 'custom_uploaded') setPatternImage(null);
                        if (p.id === 'none') {
                          if (interactionMode === 'drag-pattern') setInteractionMode('orbit');
                        } else {
                          setActiveElement('pattern');
                          if (interactionMode === 'drag-text') setInteractionMode('drag-pattern');
                        }
                      }}
                      aria-pressed={isSelected}
                      className={`
                        p-2.5 rounded-xl border text-left transition-all duration-200 active:scale-[0.98] font-mono cursor-pointer relative group
                        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                        ${isSelected
                          ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta shadow-paper font-semibold'
                          : 'bg-ceramic-paper text-ceramic-slate border-ceramic-border hover:-translate-y-0.5 hover:border-ceramic-terracotta hover:bg-ceramic-paper hover:text-ceramic-charcoal'
                        }
                      `}
                    >
                      <div className={`text-xs font-bold truncate ${isSelected ? 'text-ceramic-paper' : 'text-ceramic-charcoal'}`}>{p.label}</div>
                    </button>
                  );
                })}
              </div>

              {/* Nút tải Decal riêng */}
              <input
                type="file"
                ref={decalFileInputRef}
                accept="image/*"
                className="hidden"
                onChange={handleUploadDecal}
              />
              <button
                type="button"
                onClick={() => decalFileInputRef.current?.click()}
                className="w-full py-2 px-3 border border-dashed border-ceramic-terracotta/70 bg-ceramic-paper hover:bg-ceramic-terracotta hover:text-ceramic-paper text-ceramic-terracotta font-mono text-xs rounded-xl shadow-paper hover:shadow-paper transition-all duration-200 active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
              >
                <Icon name="upload" size={13} />
                <span>Tải Ảnh Họa Tiết</span>
              </button>

              {/* Thẻ Xem Trước & Áp Dụng Họa Tiết Đã Tải Lên */}
              {patternImage && (
                <div className={`animate-scale-in p-2.5 border transition-all duration-200 flex items-center justify-between rounded-xl ${pattern === 'custom_uploaded'
                  ? 'bg-ceramic-paper border-ceramic-terracotta ring-1 ring-ceramic-terracotta/30 shadow-paper'
                  : 'bg-ceramic-paper/70 border-ceramic-border'
                  }`}>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={patternImage}
                      alt="Ảnh decal đã tải lên"
                      className="w-11 h-11 object-contain rounded-lg border border-ceramic-border bg-ceramic-paper flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-ceramic-charcoal truncate">Ảnh Decal Tự Tải</div>
                      <div className={`text-[10px] font-mono ${pattern === 'custom_uploaded' ? 'text-ceramic-terracotta font-semibold' : 'text-ceramic-slate'}`}>
                        {pattern === 'custom_uploaded' ? 'ĐANG ÁP DỤNG TRÊN 3D' : 'Nhấp để áp dụng'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {pattern !== 'custom_uploaded' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setPattern('custom_uploaded');
                          setActiveElement('pattern');
                          setInteractionMode('drag-pattern');
                        }}
                        className="px-2.5 py-1 bg-ceramic-terracotta hover:bg-ceramic-charcoal text-ceramic-paper text-[10px] font-mono rounded-lg cursor-pointer transition-colors shadow-paper font-medium"
                      >
                        Áp dụng
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setPattern('none');
                          setPatternImage(null);
                        }}
                        className="px-2.5 py-1 text-ceramic-slate hover:text-ceramic-terracotta text-[10px] font-mono cursor-pointer transition-colors rounded-lg font-medium"
                        title="Xóa ảnh họa tiết này"
                      >
                        Gỡ bỏ
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Căn chỉnh họa tiết trên mô hình 3D (kéo trực tiếp + thanh trượt + nút mũi tên) */}
              {pattern !== 'none' && (
                <div className="animate-slide-down pt-2 border-t border-ceramic-border/60 space-y-2.5 text-[10px] font-mono">
                  <div className="flex items-center justify-between">
                    <span className="font-bold uppercase tracking-wider text-ceramic-slate">
                      Căn Chỉnh Họa Văn Trên 3D
                    </span>
                    <button
                      type="button"
                      onClick={() => updatePatternTransform({ ...DEFAULT_PATTERN_TRANSFORM, yPercent: patternYDefault })}
                      title="Trả họa văn về vị trí, kích cỡ và độ nghiêng mặc định"
                      className="text-ceramic-terracotta hover:underline cursor-pointer font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1"
                    >
                      Về mặc định
                    </button>
                  </div>

                  <DragOnModelButton
                    active={patternDragActive}
                    label="Kéo hoa văn trên 3D"
                    activeLabel="Dừng kéo hoa văn"
                    onClick={togglePatternDrag}
                    icon="pattern"
                  />
                  <p className="text-[10px] font-body text-ceramic-slate leading-snug">
                    Kéo trên thân gốm để dời họa văn, kéo vùng trống để xoay gốm. Hoặc căn chỉnh bằng thanh trượt / nút mũi tên.
                  </p>

                  <AlignSlider
                    label="Vị trí dọc"
                    value={patternTransform?.yPercent ?? 68}
                    display={`${patternTransform?.yPercent ?? 68}%`}
                    min={0}
                    max={100}
                    step={1}
                    onChange={(v) => updatePatternTransform({ yPercent: v })}
                    ariaLabel="Vị trí dọc của họa văn"
                  />
                  <AlignSlider
                    label="Xoay quanh thân"
                    value={patternTransform?.rotationAngle ?? 0}
                    display={`${patternTransform?.rotationAngle ?? 0}°`}
                    min={-180}
                    max={180}
                    step={5}
                    onChange={(v) => updatePatternTransform({ rotationAngle: v })}
                    ariaLabel="Xoay họa văn quanh thân"
                  />
                  <AlignSlider
                    label="Độ nghiêng"
                    value={patternTransform?.rotation ?? 0}
                    display={`${patternTransform?.rotation ?? 0}°`}
                    min={-45}
                    max={45}
                    step={1}
                    onChange={(v) => updatePatternTransform({ rotation: v })}
                    ariaLabel="Độ nghiêng của họa văn"
                  />
                  <AlignSlider
                    label="Kích cỡ hoa văn"
                    value={patternTransform?.scale ?? 1}
                    display={`${Number(patternTransform?.scale ?? 1).toFixed(2)}×`}
                    min={0.4}
                    max={1.6}
                    step={0.05}
                    onChange={(v) => updatePatternTransform({ scale: v })}
                    ariaLabel="Kích cỡ hoa văn"
                  />

                  <NudgePad
                    onNudge={nudgePattern}
                    onCenter={() => updatePatternTransform({ rotationAngle: 0, yPercent: patternYDefault })}
                    centerTitle="Căn họa văn chính giữa mặt trước"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 3. Dấu khắc chữ & vị trí */}
        <div className="pb-2">
          <button
            type="button"
            onClick={() => toggleSection('inscription')}
            aria-expanded={openSections.inscription}
            className="w-full flex items-center justify-between text-xs font-mono text-ceramic-slate hover:text-ceramic-charcoal transition-colors py-1 cursor-pointer group"
          >
            <div className="flex items-center gap-1.5 text-left">
              <span className={`w-1.5 h-1.5 transition-colors ${openSections.inscription ? 'bg-ceramic-terracotta' : 'bg-ceramic-slate/50 group-hover:bg-ceramic-terracotta'}`} />
              <span className="font-bold uppercase tracking-wide text-ceramic-charcoal text-xs">
                3. Dấu Khắc Chữ & Vị Trí
              </span>
              {!openSections.inscription && (
                <span className="text-[10px] px-1.5 py-0.5 bg-ceramic-paper border border-ceramic-border text-ceramic-terracotta font-mono font-medium ml-1 truncate max-w-[100px] rounded-md">
                  {customText ? `"${customText}"` : 'Chưa khắc'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[10px] text-ceramic-slate">
                {customText ? `${customText.length}/24 KÝ TỰ` : 'TỐI ĐA 24 KÝ TỰ'}
              </span>
              <span
                className={`w-5 h-5 rounded-lg border border-ceramic-border bg-ceramic-paper flex items-center justify-center transition-transform duration-200 group-hover:border-ceramic-terracotta ${openSections.inscription ? 'rotate-180 bg-ceramic-cream' : ''
                  }`}
                title={openSections.inscription ? 'Thu gọn' : 'Xổ ra'}
              >
                <Icon name="chevronDown" size={12} className="text-ceramic-charcoal" />
              </span>
            </div>
          </button>

          <div className={`accordion-panel ${openSections.inscription ? 'is-open' : ''}`} aria-hidden={!openSections.inscription}>
            <div className="accordion-inner space-y-3">
              <div className="relative">
                <input
                  type="text"
                  placeholder="VD: An Nhiên 2026, Kỷ niệm..."
                  maxLength={48}
                  value={customText}
                  onChange={(e) => {
                    const value = e.target.value;
                    setCustomText(value);
                    if (!value.trim() && interactionMode === 'drag-text') setInteractionMode('orbit');
                  }}
                  className="
                    w-full text-xs px-3.5 py-2.5 bg-ceramic-paper rounded-xl
                    border border-ceramic-border focus:outline-none focus:border-ceramic-terracotta focus:ring-2 focus:ring-ceramic-terracotta/20
                    text-ceramic-charcoal placeholder-ceramic-slate font-mono transition-all duration-200 shadow-paper
                  "
                  aria-label="Chữ khắc"
                />
              </div>

              {/* BỘ ĐIỀU CHỈNH VỊ TRÍ CHỮ KHẮC BẰNG CHUỘT / TRỰC QUAN */}
              {customText && customText.trim() && (
                <div className="animate-slide-down bg-ceramic-paper p-3 rounded-xl border border-ceramic-border space-y-3 text-xs font-mono shadow-paper">
                  <div className="flex items-center justify-between pb-1 border-b border-ceramic-border/50 text-[10px] text-ceramic-slate font-bold uppercase tracking-wider">
                    <span>Di Chuyển Chữ Khắc (Chuột)</span>
                    <button
                      type="button"
                      onClick={() => updateTextTransform({ ...DEFAULT_TEXT_TRANSFORM })}
                      title="Trả chữ về vị trí, cỡ và độ nghiêng mặc định"
                      className="text-ceramic-terracotta hover:underline cursor-pointer normal-case rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1"
                    >
                      Mặc định
                    </button>
                  </div>

                  {/* Mặt Khắc */}
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[11px] text-ceramic-charcoal font-semibold">Mặt Khắc:</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateTextTransform({ placement: 'belly', yPercent: defaultTextYPercent('belly') })}
                        title="Đặt chữ ở thân trước, chính giữa theo chiều ngang"
                        className={`px-2.5 py-1 text-[10px] border rounded-lg cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1 ${!isBottomText
                          ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta font-semibold shadow-paper'
                          : 'bg-ceramic-paper text-ceramic-slate border-ceramic-border hover:border-ceramic-charcoal'
                          }`}
                      >
                        Thân Trước
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTextTransform({ placement: 'bottom', yPercent: defaultTextYPercent('bottom') })}
                        title="Đưa chữ xuống sát chân đế gốm"
                        className={`px-2.5 py-1 text-[10px] border rounded-lg cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1 ${isBottomText
                          ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta font-semibold shadow-paper'
                          : 'bg-ceramic-paper text-ceramic-slate border-ceramic-border hover:border-ceramic-charcoal'
                          }`}
                      >
                        Đáy Chân Mộc
                      </button>
                    </div>
                  </div>

                  {/* Nút Bật/Tắt di chuyển chữ trên 3D */}
                  <DragOnModelButton
                    active={textDragActive}
                    label="Kéo chữ trên 3D"
                    activeLabel="Dừng kéo chữ"
                    onClick={toggleTextDrag}
                    icon="pen"
                  />
                  <p className="text-[10px] font-body text-ceramic-slate leading-snug">
                    Kéo trên thân gốm để dời chữ, kéo vùng trống để xoay gốm. Hoặc căn chỉnh bằng thanh trượt / nút mũi tên bên dưới.
                  </p>

                  <div className="space-y-2 pt-2 border-t border-ceramic-border/60">
                    <AlignSlider
                      label="Cỡ chữ khắc"
                      value={textTransform?.fontSize ?? 44}
                      display={`${textTransform?.fontSize ?? 44}px`}
                      min={24}
                      max={64}
                      step={2}
                      onChange={(v) => updateTextTransform({ fontSize: v })}
                      ariaLabel="Cỡ chữ"
                    />
                    <AlignSlider
                      label="Vị trí dọc"
                      value={textTransform?.yPercent ?? 82}
                      display={`${textTransform?.yPercent ?? 82}%`}
                      min={0}
                      max={100}
                      step={1}
                      onChange={(v) => updateTextTransform({ yPercent: v })}
                      ariaLabel="Vị trí dọc của dòng chữ"
                    />
                    <AlignSlider
                      label="Xoay quanh thân"
                      value={textTransform?.rotationAngle ?? 0}
                      display={`${textTransform?.rotationAngle ?? 0}°`}
                      min={-180}
                      max={180}
                      step={5}
                      onChange={(v) => updateTextTransform({ rotationAngle: v })}
                      ariaLabel="Xoay dòng chữ quanh thân"
                    />
                    <AlignSlider
                      label="Độ nghiêng chữ"
                      value={textTransform?.rotation ?? 0}
                      display={`${textTransform?.rotation ?? 0}°`}
                      min={-30}
                      max={30}
                      step={1}
                      onChange={(v) => updateTextTransform({ rotation: v })}
                      ariaLabel="Độ nghiêng của dòng chữ"
                    />
                    <NudgePad
                      onNudge={nudgeText}
                      onCenter={() => updateTextTransform({
                        rotationAngle: 0,
                        yPercent: defaultTextYPercent(isBottomText ? 'bottom' : 'belly'),
                      })}
                      centerTitle="Căn chữ chính giữa mặt trước"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Giá ước tính & thao tác — action bar is pinned at the bottom of the
          panel while the settings above scroll independently. */}
      <div className="p-5 border-t border-ceramic-border bg-ceramic-paper space-y-3 flex-shrink-0">
        <div className="flex items-baseline justify-between border-b border-ceramic-border/50 pb-3">
          <span className="text-[11px] font-mono text-ceramic-slate uppercase">
            ƯỚC TÍNH PHÍ CHẾ TÁC:
          </span>
          <span className="font-editorial text-2xl font-bold tabular-nums text-ceramic-terracotta">
            {animatedPrice.toLocaleString('vi-VN')}₫
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            size="md"
            onClick={handleAddToCart}
            className="rounded-xl py-3 font-semibold shadow-paper"
          >
            Lưu Vào Giỏ
          </Button>

          <Button
            variant="primary"
            size="md"
            onClick={handleDirectCheckout}
            className="rounded-xl py-3 font-semibold shadow-paper gap-1.5"
          >
            <span>Đặt Chế Tác</span>
            <Icon name="arrowRight" size={14} />
          </Button>
        </div>

        {/* Nút Đặt lịch — đồng bộ style với nút "Đặt lịch" trên ProductCard */}
        <button
          type="button"
          onClick={handleScheduleVisit}
          title="Đặt lịch ngắm mẫu gốm trực tiếp tại xưởng — hệ thống sẽ chuyển đến trang đặt lịch"
          className="
            w-full py-3 rounded-xl text-xs tracking-wide font-semibold shadow-paper
            border border-ceramic-terracotta text-ceramic-terracotta
            hover:bg-ceramic-terracotta hover:text-ceramic-paper
            transition-all duration-200 active:scale-95 cursor-pointer
            flex items-center justify-center gap-1.5
          "
        >
          <Icon name="calendar" size={14} className="flex-shrink-0" />
          Đặt lịch ngắm mẫu
        </button>
      </div>
    </aside>
  );
}
