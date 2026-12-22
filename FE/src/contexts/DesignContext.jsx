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

import React, { createContext, useContext, useState, useMemo, useCallback, useRef } from 'react';
import { GLAZE_LIST, DEFAULT_GLAZE } from '../data/glazes';
import { PATTERNS } from '../data/patterns';
import { photoToModel, absoluteModelUrl } from '../utils/visionApi.js';
import {
  DEFAULT_PATTERN_TRANSFORM,
  DEFAULT_TEXT_TRANSFORM,
} from '../utils/decalDefaults.js';

/**
 * Design Context - holds the entire 3D ceramic studio state.
 *
 * Instead of prop-drilling 10+ values from App.jsx into StudioScreen →
 * RightSidebar → CeramicCanvas3D, all design state lives here.
 */
const DesignContext = createContext(null);

export const useDesign = () => {
  const ctx = useContext(DesignContext);
  if (!ctx) throw new Error('useDesign must be used within a DesignProvider');
  return ctx;
};

const MODEL_BASE_PRICES = {
  mug: 180000,
  vase: 320000,
  bowl: 210000,
  plate: 260000,
};

export function DesignProvider({ children }) {
  // ── Core Design State ──
  const [modelType, setModelType] = useState('mug');
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [glazeColor, setGlazeColor] = useState(DEFAULT_GLAZE.color);
  const [glazeName, setGlazeName] = useState(DEFAULT_GLAZE.name);
  const [glazeRoughness, setGlazeRoughness] = useState(DEFAULT_GLAZE.roughness);
  const [pattern, setPattern] = useState('sen_co');
  const [patternImage, setPatternImage] = useState(null);
  const [customText, setCustomText] = useState('');
  const [customLathePoints, setCustomLathePoints] = useState(null);
  const [customGlbUrl, setCustomGlbUrl] = useState(null);
  // Studio chỉ có nội dung khi người dùng THỰC SỰ chọn phôi (Thư viện, Phác
  // thảo mẫu hoặc tải ảnh). false = màn trống, KHÔNG dựng phôi mẫu mặc định.
  const [hasActiveDesign, setHasActiveDesign] = useState(false);
  const activateStudioDesign = useCallback(() => setHasActiveDesign(true), []);
  // S4: người dùng đã CHỦ ĐỘNG chọn men hay chưa. false = giữ men thật của ảnh
  // (bảo toàn fidelity 2D→3D); true = tô lại texture ảnh theo màu men đã chọn.
  const [glazeOverride, setGlazeOverrideState] = useState(false);
  // Men GỐC trước khi người dùng ghi đè. Nút "Men thật từ ảnh gốc" phải thật sự
  // trả lại màu này, không chỉ tắt cờ: với phôi THAM SỐ (không có GLB) cờ
  // `glazeOverride` không có tác dụng gì, nên tắt cờ mà không khôi phục màu thì
  // bấm nút không đổi một pixel nào (test đo được Δ 97 còn nguyên).
  const preOverrideGlazeRef = useRef(null);
  // Gọi TRƯỚC khi đổi men lần đầu để giữ lại men gốc cho nút "Men thật từ ảnh gốc".
  const rememberGlazeForRevert = useCallback((snapshot) => {
    if (!preOverrideGlazeRef.current && snapshot) {
      preOverrideGlazeRef.current = snapshot;
    }
  }, []);
  const setGlazeOverride = useCallback((value) => {
    if (!value) {
      const snap = preOverrideGlazeRef.current;
      if (snap) {
        setGlazeColor(snap.color);
        setGlazeName(snap.name);
        setGlazeRoughness(snap.roughness);
        preOverrideGlazeRef.current = null;
      }
    }
    setGlazeOverrideState(!!value);
  }, []);
  // Góc nâng camera đo từ chính ảnh tiêu bản (vision trả về, độ). null = dùng
  // góc mặc định theo dáng.
  const [photoViewElevationDeg, setPhotoViewElevationDeg] = useState(null);

  // ── Trạng thái AI phân tích & bóc tách tiêu bản thực tế ──
  const [isAiDeconstructing, setIsAiDeconstructing] = useState(false);
  const [aiAnalysisResult, setAiAnalysisResult] = useState(null);

  // ── Lưu giữ họa tiết ban đầu của phôi để có thể ấn 'Mặc định' khôi phục bất cứ lúc nào ──
  const [defaultPattern, setDefaultPattern] = useState('sen_co');
  const [defaultPatternImage, setDefaultPatternImage] = useState(null);
  const [defaultPatternTransform, setDefaultPatternTransform] = useState({
    ...DEFAULT_PATTERN_TRANSFORM,
  });

  const resetPatternToDefault = useCallback(() => {
    setPattern(defaultPattern);
    setPatternImage(defaultPatternImage);
    setPatternTransform(defaultPatternTransform);
  }, [defaultPattern, defaultPatternImage, defaultPatternTransform]);

  // ── Tự do điều chỉnh vị trí, kích thước, góc xoay của hoa văn & chữ ──
  const [patternTransform, setPatternTransform] = useState({
    ...DEFAULT_PATTERN_TRANSFORM,
  });

  const [textTransform, setTextTransform] = useState({
    ...DEFAULT_TEXT_TRANSFORM,
  });

  // ── Chế độ tương tác chuột: 'orbit' (xoay 3D), 'drag-pattern' (kéo hoa văn), 'drag-text' (kéo chữ) ──
  const [interactionMode, setInteractionMode] = useState('orbit');
  // Đối tượng đang được chọn để di chuyển trên 3D: 'pattern' hoặc 'text'
  const [activeElement, setActiveElement] = useState('pattern');

  // ── Danh sách dáng phôi do người dùng tự thêm vào ──
  const [customShapes, setCustomShapes] = useState([]);

  const addCustomShape = useCallback((shape) => {
    if (!shape) return;
    const newShape = {
      id: shape.id || `custom_${Date.now()}`,
      name: shape.name || 'Dáng Gốm Tự Tạo',
      code: shape.code || `CUST.${String(customShapes.length + 1).padStart(2, '0')}`,
      lathePoints: shape.lathePoints || null,
      glbUrl: shape.glbUrl || null,
      shapeSource: shape.shapeSource || null,
      base3DType: shape.base3DType || 'bowl',
    };
    setCustomShapes((prev) => [newShape, ...prev]);
    setHasActiveDesign(true);
    setModelType(newShape.id);
    if (newShape.glbUrl) {
      setCustomGlbUrl(newShape.glbUrl);
      setCustomLathePoints(null);
    } else if (newShape.lathePoints) {
      setCustomGlbUrl(null);
      setCustomLathePoints(newShape.lathePoints);
    }
    return newShape;
  }, [customShapes.length]);

  // ── Convenience setters ──

  const setGlazeById = useCallback((id) => {
    const glaze = GLAZE_LIST.find((g) => g.id === id);
    if (!glaze) return;
    setGlazeColor(glaze.color);
    setGlazeName(glaze.name);
    setGlazeRoughness(glaze.roughness);
  }, []);

  const setPatternById = useCallback((id) => {
    const pat = PATTERNS.find((p) => p.id === id);
    setPattern(pat ? pat.id : id);
  }, []);

  const resetDesign = useCallback(() => {
    setModelType('mug');
    setGlazeColor(DEFAULT_GLAZE.color);
    setGlazeName(DEFAULT_GLAZE.name);
    setGlazeRoughness(DEFAULT_GLAZE.roughness);
    setPattern('sen_co');
    setPatternImage(null);
    setCustomText('');
    setCustomLathePoints(null);
    setPatternTransform({ ...DEFAULT_PATTERN_TRANSFORM });
    setTextTransform({ ...DEFAULT_TEXT_TRANSFORM });
  }, []);

  // Xóa sạch thiết kế đang mở và đưa Xưởng về màn trống (không tự nạp phôi mẫu).
  const clearStudioDesign = useCallback(() => {
    preOverrideGlazeRef.current = null;
    setHasActiveDesign(false);
    setSelectedProduct(null);
    setModelType('mug');
    setGlazeColor(DEFAULT_GLAZE.color);
    setGlazeName(DEFAULT_GLAZE.name);
    setGlazeRoughness(DEFAULT_GLAZE.roughness);
    setGlazeOverrideState(false);
    setPattern('none');
    setPatternImage(null);
    setPatternTransform({ ...DEFAULT_PATTERN_TRANSFORM });
    setCustomText('');
    setTextTransform({ ...DEFAULT_TEXT_TRANSFORM });
    setCustomLathePoints(null);
    setCustomGlbUrl(null);
    setPhotoViewElevationDeg(null);
    setAiAnalysisResult(null);
    setIsAiDeconstructing(false);
    setInteractionMode('orbit');
    setActiveElement('pattern');
    setDefaultPattern('none');
    setDefaultPatternImage(null);
    setDefaultPatternTransform({ ...DEFAULT_PATTERN_TRANSFORM });
  }, []);

  // ── Computed Design Object ──

  const basePrice = MODEL_BASE_PRICES[modelType] || MODEL_BASE_PRICES.mug;
  const patternSurcharge = pattern !== 'none' && pattern !== undefined ? 20000 : 0;
  const textSurcharge = customText.trim() ? 30000 : 0;
  const currentPrice = basePrice + patternSurcharge + textSurcharge;

  const activeDesign = useMemo(
    () => ({
      modelType,
      glazeColor,
      glazeName,
      glazeRoughness,
      pattern,
      patternImage,
      patternTransform,
      customText,
      textTransform,
      customLathePoints,
      customShapes,
      price: currentPrice,
      basePrice,
    }),
    [
      modelType, glazeColor, glazeName, glazeRoughness, pattern, patternImage, patternTransform,
      customText, textTransform, customLathePoints, customShapes, currentPrice, basePrice
    ]
  );

  const selectProductForDesign = useCallback(async (product) => {
    if (!product) return;
    setHasActiveDesign(true);
    setSelectedProduct(product);
    const targetType = product.type || product.category || product.aiDeconstructed?.base3DType || 'vase';
    setModelType(targetType);

    // Men màu khởi đầu từ phôi (tránh màn hình giật/trống trong lúc chờ AI)
    if (product.recommendedGlazes && product.recommendedGlazes.length > 0) {
      const g = product.recommendedGlazes[0];
      if (g.colorHex) setGlazeColor(g.colorHex);
      if (g.name) setGlazeName(g.name);
    }

    // Reset phôi 3D cũ & xóa chữ khắc tùy chỉnh
    setCustomGlbUrl(null);
    setCustomLathePoints(null);
    setPhotoViewElevationDeg(null);
    setPattern('none');
    setPatternImage(null);
    setCustomText('');
    setPatternTransform({ ...DEFAULT_PATTERN_TRANSFORM });
    setTextTransform({ ...DEFAULT_TEXT_TRANSFORM });
    setDefaultPattern('none');
    setDefaultPatternImage(null);
    setDefaultPatternTransform({ ...DEFAULT_PATTERN_TRANSFORM });
    setIsAiDeconstructing(true);

    try {
      const model = await photoToModel(product.image || product.thumbnail, {
        productId: product.id,
        modelTypeHint: targetType,
        options: { autoIsolate: true },
      });

      if (model && model.status !== 'rejected') {
        const glbUrl = absoluteModelUrl(model.glbUrl);
        if (glbUrl) setCustomGlbUrl(glbUrl);
        if (Array.isArray(model.lathePoints) && model.lathePoints.length >= 8) {
          setCustomLathePoints(model.lathePoints);
        }
        if (model.modelType) setModelType(model.modelType);
        if (Number.isFinite(model.viewElevationDeg)) {
          setPhotoViewElevationDeg(model.viewElevationDeg);
        }
        setAiAnalysisResult({
          status: model.status,
          shapeSource: model.shapeSource,
          // Họ dáng đo được (plate-leaf/plate-square/...). Hiển thị cho người
          // dùng biết vision đã nhận ra loại nào, thay vì im lặng.
          family: model.family || null,
          viewElevationDeg: model.viewElevationDeg ?? null,
          modulation: model.modulation,
          dimensions: model.dimensions,
          volumeMl: model.volumeMl,
          wallThickness: model.wallThickness,
          modelType: model.modelType,
        });
      } else if (model && model.reason) {
        setAiAnalysisResult({ status: 'rejected', reason: model.reason, metrics: model.metrics });
      }
    } catch (err) {
      console.warn('[DesignContext] Vision service không dựng được dáng từ ảnh:', err?.message || err);
    } finally {
      setIsAiDeconstructing(false);
    }
  }, []);

  const value = useMemo(
    () => ({
      // State
      modelType,
      setModelType,
      selectedProduct,
      setSelectedProduct,
      selectProductForDesign,
      hasActiveDesign,
      activateStudioDesign,
      clearStudioDesign,
      isAiDeconstructing,
      setIsAiDeconstructing,
      aiAnalysisResult,
      setAiAnalysisResult,
      defaultPattern,
      defaultPatternImage,
      resetPatternToDefault,
      glazeColor,
      setGlazeColor,
      glazeName,
      setGlazeName,
      glazeRoughness,
      setGlazeRoughness,
      pattern,
      setPattern,
      patternImage,
      setPatternImage,
      patternTransform,
      setPatternTransform,
      customText,
      setCustomText,
      textTransform,
      setTextTransform,
      customLathePoints,
      setCustomLathePoints,
      customGlbUrl,
      setCustomGlbUrl,
      glazeOverride,
      setGlazeOverride,
      rememberGlazeForRevert,
      photoViewElevationDeg,
      setPhotoViewElevationDeg,
      customShapes,
      setCustomShapes,
      addCustomShape,
      interactionMode,
      setInteractionMode,
      activeElement,
      setActiveElement,
      // Convenience
      setGlazeById,
      setPatternById,
      resetDesign,
      // Computed
      activeDesign,
      currentPrice,
      basePrice,
    }),
    [
      modelType, selectedProduct, selectProductForDesign, hasActiveDesign, activateStudioDesign, clearStudioDesign, isAiDeconstructing, aiAnalysisResult,
      defaultPattern, defaultPatternImage, resetPatternToDefault,
      glazeColor, glazeName, glazeRoughness,
      pattern, patternImage, patternTransform, customText, textTransform, customLathePoints, customGlbUrl, photoViewElevationDeg, customShapes, addCustomShape,
      glazeOverride, setGlazeOverride, rememberGlazeForRevert,
      interactionMode, activeElement, setGlazeById, setPatternById, resetDesign, activeDesign, currentPrice, basePrice,
    ]
  );

  return (
    <DesignContext.Provider value={value}>
      {children}
    </DesignContext.Provider>
  );
}
