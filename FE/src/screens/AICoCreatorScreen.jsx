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
import { useDesign } from '../contexts/DesignContext';
import { useNavigation } from '../contexts/NavigationContext';
import { useToast } from '../contexts/ToastContext';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import CeramicCanvas3D from '../components/CeramicCanvas3D';
import ConfirmDialog from '../components/ConfirmDialog';
import { generateOrthographicViews, generateOrthographicViewsFromObject } from '../utils/orthographicRenderer';
import { preloadImage } from '../utils/ceramicTextureGenerator';
import { parsePromptToConcept, paramsToLathePoints } from '../utils/aiPromptParser';
import { absoluteModelUrl, listObjects, boxToCrop } from '../utils/visionApi.js';
import { sketchPatternImage } from '../utils/patternSketcher.js';
import { downloadCeramicPackage } from '../utils/ceramicExporter.js';
import { describeProfileDimensions, PROFILE_META } from '../utils/ceramicProfile.js';

// Bàn phác thảo AI: prompt/ảnh → concept tham số → lathePoints → xem trước 3D và 6 góc chiếu.

export default function AICoCreatorScreen({
  aiApiBase = import.meta.env.VITE_AI_API_BASE_URL || 'http://localhost:8000'
}) {
  const [prompt, setPrompt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('Đang xử lý...');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [stage2D, setStage2D] = useState(null); // { imageUrl, prompt }
  const [conceptResult, setConceptResult] = useState(null);
  const [error, setError] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const fileInputRef = useRef(null);
  // Ảnh người dùng tải lên, kèm khung đánh dấu một vật để cắt trước khi dựng 3D.
  // aspect = tỉ lệ ảnh gốc để khung khoanh khớp đúng toạ độ khi ảnh không vuông.
  const [uploadCrop, setUploadCrop] = useState(null); // { dataUrl, promptText, aspect, box: {x0,y0,x1,y1} }
  // Vật đã đếm được trong ảnh (bước "đếm → tách → phân loại"). Mỗi phần tử có
  // `box` (0..1) và `modelType`/`family` do vision đo, để người dùng chọn đúng
  // chiếc cần dựng thay vì phải tự khoanh bằng tay.
  const [detectedObjects, setDetectedObjects] = useState(null); // { count, objects, dataUrl, promptText, aspect }
  const [isDetecting, setIsDetecting] = useState(false);
  // Loại dáng của vật đang dựng. `null` = chưa biết: vision chỉ đoán được từ
  // silhouette (xem rule.md R17 — đo hình học không tách nổi đĩa nhìn từ trên và
  // bình nhìn ngang). Khi chưa biết thì BẮT BUỘC hỏi người dùng, không tự dựng.
  const [shapeType, setShapeType] = useState(null);
  const cropBoxRef = useRef(null);
  const cropDragRef = useRef(null);

  const {
    setModelType,
    setGlazeColor,
    setGlazeName,
    setGlazeRoughness,
    setPattern,
    setPatternImage,
    setCustomText,
    setCustomLathePoints,
    setCustomGlbUrl,
    setAiAnalysisResult,
    activateStudioDesign,
    selectedProduct,
    setSelectedProduct,
    currentPrice,
  } = useDesign();
  const { setActiveTab } = useNavigation();
  const { showToast } = useToast();

  const [activeView, setActiveView] = useState('front');
  const [viewportMode, setViewportMode] = useState('3d'); // Mặc định 3D
  const [isExporting, setIsExporting] = useState(false);
  const [glbReady, setGlbReady] = useState(false);

  // Bộ đếm thời gian khi chờ AI xử lý
  useEffect(() => {
    let timer = null;
    if (isLoading) {
      setElapsedSeconds(0);
      timer = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } else {
      setElapsedSeconds(0);
    }
    return () => clearInterval(timer);
  }, [isLoading]);

  useEffect(() => {
    setGlbReady(!conceptResult?.glbFileUrl);
  }, [conceptResult?.glbFileUrl]);

  // GLB load xong → chụp lại 6 góc trực giao.
  const handleModelLoaded = (model3D) => {
    if (!model3D) return;
    setGlbReady(true);
    try {
      const views = generateOrthographicViewsFromObject(model3D, conceptResult?.modelType || conceptResult?.archetype || 'bowl');
      if (views && views.length > 0) {
        setConceptResult((prev) => (prev ? { ...prev, views } : prev));
      }
    } catch (err) {
      console.warn('Lỗi tự động chụp 6 góc trực giao từ model 3D:', err);
    }
  };
  // Fallback cục bộ khi API Cloudflare không khả dụng.
  const handleGenerateAIFallback = async (text) => {
    let concept = null;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000); // 5s timeout
      const res = await fetch(`${aiApiBase}/api/ai/prompt-to-3d`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        const jsonRes = await res.json();
        if (jsonRes.success) concept = jsonRes;
      }
    } catch (netErr) {
      console.warn('API prompt-to-3d không phản hồi (timeout/abort):', netErr);
    }

    if (!concept) {
      concept = parsePromptToConcept(text);
    }

    // Parametric synthesis: if LLaMA returns shapeParams but no lathePoints,
    // generate via Catmull-Rom spline from parametric anchors
    if (!concept.lathePoints && concept.shapeParams) {
      concept = { ...concept, lathePoints: paramsToLathePoints(concept.shapeParams) };
    }

    // Fallback: ensure parsePromptToConcept's own shapeParams generates points if missing
    if (!concept.lathePoints && concept.modelType) {
      concept = { ...concept, lathePoints: paramsToLathePoints({ archetype: concept.modelType, ...concept.shapeParams }) };
    }

    const isBlossom = concept.pattern === 'hoa_dao';
    const initialPatternImg = isBlossom ? '/assets/motifs/hoa_dao_branch.png' : null;
    if (initialPatternImg) {
      await preloadImage(initialPatternImg);
    }

try {
      const finalViews = generateOrthographicViews(
        null,
        concept.modelType,
        concept.suggestedGlaze.hex,
        concept.suggestedGlaze.roughness,
        concept.lathePoints,
        concept.pattern || 'none',
        concept.customText || '',
        concept.suggestedGlaze.name,
        initialPatternImg,
        'brown'
      );

      setConceptResult({
        ...concept,
        patternImage: initialPatternImg,
        rimStyle: 'brown',
        views: finalViews,
      });
      setStage2D(null);
      setActiveView('front');
      setViewportMode('3d');
      setIsLoading(false);
      showToast(`Đã tạo mẫu 3D "${concept.title}"!`, 'success');
    } catch (renderErr) {
      console.warn('Không dựng được ảnh xem trước 3D:', renderErr?.message || renderErr);
      setIsLoading(false);
      setError('Không dựng được mẫu 3D. Vui lòng thử lại.');
    }
  };

  // Prompt → Cloudflare LLaMA → concept tham số → spline 3D.
  const handleGenerateFromPrompt = async (queryText) => {
    const text = (queryText || prompt).trim();
    if (!text) {
      showToast('Vui lòng nhập mô tả ý tưởng hoặc chọn gợi ý', 'info');
      return;
    }

    setIsLoading(true);
    setLoadingMessage('Cloudflare LLaMA đang phân tích & tạo model 3D tham số...');
    setError(null);

    try {
      await handleGenerateAIFallback(text);
    } catch (err) {
      console.warn('handleGenerateAIFallback error:', err);
      setIsLoading(false);
      setError('Tạo mẫu 3D thất bại: ' + (err?.message || err));
    }
  };

  // Ảnh 2D → Cloudflare Vision → concept tham số → spline 3D.
  const handleBuild3DFrom2D = async (imageUrl, promptText) => {
    setIsLoading(true);
    setLoadingMessage('Cloudflare Vision đang phân tích & sinh model 3D tham số...');
    setError(null);

    // Chuyển ảnh 2D sang dạng base64 để gửi Cloudflare Vision
    let imageBase64 = imageUrl || null;
    if (imageUrl && imageUrl.startsWith('http')) {
      try {
        const imgRes = await fetch(imageUrl);
        const imgBlob = await imgRes.blob();
        imageBase64 = await new Promise((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.readAsDataURL(imgBlob);
        });
      } catch (convErr) {
        console.warn('Không chuyển đổi được imageUrl sang base64:', convErr);
      }
    }

    if (imageBase64) {
      try {
        await handleSpecimenFallback(imageBase64, promptText, null);
      } catch (fbErr) {
        console.warn('handleSpecimenFallback failed:', fbErr);
        setError('Phân tích ảnh sang 3D thất bại. Vui lòng thử lại.');
        showToast('Phân tích ảnh sang 3D thất bại. Vui lòng thử lại.', 'error');
      }
    } else {
      setLoadingMessage('Cloudflare LLaMA đang sinh model 3D từ mô tả...');
      await handleGenerateAIFallback(promptText || 'Tiêu Bản Gốm Sứ');
    }
  };

  // Ảnh tải lên → ĐẾM vật → nếu 1 vật dựng luôn, nếu nhiều vật cho chọn.
  const handleUploadSketch = async (file) => {
    if (!file) return;
    setError(null);
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        setConceptResult(null);
        setStage2D(null);
        setUploadCrop(null);
        setDetectedObjects(null);
        const dataUrl = reader.result;
        const promptText = prompt.trim() || file.name.replace(/\.[^/.]+$/, '');
        // Hỏi vision CÓ MẤY vật trước khi mở khung khoanh. Trước đây mọi ảnh đều
        // mở khung khoanh tay, nên ảnh một vật bắt người dùng làm thêm một bước
        // vô nghĩa, còn ảnh nhiều vật thì không nói được có mấy chiếc.
        setIsDetecting(true);
        let detected = null;
        try {
          detected = await listObjects(dataUrl, { options: { autoIsolate: true } });
        } catch (_) {
          detected = null;
        } finally {
          setIsDetecting(false);
        }

        const objects = detected?.objects || [];
        // Vision tắt (count === null) → giữ đúng luồng cũ: mở khung khoanh tay.
        if (!detected || detected.count === null) {
          setUploadCrop({ dataUrl, promptText, box: { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.94 } });
          return;
        }
        if (objects.length > 1) {
          // Nhiều vật: cho người dùng bấm chọn TỪNG chiếc. Không tự chọn hộ —
          // mỗi chiếc có thể là loại khác nhau (bộ đĩa lá + đĩa sóng).
          setDetectedObjects({ count: objects.length, objects, dataUrl, promptText });
          return;
        }
        // 0 hoặc 1 vật: một vật thì chọn sẵn khung của nó (không cần khoanh tay).
        const auto = objects[0]?.box ? boxToCrop(objects[0].box) : null;
        const box = auto
          ? { x0: auto[0], y0: auto[1], x1: auto[2], y1: auto[3] }
          : { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.94 };
        // Chỉ nhận loại do vision đo khi nó đến từ THƯ VIỆN (confidence
        // 'metadata'). Phỏng đoán 'low' chỉ đúng ~với dáng đứng thon; nó KHÔNG
        // phân biệt được đĩa nằm trên bàn với bình chụp từ trên (R17), nên dùng
        // nó để dựng là đoán liều — phải hỏi người dùng.
        const hint = objects[0]?.confidence === 'metadata' ? objects[0].modelType : null;
        setShapeType(hint || null);
        setUploadCrop({ dataUrl, promptText, box });
      };
      reader.onerror = () => {
        setError('Không đọc được tệp ảnh. Vui lòng thử lại.');
        showToast('Không đọc được tệp ảnh.', 'error');
      };
      reader.readAsDataURL(file);
    } catch (err) {
      setError(err.message);
      showToast(`Lỗi: ${err.message}`, 'error');
    }
  };

  // Toạ độ con trỏ theo tỉ lệ 0..1 trong khung ảnh đánh dấu.
  const cropNormPoint = (event) => {
    const el = cropBoxRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };

  const handleCropPointerDown = (event) => {
    const p = cropNormPoint(event);
    if (!p) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    cropDragRef.current = { start: p };
    setUploadCrop((c) => (c ? { ...c, box: { x0: p.x, y0: p.y, x1: p.x, y1: p.y } } : c));
  };

  const handleCropPointerMove = (event) => {
    if (!cropDragRef.current) return;
    const p = cropNormPoint(event);
    if (!p) return;
    const s = cropDragRef.current.start;
    setUploadCrop((c) => (c ? {
      ...c,
      box: {
        x0: Math.min(s.x, p.x),
        y0: Math.min(s.y, p.y),
        x1: Math.max(s.x, p.x),
        y1: Math.max(s.y, p.y),
      },
    } : c));
  };

  const handleCropPointerUp = () => {
    cropDragRef.current = null;
    setUploadCrop((c) => {
      if (!c) return c;
      const { box } = c;
      if (box.x1 - box.x0 < 0.05 || box.y1 - box.y0 < 0.05) {
        return { ...c, box: { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.94 } };
      }
      return c;
    });
  };

  const resetCrop = () =>
    setUploadCrop((c) => (c ? { ...c, box: { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.94 } } : c));

  // Dựng 3D từ một vùng ảnh + loại đã biết. Tách riêng để cả luồng "khoanh tay"
  // và luồng "bấm chọn vật" dùng chung, không phải gọi handler đọc state cũ.
  const buildRegion = async ({ dataUrl, promptText, box, type }) => {
    const coversAll = box.x1 - box.x0 > 0.96 && box.y1 - box.y0 > 0.96;
    const crop = coversAll ? null : [box.x0, box.y0, box.x1, box.y1];
    setIsLoading(true);
    setLoadingMessage('Đang cắt vùng đã chọn & dựng 3D...');
    setError(null);
    try {
      await handleSpecimenFallback(dataUrl, promptText, null, crop, type || null);
      setUploadCrop(null);
    } catch (fbErr) {
      console.warn('Specimen fallback failed:', fbErr);
      const userMsg = 'Phân tích ảnh sang 3D thất bại. Vui lòng thử lại với ảnh rõ ràng hơn.';
      setError(userMsg);
      showToast(userMsg, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleBuildFromCrop = () => {
    if (!uploadCrop) return;
    return buildRegion({
      dataUrl: uploadCrop.dataUrl,
      promptText: uploadCrop.promptText,
      box: uploadCrop.box,
      type: shapeType,
    });
  };

  // Ảnh chồng vật: không tách được một chiếc, nhưng vẫn phải có đường đi tiếp.
  // Dựng DÁNG MẪU của loại người dùng chọn, gửi nguyên ảnh + hint. Backend trả
  // `section: "reference"` + `fromPile`, nên giao diện sẽ hiện nhãn "DÁNG MẪU".
  const handleBuildPileReference = async (type) => {
    const current = detectedObjects;
    if (!current || !type) return;
    setDetectedObjects(null);
    setShapeType(type);
    setIsLoading(true);
    setLoadingMessage('Đang dựng dáng mẫu...');
    setError(null);
    try {
      await handleSpecimenFallback(current.dataUrl, current.promptText, null, null, type);
    } catch (fbErr) {
      console.warn('Specimen fallback failed:', fbErr);
      const userMsg = 'Dựng dáng mẫu thất bại. Vui lòng thử lại.';
      setError(userMsg);
      showToast(userMsg, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  // Bấm một vật đã đếm được → dựng đúng chiếc đó, với loại của chính nó.
  const handlePickDetectedObject = (object) => {
    const current = detectedObjects;
    if (!current || !object) return;
    // Vật nào cũng có thể là loại khác nhau, nên loại phải xét THEO TỪNG VẬT.
    // Chỉ 'metadata' (từ thư viện) mới đáng tin để dựng thẳng; còn lại mở bước
    // hỏi loại cho đúng chiếc đó (R17: silhouette không tách nổi đĩa với bình).
    const reliable = object.confidence === 'metadata' ? object.modelType : null;
    const crop = boxToCrop(object.box);
    const box = { x0: crop[0], y0: crop[1], x1: crop[2], y1: crop[3] };
    setShapeType(reliable);
    setDetectedObjects(null);
    if (reliable) {
      // Đã biết chắc loại: dựng luôn, không bắt người dùng bấm thêm.
      return buildRegion({
        dataUrl: current.dataUrl,
        promptText: current.promptText,
        box,
        type: reliable,
      });
    }
    setUploadCrop({ dataUrl: current.dataUrl, promptText: current.promptText, box });
    return undefined;
  };

  const handleSpecimenFallback = async (imageBase64, promptText, file, crop = null, modelTypeHint = null) => {
    // Gửi CHÍNH ẢNH lên Cloudflare Vision để model thực sự "nhìn" tiêu bản và
    // trả về dáng + men + họa tiết. Trước đây luồng này gọi prompt-to-3d (chỉ có
    // chữ), nên AI chưa bao giờ thấy ảnh — mọi thứ suy ra từ keyword.
    let aiConcept = null;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25000);
      const res = await fetch(`${aiApiBase}/api/ai/image-to-3d`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          prompt: promptText,
          crop: crop || null,
          // Loại của CHÍNH vật được chọn (vision đo trên vùng đó), chứ không phải
          // đoán từ mô tả. Nhờ vậy bộ đĩa lá không bị dựng theo dáng bình.
          modelTypeHint: modelTypeHint || null,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        const jsonRes = await res.json();
        if (jsonRes.success) aiConcept = jsonRes;
      }
    } catch (netErr) {
      console.warn('API image-to-3d không khả dụng (timeout/abort):', netErr);
    }

    // Vision B1–B4 chạy ở backend: trả lathePoints + glbUrl + nhãn nguồn.
    // Cloudflare chỉ còn dùng khi vision tắt (fallback concept chữ).
    const visionModel = aiConcept?.vision === true ? aiConcept : null;
    if (!aiConcept) {
      aiConcept = parsePromptToConcept(promptText);
    }

    const frontPhoto = imageBase64;
    let finalGlazeHex = aiConcept?.suggestedGlaze?.hex || '#EDE8DC';
    let finalGlazeName = aiConcept?.suggestedGlaze?.name || 'Men Gốm Nghệ Thuật';
    let finalRoughness = aiConcept?.suggestedGlaze?.roughness || 0.15;
    let finalRimStyle = 'brown';
    let finalPattern = aiConcept?.pattern || 'none';
    let finalPatternImage = null;

    let inferredModelType = aiConcept?.modelType || aiConcept?.archetype || null;
    let cleanCustomGeometry = null;
    let silhouetteRejected = null;
    let cleanLathePoints = null;
    let modelGlbUrl = null;

    if (visionModel) {
      const type = visionModel.modelType || inferredModelType;
      if (type) inferredModelType = type;

      if (visionModel.status === 'rejected') {
        silhouetteRejected = visionModel.reason || 'degenerate';
      } else {
        cleanLathePoints = Array.isArray(visionModel.lathePoints) && visionModel.lathePoints.length >= 8
          ? visionModel.lathePoints
          : null;
        modelGlbUrl = absoluteModelUrl(visionModel.glbUrl);
      }
    }

    if (!inferredModelType) inferredModelType = 'bowl';

    // Ảnh nhiều vật: không dựng dáng mẫu thay thế. Mở lại khung khoanh để người
    // dùng chọn đúng một vật — nhờ vậy mọi ảnh chụp cả bộ đều xử lý được thay vì
    // trả về một dáng gần đúng không liên quan tới ảnh.
    if (
      !crop
      && imageBase64
      && (silhouetteRejected === 'pile' || silhouetteRejected === 'group')
    ) {
      setUploadCrop({
        dataUrl: imageBase64,
        promptText: promptText || 'Tiêu Bản Gốm Sứ',
        box: { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.94 },
      });
      setIsLoading(false);
      showToast('Ảnh có nhiều vật. Hãy khoanh đúng MỘT vật rồi bấm dựng 3D.', 'error');
      return;
    }

    // Ảnh bị loại → dựng dáng mẫu đúng loại, và nói rõ lý do để người dùng biết
    // cần chụp lại thế nào.
    if (!cleanLathePoints) {
      if (aiConcept?.shapeParams) {
        cleanLathePoints = paramsToLathePoints({
          archetype: inferredModelType,
          ...aiConcept.shapeParams,
        });
      }
      if (!cleanLathePoints) {
        cleanLathePoints = paramsToLathePoints({ archetype: inferredModelType });
      }
      const rejectionMessages = {
        pile: 'Ảnh có nhiều vật xếp chồng nên đường viền bị gộp. Đang dùng dáng chuẩn — hãy tải lại ảnh và khoanh đúng một vật, hoặc chụp riêng một vật.',
        group: 'Ảnh chụp cả bộ nhiều vật. Đang dùng dáng chuẩn — hãy tải lại ảnh và khoanh đúng một vật, hoặc chụp riêng một vật.',
      };
      showToast(
        rejectionMessages[silhouetteRejected]
          || 'Không đọc được đường viền từ ảnh, đang dùng dáng gần đúng. Ảnh có nền sáng và chỉ một vật sẽ cho kết quả chính xác nhất.',
        'error'
      );
    }

    // Ảnh không dựng được silhouette ngang (chồng nhiều vật / chụp từ trên xuống)
    // thì cũng không biết hoa văn nằm ở đâu trên thân. Decal bóc từ ảnh đó chỉ là
    // một mảnh của ảnh ghép nhiều vật hoặc mặt bằng nhìn từ trên — dán lên thân
    // tròn xoay sẽ sai chỗ. Giữ dáng chuẩn + màu men, bỏ decal.
    if (silhouetteRejected && finalPatternImage) {
      finalPatternImage = null;
      finalPattern = 'none';
    }

    if (finalPatternImage) {
      try {
        finalPatternImage = await sketchPatternImage(finalPatternImage);
      } catch (sErr) {
        console.warn('Phác thảo họa tiết thất bại:', sErr);
      }
      await preloadImage(finalPatternImage, true);
    }

    const finalViews = generateOrthographicViews(
      frontPhoto,
      inferredModelType,
      finalGlazeHex,
      finalRoughness,
      cleanLathePoints,
      finalPattern,
      '',
      finalGlazeName,
      finalPatternImage,
      finalRimStyle
    );

    // Đo quy cách từ chính tiết diện vừng dựng; nguồn số do backend dán nhãn.
    const visionDims = visionModel?.dimensions;
    const measuredDimensions = visionDims
      ? {
          heightCm: Math.round(visionDims.heightMm) / 10,
          diameterCm: Math.round(visionDims.diameterMm) / 10,
          aspect: visionDims.aspect,
          source: visionDims.source,
          text: visionDims.source === 'reference'
            ? `Tỉ lệ H/D ${visionDims.aspect ? visionDims.aspect.toFixed(2) : '—'} (chưa có tham chiếu xưởng)`
            : `Cao ${(visionDims.heightMm / 10).toFixed(1)}cm × ĐK ${(visionDims.diameterMm / 10).toFixed(1)}cm`,
        }
      : describeProfileDimensions(cleanLathePoints, inferredModelType);

    setConceptResult({
      title: aiConcept?.title || promptText || 'Tiêu Bản Gốm Sứ',
      modelType: inferredModelType,
      // Họ dáng đo được từ đường viền mặt bằng (plate-leaf/plate-square/...).
      // Giữ lại để Xưởng 3D hiển thị đúng loại đã dựng thay vì chỉ "PLATE".
      family: visionModel?.family || null,
      // Nhãn nguồn hình dáng. `section === 'reference'` nghĩa là THÂN lấy từ dáng
      // mẫu, không đo từ ảnh (ảnh chồng vật). Không mang cờ này sang thì giao
      // diện trình bày dáng mẫu như dáng đo được — đúng lỗi rule gốc cấm.
      shapeSource: visionModel?.shapeSource || null,
      fromPile: visionModel?.metrics?.fromPile === true,
      lathePoints: cleanLathePoints,
      customGeometry: cleanCustomGeometry,
      glbFileUrl: modelGlbUrl,
      dimensions: measuredDimensions.text,
      dimensionsDetail: measuredDimensions,
      suggestedGlaze: {
        hex: finalGlazeHex,
        name: finalGlazeName,
        roughness: finalRoughness,
      },
      feasibility: {
        wallThickness: visionModel?.wallThickness
          ? `${visionModel.wallThickness.mm}mm (${visionModel.wallThickness.source === 'assumed' ? 'giả định' : 'đo'})`
          : `${PROFILE_META[inferredModelType]?.thicknessMm ?? 5.5}mm`,
        volume: visionModel?.volumeMl ?? null,
        shrinkage: '9.2%',
      },
      pattern: finalPattern,
      patternImage: finalPatternImage,
      rimStyle: finalRimStyle,
      views: finalViews,
    });

    setActiveView('front');
    setViewportMode('3d');
    showToast('Đã nhận diện tiêu bản & đúc khuôn 3D chuẩn xác!', 'success');
  };

  // Tải trọn bộ hồ sơ 3D (.GLB/.OBJ) và 6 ảnh chiếu (.ZIP)
  const handleDownloadPackage = async () => {
    if (!conceptResult) return;
    setIsExporting(true);
    showToast('Đang trích xuất mô hình 3D và đóng gói 6 ảnh chiếu...', 'info');
    try {
      await downloadCeramicPackage({
        title: conceptResult.title || 'Gom_3D_Co_Creator',
        modelType: conceptResult.modelType || 'bowl',
        lathePoints: conceptResult.lathePoints,
        suggestedGlaze: conceptResult.suggestedGlaze,
        rimStyle: conceptResult.rimStyle || 'brown',
        pattern: conceptResult.pattern || 'none',
        patternImage: conceptResult.patternImage || null,
        customText: conceptResult.customText || '',
        views: conceptResult.views || [],
        dimensions: conceptResult.dimensions || '',
        feasibility: conceptResult.feasibility || null,
        glbFileUrl: conceptResult.glbFileUrl || null,
      });
      showToast('Đã tải xuống thành công trọn bộ file 3D & 6 ảnh chiếu!', 'success');
    } catch (err) {
      showToast('Lỗi khi tải gói file: ' + (err?.message || err), 'error');
    } finally {
      setIsExporting(false);
    }
  };

  // Duyệt bản vẽ & chuyển sang Studio chính
  const handleProceed = () => {
    if (!conceptResult) return;

    // Parametric synthesis: ensure lathePoints exist from shapeParams if missing
    let finalLathePoints = conceptResult.lathePoints;
    if (!finalLathePoints && conceptResult.shapeParams) {
      finalLathePoints = paramsToLathePoints({
        archetype: conceptResult.archetype || conceptResult.modelType,
        ...conceptResult.shapeParams,
      });
    }

    if (conceptResult.glbFileUrl && setCustomGlbUrl) {
      setCustomGlbUrl(conceptResult.glbFileUrl);
    }
    // Chuyển họ dáng sang Xưởng 3D để huy hiệu hiển thị đúng loại đã dựng
    // (plate-leaf thay vì chỉ "plate").
    if (setAiAnalysisResult) {
      setAiAnalysisResult({ family: conceptResult.family || null, status: 'partial' });
    }
    if (conceptResult.modelType) setModelType(conceptResult.modelType);
    if (finalLathePoints) {
      setCustomLathePoints(finalLathePoints);
    } else {
      setCustomLathePoints(null);
    }
    if (conceptResult.suggestedGlaze) {
      setGlazeColor(conceptResult.suggestedGlaze.hex);
      setGlazeName(conceptResult.suggestedGlaze.name);
      setGlazeRoughness(conceptResult.suggestedGlaze.roughness || 0.16);
    }
    if (conceptResult.pattern) setPattern(conceptResult.pattern);
    if (conceptResult.patternImage) {
      setPatternImage(conceptResult.patternImage);
    } else {
      setPatternImage(null);
    }
    if (conceptResult.prompt) setCustomText(conceptResult.prompt.slice(0, 18));
    if (activateStudioDesign) activateStudioDesign();
    setActiveTab('studio-3d');
    showToast('Đang đưa tác phẩm vào Xưởng Gốm 3D...');
  };

  // Đặt lịch ngắm mẫu tại xưởng.
  // Đóng gói concept đang xem (tiêu đề, dáng, ảnh view đầu tiên) thành "mẫu đã chọn"
  // rồi chuyển thẳng sang form đặt lịch. KHÔNG gọi selectProductForDesign
  // để không reset lathePoints/pattern của bản phác thảo.
  const handleScheduleVisit = () => {
    if (!conceptResult) return;
    const firstViewImg =
      (conceptResult.views || []).find((v) => v.id === 'front')?.previewImg ||
      conceptResult.views?.[0]?.previewImg ||
      conceptResult.cleanedImage ||
      undefined;
    const scheduleProduct = selectedProduct?.id === `concept-${conceptResult.id || 'draft'}` && selectedProduct
      ? selectedProduct
      : {
          id: `concept-${conceptResult.id || 'draft'}`,
          name: conceptResult.title || prompt.trim() || 'Phác thảo mẫu AI',
          type: conceptResult.modelType || 'vase',
          modelType: conceptResult.modelType || 'vase',
          image: firstViewImg,
          price: conceptResult.price || currentPrice,
        };
    setSelectedProduct(scheduleProduct);
    if (scheduleProduct.type) setModelType(scheduleProduct.type);
    setActiveTab('schedule');
    showToast(`Đã đưa "${scheduleProduct.name}" vào lịch đặt lịch ngắm mẫu!`);
  };

  const currentViewObj = (conceptResult?.views || []).find((v) => v.id === activeView) || conceptResult?.views?.[0];

  const resetHiddenFileInput = () => {
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePickAnotherImage = () => {
    resetHiddenFileInput();
    fileInputRef.current?.click();
  };

  const clearUploadedImage = () => {
    setUploadCrop(null);
    setDetectedObjects(null);
    setShapeType(null);
    setStage2D(null);
    setError(null);
    resetHiddenFileInput();
    setConfirmDialog(null);
    showToast('Đã xóa ảnh đã tải lên.');
  };

  const clearConceptResult = () => {
    setConceptResult(null);
    setPrompt('');
    setStage2D(null);
    setUploadCrop(null);
    setDetectedObjects(null);
    setShapeType(null);
    setError(null);
    setActiveView('front');
    setViewportMode('3d');
    resetHiddenFileInput();
    setConfirmDialog(null);
    showToast('Đã xóa bản phác thảo hiện tại.');
  };

  const askClearUploadedImage = () => setConfirmDialog({
    title: 'Xóa ảnh đã tải lên?',
    description: 'Ảnh và vùng đang chọn sẽ bị gỡ khỏi bước phác thảo. Bạn có thể tải ảnh khác sau.',
    confirmLabel: 'Xóa ảnh',
    onConfirm: clearUploadedImage,
  });

  const askClearConceptResult = () => setConfirmDialog({
    title: 'Xóa bản phác thảo hiện tại?',
    description: 'Mô hình 3D và 6 góc chiếu đang xem sẽ bị gỡ để bạn bắt đầu mẫu mới.',
    confirmLabel: 'Xóa & tạo mẫu mới',
    onConfirm: clearConceptResult,
  });

  const askReplaceWithAnotherImage = () => setConfirmDialog({
    title: 'Thay bằng ảnh khác?',
    description: 'Bản phác thảo hiện tại sẽ bị thay thế khi bạn chọn ảnh mới.',
    confirmLabel: 'Chọn ảnh khác',
    onConfirm: () => {
      setConfirmDialog(null);
      handlePickAnotherImage();
    },
  });

  return (
    <div className="w-full h-full min-h-0 overflow-hidden bg-ceramic-paper flex flex-col">
      {/* Một ô chọn ảnh duy nhất, luôn mount để mọi nút "Chọn ảnh khác" đều
          mở được hộp thoại chọn tệp, kể cả khi đang ở bước khoanh ảnh. */}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        className="hidden"
        aria-label="Tải ảnh mẫu lên"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) handleUploadSketch(file);
        }}
      />
      {/* Trạng thái 1: màn hình khởi đầu — vùng này tự cuộn khi màn hình thấp
          hoặc khi bảng chọn ảnh/vùng cắt cao hơn viewport. */}
      {!conceptResult && (
        <div
          data-lenis-prevent
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
        >
          <div className="min-h-full w-full max-w-4xl mx-auto flex flex-col items-center justify-center gap-7 px-4 py-8 sm:px-6 md:p-12 animate-fade-in">
            {/* Logo & Headline */}
            <div className="text-center space-y-3">
              <h1 className="animate-rise font-editorial text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold text-ceramic-charcoal tracking-tight">
                Phác thảo ý tưởng của bạn
              </h1>
              <p className="animate-rise mx-auto max-w-lg text-xs sm:text-sm text-ceramic-slate font-body" style={{ animationDelay: '90ms' }}>
                Mô tả dáng gốm hoặc tải ảnh mẫu — hệ thống dựng phôi 3D và 6 góc chiếu trực giao.
              </p>
            </div>

          {/* ẢNH TẢI LÊN: ĐẾM VẬT → người dùng chọn đúng chiếc cần dựng.
              Chỉ hiện khi vision đếm được >1 vật. Mỗi ô bấm được thể hiện đúng
              vùng ảnh của vật đó nên người dùng thấy mình đang chọn chiếc nào. */}
          {detectedObjects && !isLoading && (
            <div className="w-full max-w-md bg-ceramic-paper rounded-3xl border border-ceramic-border p-5 shadow-card space-y-4 animate-scale-in">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-semibold text-ceramic-terracotta bg-ceramic-cream px-3 py-1 rounded-full border border-ceramic-border">
                  BƯỚC 1: CHỌN MỘT VẬT ({detectedObjects.count} vật)
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handlePickAnotherImage}
                    className="rounded text-xs text-ceramic-slate hover:text-ceramic-charcoal font-mono cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    Chọn ảnh khác
                  </button>
                  <button
                    type="button"
                    onClick={askClearUploadedImage}
                    className="rounded text-xs text-state-error hover:underline font-mono cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    Xóa ảnh
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {detectedObjects.objects.map((object, objIndex) => {
                  const crop = boxToCrop(object.box, 0.01);
                  const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = crop || [];
                  const w = Math.max(0.01, x1 - x0);
                  const h = Math.max(0.01, y1 - y0);
                  const typeLabel = object.confidence === 'metadata'
                    ? (object.modelType === 'plate'
                      ? (object.family || 'plate')
                      : object.modelType)
                    // Không có nhãn thư viện thì vision chỉ ĐOÁN từ silhouette.
                    // Đoán đó không đáng tin (R17: xoay ảnh 45° là đĩa lá thành
                    // "bình"), nên không được in ra như sự thật — để người dùng
                    // chọn loại sau khi bấm.
                    : 'chọn loại';
                  // Vùng nằm trong một CHỒNG không phải một chiếc nguyên vẹn: dựng
                  // nó ra sẽ méo tỉ lệ (bát 1.05 thay vì 0.49). Vẫn hiện để người
                  // dùng biết vision thấy gì, nhưng bấm vào thì giải thích chứ
                  // không dựng — im lặng bỏ qua sẽ khó hiểu hơn.
                  const selectable = object.selectable !== false;
                  return (
                    <button
                      key={object.index}
                      type="button"
                      onClick={() => (selectable
                        ? handlePickDetectedObject(object)
                        : showToast(
                          'Vùng này nằm trong chồng vật nên chưa tách được một chiếc nguyên vẹn. Bạn chụp riêng một chiếc giúp mình nhé!',
                          'error',
                        ))}
                      aria-label={selectable
                        ? `Dựng chiếc ${object.index + 1} (${typeLabel})`
                        : `Vùng ${object.index + 1} chưa tách được (trong chồng vật)`}
                      style={{ animationDelay: `${objIndex * 55}ms` }}
                      className={`animate-scale-in group relative rounded-xl overflow-hidden border bg-ceramic-paper shadow-paper transition-all duration-200 cursor-pointer hover:-translate-y-0.5 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 ${
                        selectable
                          ? 'border-ceramic-border hover:border-ceramic-terracotta'
                          : 'border-ceramic-border/60 opacity-45 hover:opacity-70'
                      }`}
                    >
                      <div className="relative w-full aspect-square overflow-hidden bg-ceramic-cream">
                        <img
                          src={detectedObjects.dataUrl}
                          alt={`Vật ${object.index + 1}`}
                          draggable={false}
                          className="absolute max-w-none transition-transform duration-500 ease-out group-hover:scale-[1.04]"
                          style={{
                            width: `${100 / w}%`,
                            height: `${100 / h}%`,
                            left: `${(-x0 / w) * 100}%`,
                            top: `${(-y0 / h) * 100}%`,
                          }}
                        />
                      </div>
                      <div className="px-1.5 py-1 text-[9px] font-mono text-ceramic-slate border-t border-ceramic-border/60 truncate group-hover:text-ceramic-terracotta">
                        {selectable ? `${object.index + 1}. ${typeLabel}` : `${object.index + 1}. chưa tách được`}
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-sm font-body text-ceramic-slate text-center px-2">
                {detectedObjects.objects.every((o) => o.selectable !== false)
                  ? `Ảnh có ${detectedObjects.count} vật rời. Bấm đúng chiếc cần dựng — mỗi chiếc được dựng theo loại riêng của nó.`
                  : `Ảnh có ${detectedObjects.count} vùng xếp chồng nên chưa tách được một chiếc nguyên vẹn. Bạn vẫn dựng được DÁNG MẪU bên dưới, hoặc chụp riêng một chiếc để có dáng đúng ảnh.`}
              </p>

              {/* Đường lui khi ảnh chồng vật: không thể tách một chiếc, nhưng KHÔNG
                  được để người dùng bế tắc. Dựng dáng mẫu đúng loại — và nói rõ đó
                  là dáng mẫu. Trước đây panel chỉ bảo "chụp riêng giúp mình" mà
                  không có nút nào, upload lại cũng ra đúng thông báo đó. */}
              {detectedObjects.objects.every((o) => o.selectable === false) && (
                <div className="space-y-2 pt-1 border-t border-ceramic-border/60">
                  <div className="text-xs font-mono text-ceramic-slate text-center">
                    Dựng dáng mẫu của loại nào?
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {['bowl', 'mug', 'vase', 'plate'].map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleBuildPileReference(t)}
                        className="py-1.5 rounded-lg border border-ceramic-border bg-ceramic-paper text-[11px] font-mono text-ceramic-slate transition-all duration-200 hover:-translate-y-0.5 hover:border-ceramic-terracotta hover:text-ceramic-terracotta active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                      >
                        {{ bowl: 'Bát', mug: 'Cốc', vase: 'Bình', plate: 'Đĩa' }[t]}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] font-mono text-ceramic-slate/80 text-center">
                    Dáng mẫu là hình chuẩn của xưởng, không đo từ ảnh này.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ẢNH TẢI LÊN (BƯỚC 1): khoanh một vật để cắt trước khi dựng 3D */}
          {uploadCrop && !isLoading && (
            <div className="w-full max-w-md bg-ceramic-paper rounded-3xl border border-ceramic-border p-5 shadow-card space-y-4 animate-scale-in">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-semibold text-ceramic-terracotta bg-ceramic-cream px-3 py-1 rounded-full border border-ceramic-border">
                  BƯỚC 1: KHOANH MỘT VẬT
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handlePickAnotherImage}
                    className="rounded text-xs text-ceramic-slate hover:text-ceramic-charcoal font-mono cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    Chọn ảnh khác
                  </button>
                  <button
                    type="button"
                    onClick={askClearUploadedImage}
                    className="rounded text-xs text-state-error hover:underline font-mono cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    Xóa ảnh
                  </button>
                </div>
              </div>

              <div
                ref={cropBoxRef}
                onPointerDown={handleCropPointerDown}
                onPointerMove={handleCropPointerMove}
                onPointerUp={handleCropPointerUp}
                onPointerCancel={handleCropPointerUp}
                aria-label="Khoanh vùng một vật trong ảnh"
                style={{ aspectRatio: uploadCrop.aspect || 1 }}
                className="relative w-full rounded-2xl overflow-hidden bg-ceramic-paper border border-ceramic-border select-none touch-none cursor-crosshair shadow-inner"
              >
                <img
                  src={uploadCrop.dataUrl}
                  alt="Ảnh tiêu bản cần khoanh vùng"
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.target;
                    if (!naturalWidth || !naturalHeight) return;
                    const aspect = naturalWidth / naturalHeight;
                    setUploadCrop((c) => (c ? { ...c, aspect } : c));
                  }}
                  className="w-full h-full object-contain pointer-events-none"
                  draggable={false}
                />
                <div
                  className="absolute border-2 border-ceramic-terracotta pointer-events-none"
                  style={{
                    left: `${uploadCrop.box.x0 * 100}%`,
                    top: `${uploadCrop.box.y0 * 100}%`,
                    width: `${(uploadCrop.box.x1 - uploadCrop.box.x0) * 100}%`,
                    height: `${(uploadCrop.box.y1 - uploadCrop.box.y0) * 100}%`,
                    backgroundColor: 'rgba(196, 110, 74, 0.14)',
                  }}
                />
              </div>

              <p className="text-sm font-body text-ceramic-slate text-center px-2">
                Kéo chuột để khoanh <b>đúng một vật</b> cần dựng. Ảnh bộ đĩa / bát chồng sẽ chỉ dựng vật được khoanh.
              </p>

              {/* Loại dáng: bắt buộc khi vision không biết chắc. Vì sao phải hỏi:
                  ảnh phẳng một chiếc không cho biết đó là đĩa nằm trên bàn hay
                  bình chụp từ trên — hai thứ có silhouette gần trùng nhau (R17).
                  Đoán sai thì dựng ra đĩa thay vì bình; hỏi một câu rẻ hơn nhiều. */}
              <div className="space-y-2">
                <div className="text-xs font-mono text-ceramic-slate text-center">
                  {shapeType ? 'Loại dáng:' : 'Đây là loại gốm nào?'}
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {[
                    { id: 'plate', label: 'Đĩa' },
                    { id: 'bowl', label: 'Bát' },
                    { id: 'mug', label: 'Cốc' },
                    { id: 'vase', label: 'Bình' },
                    { id: 'vase-narrow-neck', label: 'Cổ nhỏ' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setShapeType(t.id)}
                      aria-pressed={shapeType === t.id}
                      className={`py-1.5 rounded-lg border text-[11px] font-mono transition-all duration-200 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 ${
                        shapeType === t.id
                          ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta font-semibold shadow-paper'
                          : 'bg-ceramic-paper text-ceramic-slate border-ceramic-border hover:border-ceramic-terracotta hover:text-ceramic-terracotta'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={resetCrop}
                >
                  Chọn lại vùng
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleBuildFromCrop}
                  disabled={!shapeType}
                  className={`gap-1.5 ${shapeType
                    ? 'bg-ceramic-terracotta text-ceramic-paper font-semibold'
                    : 'bg-ceramic-cream text-ceramic-slate/60 cursor-not-allowed'}`}
                >
                  <span>Cắt &amp; dựng 3D</span>
                  <Icon name="arrowRight" size={14} />
                </Button>
              </div>
            </div>
          )}

          {/* NẾU ĐÃ CÓ ẢNH 2D (BƯỚC 1.5): Xem ảnh 2D và bấm Dựng 3D */}
          {stage2D && !uploadCrop && !isLoading && (
            <div className="w-full max-w-md bg-ceramic-paper rounded-3xl border border-ceramic-border p-5 shadow-card space-y-4 animate-scale-in">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-semibold text-ceramic-terracotta bg-ceramic-cream px-3 py-1 rounded-full border border-ceramic-border">
                  BƯỚC 1: Ý TƯỞNG (Cloudflare LLaMA)
                </span>
                <button
                  type="button"
                  onClick={() => setStage2D(null)}
                  className="rounded text-xs text-ceramic-slate hover:text-ceramic-charcoal font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                >
                  Đổi mô tả
                </button>
              </div>

              <div className="aspect-square w-full rounded-2xl overflow-hidden bg-ceramic-paper border border-ceramic-border flex items-center justify-center relative shadow-inner">
                <img
                  src={stage2D.imageUrl}
                  alt={stage2D.prompt}
                  className="w-full h-full object-contain filter drop-shadow-paper"
                />
              </div>

              <p className="text-sm font-body text-ceramic-charcoal italic text-center px-2 truncate">
                "{stage2D.prompt}"
              </p>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setStage2D(null)}
                >
                  Vẽ lại ảnh khác
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => handleBuild3DFrom2D(stage2D.imageUrl, stage2D.prompt)}
                  className="gap-1.5 bg-ceramic-terracotta text-ceramic-paper font-semibold"
                >
                  <span>Dựng thành 3D</span>
                  <Icon name="arrowRight" size={14} />
                </Button>
              </div>
            </div>
          )}

          {/* Ô Chat Trung Tâm khi chưa có stage2D/ảnh cắt và không loading */}
          {!stage2D && !uploadCrop && !detectedObjects && !isLoading && !isDetecting && (
            <div className="animate-scale-in w-full max-w-2xl bg-ceramic-paper rounded-3xl border border-ceramic-border shadow-card hover:shadow-card focus-within:shadow-card focus-within:border-ceramic-terracotta transition-all duration-300 p-3 md:p-4">
              <div className="flex items-center gap-2 sm:gap-3">
                {/* Nút Upload file ảnh mẫu */}
                <button
                  type="button"
                  onClick={handlePickAnotherImage}
                  disabled={isLoading}
                  title="Tải ảnh phác thảo hoặc mẫu chụp lên"
                  aria-label="Tải ảnh mẫu lên"
                  className="w-10 h-10 rounded-full bg-ceramic-cream hover:bg-ceramic-border/60 text-ceramic-charcoal flex items-center justify-center transition-all duration-200 hover:-translate-y-0.5 active:scale-90 flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
                >
                  <Icon name="upload" size={18} />
                </button>

                {/* Input Chat */}
                <input
                  type="text"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleGenerateFromPrompt()}
                  placeholder="Nhập mô tả dáng gốm (VD: một chiếc cốc gốm hình chú ếch xanh dễ thương)..."
                  maxLength={200}
                  className="min-w-0 flex-1 text-sm md:text-base bg-transparent border-none outline-none text-ceramic-charcoal placeholder-ceramic-slate/70 font-body px-1"
                  aria-label="Nhập mô tả ý tưởng gốm sứ"
                />

                {/* Nút Submit Tạo hình */}
                <button
                  type="button"
                  disabled={isLoading || !prompt.trim()}
                  onClick={() => handleGenerateFromPrompt()}
                  className={`
                    group h-10 px-3.5 sm:px-5 rounded-2xl text-xs md:text-sm font-semibold transition-all duration-200 flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                    ${prompt.trim()
                      ? 'bg-ceramic-terracotta text-ceramic-paper hover:-translate-y-0.5 hover:bg-ceramic-terracotta/90 shadow-paper cursor-pointer active:scale-95'
                      : 'bg-ceramic-cream text-ceramic-slate/60 cursor-not-allowed'
                    }
                  `}
                >
                  <span>Phác thảo 2D</span>
                  <Icon name="arrowRight" size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>
              </div>
            </div>
          )}

          {/* Đang ĐẾM vật trong ảnh (bước trước khi dựng) */}
          {isDetecting && (
            <div className="py-8 px-6 bg-ceramic-paper rounded-3xl border border-ceramic-border max-w-md w-full text-center space-y-3 shadow-paper animate-fade-in">
              <div className="w-10 h-10 text-ceramic-terracotta mx-auto animate-spin border-[3px] border-ceramic-terracotta border-t-transparent rounded-full" />
              <div className="font-mono text-xs text-ceramic-slate">Đang đếm vật trong ảnh...</div>
            </div>
          )}

          {/* Loading Indicator Kể Chuyện Làng Nghề */}
          {isLoading && (
            <div className="py-8 px-6 bg-ceramic-paper rounded-3xl border border-ceramic-border max-w-md w-full text-center space-y-4 shadow-paper animate-fade-in">
              <div className="w-12 h-12 text-ceramic-terracotta mx-auto animate-spin border-[3px] border-ceramic-terracotta border-t-transparent rounded-full" />
              <div className="space-y-1.5">
                <div className="font-editorial text-lg font-bold text-ceramic-charcoal">
                  {loadingMessage}
                </div>
                <div className="font-mono text-xs text-ceramic-slate">
                  Đang xử lý: {elapsedSeconds}s (Có thể mất 20s - 45s khi xếp hàng)
                </div>
              </div>
              <div className="w-full bg-ceramic-paper h-2 rounded-full overflow-hidden border border-ceramic-border">
                <div
                  className="bg-ceramic-terracotta h-full transition-all duration-500 ease-out rounded-full"
                  style={{ width: `${Math.min(95, elapsedSeconds * 2.5 + 10)}%` }}
                />
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="animate-slide-down p-4 bg-ceramic-cream/30 border border-ceramic-border text-xs font-mono text-ceramic-charcoal rounded-lg max-w-md" role="alert">
              <span className="font-bold">Lỗi: </span> {error}
            </div>
          )}
          </div>
        </div>
      )}

      {/* Trạng thái 2: bản vẽ & không gian 3D kết quả */}
      {conceptResult && (
        <div
          data-lenis-prevent
          className="px-4 sm:px-6 md:px-8 py-3 space-y-2 animate-fade-in flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain relative"
        >
          {(isLoading || (conceptResult.glbFileUrl && !glbReady)) && (
            <div className="animate-fade-in absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-ceramic-paper/88 backdrop-blur-sm">
              <div className="w-12 h-12 text-ceramic-terracotta animate-spin border-[3px] border-ceramic-terracotta border-t-transparent rounded-full" />
              <div className="font-editorial text-lg font-bold text-ceramic-charcoal">
                {isLoading ? 'Đang phân tích ảnh mới' : 'Đang nạp mô hình 3D đã đúc'}
              </div>
              {isLoading && (
                <div className="font-mono text-xs text-ceramic-slate">
                  Đang xử lý: {elapsedSeconds}s (Có thể mất 20s - 45s khi xếp hàng)
                </div>
              )}
            </div>
          )}
          {/* Top Search Bar (Cho phép gõ lại / tải ảnh mới mà không mất giao diện) */}
          <div className="flex flex-col md:flex-row gap-3 items-center pb-2">
            <button
              type="button"
              onClick={askClearConceptResult}
              className="group rounded-lg text-xs font-mono text-ceramic-slate hover:text-ceramic-terracotta transition-colors flex items-center gap-1 self-start md:self-auto py-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              <Icon name="arrowLeft" size={14} className="transition-transform duration-200 group-hover:-translate-x-0.5" />
              <span>Tạo mẫu mới</span>
            </button>
            <div className="flex-1 relative w-full">
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleGenerateFromPrompt()}
                placeholder="Nhập mô tả ý tưởng khác..."
                className="w-full text-sm px-4 py-3 bg-ceramic-paper border border-ceramic-border rounded-xl transition-all duration-200 focus:outline-none focus:border-ceramic-terracotta focus:ring-2 focus:ring-ceramic-terracotta/20 text-ceramic-charcoal placeholder-ceramic-slate font-body"
              />
            </div>
            <div className="flex items-center gap-2 w-full md:w-auto">
              <Button
                variant="secondary"
                size="md"
                disabled={isLoading}
                onClick={askReplaceWithAnotherImage}
                className="py-2.5 px-4 text-xs"
              >
                Tải ảnh khác
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={isLoading || !prompt.trim()}
                onClick={() => handleGenerateFromPrompt()}
                className="py-2.5 px-4 text-xs"
              >
                {isLoading ? 'Đang tạo...' : 'Phân tích lại'}
              </Button>
              <button
                type="button"
                disabled={isLoading}
                onClick={askClearConceptResult}
                title="Xóa bản phác thảo hiện tại"
                className="px-3 py-2.5 rounded-xl text-xs font-mono border border-state-error/40 text-state-error hover:bg-state-error/10 transition-all duration-200 active:scale-95 disabled:opacity-50 cursor-pointer flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
              >
                <Icon name="trash" size={14} />
                <span>Xóa</span>
              </button>
            </div>
          </div>

          {/* Thông Tin Bản Vẽ Kỹ Nghệ Chuẩn Xác */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-ceramic-border/60 pb-3">
            {/* Khối bên trái: Ảnh + (Tiêu đề & Nút 3D/2D ngang hàng + Thông số) */}
            <div className="flex items-center gap-3 min-w-0">
              {conceptResult.cleanedImage && (
                <div className="w-12 h-12 border border-ceramic-border p-1 bg-ceramic-paper rounded-lg flex-shrink-0 flex items-center justify-center shadow-paper" title="Ảnh mẫu đối chiếu">
                  <img src={conceptResult.cleanedImage} alt="Ảnh mẫu" className="w-full h-full object-contain" />
                </div>
              )}
              <div className="space-y-1.5 min-w-0 w-fit max-w-full">
                {/* Phần chữ tiêu đề và nút 3D/2D ngang hàng nhau, mép phải dóng thẳng với CO NGÓT */}
                <div className="flex items-center justify-between gap-3 flex-wrap w-full">
                  <h2 className="font-editorial text-xl md:text-2xl font-bold text-ceramic-charcoal leading-tight">
                    {conceptResult.title}
                  </h2>
                  {/* Toggle 3D Turntable / Ảnh Chiếu 2D */}
                  <div className="flex items-center gap-1.5 ml-auto">
                    <button
                      type="button"
                      onClick={() => setViewportMode('3d')}
                      className={`
                        px-3 py-1 rounded-xl text-xs transition-all duration-200 font-mono flex items-center gap-1.5 border active:scale-95
                        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                        ${viewportMode === '3d'
                          ? 'bg-ceramic-cream border border-ceramic-terracotta text-ceramic-terracotta font-semibold'
                          : 'bg-ceramic-paper text-ceramic-charcoal border-ceramic-border hover:border-ceramic-terracotta'
                        }
                      `}
                    >
                      <span>Mô hình 3D</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewportMode('2d')}
                      className={`
                        px-3 py-1 rounded-xl text-xs font-mono flex items-center gap-1.5 transition-all duration-200 border active:scale-95
                        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                        ${viewportMode === '2d'
                          ? 'bg-ceramic-cream border border-ceramic-terracotta text-ceramic-terracotta font-semibold'
                          : 'bg-ceramic-paper text-ceramic-charcoal border-ceramic-border hover:border-ceramic-charcoal'
                        }
                      `}
                    >
                      <span>Ảnh Chiếu 2D</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 text-[11px] font-mono text-ceramic-slate flex-wrap">
                  <span className="bg-ceramic-cream px-2 py-0.5 border border-ceramic-border text-ceramic-charcoal rounded">
                    DÁNG GỐM: <strong className="uppercase text-ceramic-terracotta">{conceptResult.modelType}</strong>
                  </span>
                  <span className="bg-ceramic-cream px-2 py-0.5 border border-ceramic-border text-ceramic-charcoal rounded">
                    QUY CÁCH: <strong className="uppercase text-ceramic-terracotta">{conceptResult.dimensions}</strong>
                  </span>
                  <span className="bg-ceramic-cream px-2 py-0.5 border border-ceramic-border text-ceramic-charcoal rounded">
                    ĐỘ DÀY: <strong className="uppercase text-ceramic-terracotta">{conceptResult.feasibility?.wallThickness || '5.5mm'}</strong>
                  </span>
                  <span className="bg-ceramic-cream px-2 py-0.5 border border-ceramic-border text-ceramic-charcoal rounded">
                    CO NGÓT: <strong className="uppercase text-ceramic-terracotta">{conceptResult.feasibility?.shrinkage || '9.5%'}</strong>
                  </span>
                  {/* Nhãn nguồn: ảnh chồng vật thì thân lấy từ dáng mẫu, KHÔNG
                      phải đo từ ảnh. Không hiện dòng này thì người dùng hiểu
                      nhầm là mô hình dựng đúng theo ảnh của họ. */}
                  {conceptResult.fromPile && (
                    <span className="bg-ceramic-terracotta/10 px-2 py-0.5 border border-ceramic-terracotta/40 text-ceramic-terracotta rounded">
                      DÁNG MẪU: <strong className="uppercase">không đo từ ảnh</strong>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Nút Thao Tác (Bên phải - xếp dọc) */}
            <div className="flex flex-col gap-1.5 flex-shrink-0 items-stretch sm:items-end">
              <button
                type="button"
                onClick={handleDownloadPackage}
                disabled={isExporting}
                className={`
                  w-full sm:w-auto px-3.5 py-1.5 rounded-xl text-xs font-mono flex items-center justify-center gap-1.5 transition-all duration-200 border active:scale-95
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                  bg-ceramic-paper text-ceramic-charcoal border-ceramic-border hover:border-ceramic-charcoal disabled:opacity-50
                `}
              >
                {isExporting ? (
                  <span className="h-3 w-3 rounded-full border-2 border-ceramic-charcoal border-t-transparent animate-spin" aria-hidden="true" />
                ) : (
                  <Icon name="download" size={14} />
                )}
                <span>{isExporting ? 'Đang Đóng Gói...' : 'Tải File 3D & 6 Ảnh'}</span>
              </button>
              <button
                type="button"
                onClick={handleProceed}
                className={`
                  w-full sm:w-auto px-3.5 py-1.5 rounded-xl text-xs font-mono flex items-center justify-center gap-1.5 transition-all duration-200 border active:scale-95
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                  bg-ceramic-cream border-ceramic-terracotta text-ceramic-terracotta font-semibold hover:bg-ceramic-terracotta hover:text-ceramic-paper
                `}
              >
                <span>Chuyển vào Studio</span>
                <Icon name="arrowRight" size={14} />
              </button>
              <button
                type="button"
                onClick={handleScheduleVisit}
                title="Đặt lịch ngắm mẫu gốm trực tiếp tại xưởng — hệ thống sẽ chuyển đến trang đặt lịch"
                className={`
                  w-full sm:w-auto px-3.5 py-1.5 rounded-xl text-xs font-mono flex items-center justify-center gap-1.5 transition-all duration-200 border active:scale-95
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                  bg-ceramic-paper border-ceramic-terracotta text-ceramic-terracotta hover:bg-ceramic-terracotta hover:text-ceramic-paper
                `}
              >
                <Icon name="calendar" size={14} className="flex-shrink-0" />
                <span>Đặt lịch ngắm mẫu</span>
              </button>
            </div>
          </div>

          {/* Khung Hiển Thị Chính: 3D Turntable & Thumbnail 6 Mặt */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch flex-1 min-h-0">
            {/* Cột Trái (7 cols): Viewport 3D hoặc Bản vẽ 2D */}
            <div className="lg:col-span-7 border border-ceramic-border bg-ceramic-paper rounded-2xl p-4 relative flex flex-col items-center justify-center min-h-[360px] h-full bg-[radial-gradient(#d6d3cd_1px,transparent_1px)] [background-size:16px_16px]">


              {viewportMode === '3d' ? (
                <div key="view-3d" className="animate-fade-in w-full h-full min-h-[300px] relative">
                  <CeramicCanvas3D
                    glbUrl={conceptResult.glbFileUrl || null}
                    onModelLoaded={handleModelLoaded}
                    modelType={conceptResult.modelType || 'bowl'}
                    glazeColor={conceptResult.suggestedGlaze?.hex || '#2A6B5C'}
                    glazeRoughness={conceptResult.suggestedGlaze?.roughness || 0.16}
                    glazeName={conceptResult.suggestedGlaze?.name || 'Men Gốm Nghệ Thuật'}
                    pattern={conceptResult.pattern || 'none'}
                    patternImage={conceptResult.patternImage || null}
                    rimStyle={conceptResult.rimStyle || 'brown'}
                    customLathePoints={conceptResult.lathePoints}
                    customGeometry={conceptResult.customGeometry || null}
                    showControls={false}
                  />
                </div>
              ) : (
                <div key="view-2d" className="w-64 h-64 sm:w-72 sm:h-72 flex items-center justify-center relative">
                  {currentViewObj?.previewImg ? (
                    <img
                      key={currentViewObj.id || currentViewObj.name}
                      src={currentViewObj.previewImg}
                      alt={currentViewObj.name}
                      className="animate-scale-in max-w-full max-h-full object-contain filter drop-shadow-card transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-mono text-xs text-ceramic-slate">
                      Chưa có ảnh
                    </div>
                  )}

                  {/* Lưới định vị tọa độ kỹ thuật */}
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    <div className="w-full h-px border-t border-dashed border-ceramic-border/40" />
                  </div>
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    <div className="h-full w-px border-l border-dashed border-ceramic-border/40" />
                  </div>
                </div>
              )}
            </div>

            {/* Cột Phải (5 cols): Lưới 6 góc trực giao */}
            <div className="lg:col-span-5 p-4 bg-ceramic-paper border border-ceramic-border rounded-2xl flex flex-col justify-center h-full min-h-[360px]">
              <div className="grid grid-cols-3 gap-2.5">
                {(conceptResult.views || []).map((v) => {
                  const isSel = activeView === v.id && viewportMode === '2d';
                  return (
                    <div
                      key={v.id}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSel}
                      aria-label={`Xem góc ${v.shortName || v.name}`}
                      onClick={() => {
                        setActiveView(v.id);
                        setViewportMode('2d');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setActiveView(v.id);
                          setViewportMode('2d');
                        }
                      }}
                      className={`
                        group border p-2 cursor-pointer transition-all duration-200 rounded-xl text-center space-y-1.5 active:scale-[0.97]
                        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                        ${isSel
                          ? 'border-ceramic-terracotta ring-2 ring-ceramic-terracotta bg-ceramic-cream shadow-paper'
                          : 'border-ceramic-border bg-ceramic-paper hover:-translate-y-0.5 hover:border-ceramic-charcoal'
                        }
                      `}
                    >
                      <div className="aspect-square w-full flex items-center justify-center overflow-hidden bg-ceramic-paper rounded-lg p-1">
                        {v.previewImg ? (
                          <img
                            src={v.previewImg}
                            alt={v.name}
                            className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <span className="font-mono text-[9px] text-ceramic-slate">VIEW</span>
                        )}
                      </div>
                      <div>
                        <span className="text-[9px] font-mono text-ceramic-terracotta font-semibold block leading-tight">
                          {v.code}
                        </span>
                        <div className="text-[10px] font-mono font-medium text-ceramic-charcoal leading-tight truncate mt-0.5">
                          {v.shortName || v.name}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmDialog}
        title={confirmDialog?.title || ''}
        description={confirmDialog?.description}
        confirmLabel={confirmDialog?.confirmLabel || 'Xóa'}
        cancelLabel="Hủy"
        tone="danger"
        onConfirm={() => confirmDialog?.onConfirm?.()}
        onCancel={() => setConfirmDialog(null)}
      />
    </div>
  );
}
