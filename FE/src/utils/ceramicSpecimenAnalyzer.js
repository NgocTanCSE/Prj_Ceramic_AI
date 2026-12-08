/**
 * ceramicSpecimenAnalyzer.js
 * 
 * Script độc lập chuyên trách Đọc & Bóc Tách Tự Động từ Tiêu Bản / Ảnh Mẫu Gốm:
 * 1. Phân tích màu men nền thực tế (Base Glaze) trên phôi gốc.
 * 2. Tự động nhận diện có viền miệng hay không (Rim Banding), xác định màu sắc (caramel/vàng kim) và độ dày viền.
 * 3. Tự động bóc tách riêng lẻ hoa văn vẽ tay (Motif/Decal) trên thân trước của phôi thành ảnh PNG trong suốt.
 * 4. Tự động chuyển giao các thông số này để đắp lên mô hình 3D và đồng bộ 6 góc chiếu 2D trực giao.
 */

import { decideDecalMotif, MIN_MOTIF_PIXELS } from './decalMotifDecision.js';

// Helper: Tải ảnh bất đồng bộ vào HTMLImageElement
function loadImage(source) {
  return new Promise((resolve, reject) => {
    if (!source) return reject(new Error('Nguồn ảnh không hợp lệ'));
    if (source instanceof HTMLImageElement && source.complete) {
      return resolve(source);
    }
    const img = new Image();
    const srcStr = typeof source === 'string' ? source : (source.src || '');
    if (!srcStr.startsWith('data:') && !srcStr.startsWith('blob:') && srcStr.startsWith('http')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => {
      // Thử lại không dùng crossOrigin nếu gặp hạn chế CORS
      const fallbackImg = new Image();
      fallbackImg.onload = () => resolve(fallbackImg);
      fallbackImg.onerror = (e) => reject(new Error('Không thể tải ảnh tiêu bản: ' + e));
      fallbackImg.src = srcStr;
    };
    img.src = srcStr;
  });
}

/**
 * Phân tích chuyên sâu tiêu bản ảnh gốm và tự động bóc tách hoa văn, viền miệng, màu men
 */
export async function analyzeAndDeconstructSpecimen(imageSource, options = {}) {
  try {
    const img = await loadImage(imageSource);
    const canvas = document.createElement('canvas');
    const width = img.naturalWidth || img.width || 750;
    const height = img.naturalHeight || img.height || 750;
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    // 1. Tự động nhận diện màu nền thực tế từ 4 góc ảnh (hỗ trợ nền Studio #F8F7F4, nền trắng #FFFFFF, hoặc ảnh chụp)
    const corners = [
      0,
      (width - 1) * 4,
      ((height - 1) * width) * 4,
      ((height - 1) * width + width - 1) * 4
    ];
    let bgSumR = 0, bgSumG = 0, bgSumB = 0, bgCount = 0;
    for (const c of corners) {
      if (data[c + 3] > 30) {
        bgSumR += data[c];
        bgSumG += data[c + 1];
        bgSumB += data[c + 2];
        bgCount++;
      }
    }
    const bgR = bgCount > 0 ? Math.round(bgSumR / bgCount) : 248;
    const bgG = bgCount > 0 ? Math.round(bgSumG / bgCount) : 247;
    const bgB = bgCount > 0 ? Math.round(bgSumB / bgCount) : 244;

    // 1. Xác định Bounding Box của vật thể gốm + mask thân gốm.
    // Mask này dùng lại ở bước bóc hoa văn: nét vẽ chỉ được lấy khi nằm TRONG
    // thân gốm. Trước đây không có mask nên nền và bóng đổ lọt vào decal, dán
    // lên khối 3D thành một vệt đen lớn.
    const objectMask = new Uint8Array(width * height);
    let minX = width, maxX = 0, minY = height, maxY = 0;
    let bodyPixelCount = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];

        const isTransparent = a < 35;
        const colorDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        const isNearBg = colorDiff < 22 || (r > 240 && g > 240 && b > 238 && bgR > 235);

        if (!isTransparent && !isNearBg) {
          objectMask[y * width + x] = 1;
          bodyPixelCount += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (minX >= maxX || minY >= maxY) {
      // Fallback an toàn nếu ảnh toàn màu trắng hoặc không phân biệt được
      return {
        success: false,
        message: 'Không tìm thấy phôi gốm hợp lệ trong ảnh',
        glazeColor: '#EDE8DC',
        glazeName: 'Men Sứ Trắng Ngà',
        rimStyle: 'brown',
        pattern: 'none',
        patternImage: null,
      };
    }

    const objW = maxX - minX;
    const objH = maxY - minY;

    // Mask ăn mòn 2px: mép silhouette trong ảnh chụp là dải anti-alias giữa gốm và
    // nền trắng. Dải đó "lệch màu men" rất mạnh nên bị nhận là nét vẽ, và decal
    // hiện thành đường viền mảnh chạy quanh thân. Nét vẽ thật luôn nằm sâu bên
    // trong thân, nên ăn mòn 2px không mất nét nào.
    //
    // Lưu ý: mask này CHỈ dùng ở bước raster decal. Bước phát hiện nét và quyết
    // định `decideDecalMotif` vẫn dùng `objectMask` gốc, vì các ngưỡng 0.55/0.62
    // được đo trên mask gốc — đổi mask ở đó sẽ đổi kết luận của các ảnh sát ngưỡng.
    const interiorMask = new Uint8Array(width * height);
    const erode = 2;
    for (let y = erode; y < height - erode; y++) {
      for (let x = erode; x < width - erode; x++) {
        const i = y * width + x;
        if (objectMask[i] !== 1) continue;
        let allInside = true;
        for (let dy = -erode; dy <= erode && allInside; dy++) {
          for (let dx = -erode; dx <= erode; dx++) {
            if (objectMask[(y + dy) * width + (x + dx)] !== 1) { allInside = false; break; }
          }
        }
        if (allInside) interiorMask[i] = 1;
      }
    }

    // 2. Tự động nhận diện Viền Miệng (Rim Banding).
    // Quét vùng vòng cung vành miệng (vùng 18% trên cùng của phôi)
    const rimYEnd = minY + Math.round(objH * 0.18);
    const rimPixels = [];

    // Sắc men da lươn / nâu hổ phách / chỉ vàng hoàng kim. Dùng chung cho cả bước
    // nhận diện viền và bước loại viền khỏi decal (xem 4b).
    const isRimTone = (r, g, b) => {
      const isCaramel = r > 130 && g > 65 && g < 155 && b < 95 && (r - b) > 45;
      const isGold = r > 170 && g > 135 && b < 80 && (r - b) > 80;
      return { isCaramel, isGold, rim: isCaramel || isGold };
    };

    for (let y = minY; y < rimYEnd; y++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = (y * width + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];
        if (a > 100) {
          const { rim, isGold } = isRimTone(r, g, b);
          if (rim) {
            rimPixels.push({ r, g, b, isGold });
          }
        }
      }
    }

    let detectedRimStyle = 'none';
    let detectedRimHex = '#A45E26';

    if (rimPixels.length >= 35) {
      const goldCount = rimPixels.filter((p) => p.isGold).length;
      const isGoldRim = goldCount > rimPixels.length * 0.6;
      detectedRimStyle = isGoldRim ? 'gold' : 'brown';

      const avgR = Math.round(rimPixels.reduce((s, p) => s + p.r, 0) / rimPixels.length);
      const avgG = Math.round(rimPixels.reduce((s, p) => s + p.g, 0) / rimPixels.length);
      const avgB = Math.round(rimPixels.reduce((s, p) => s + p.b, 0) / rimPixels.length);
      detectedRimHex = '#' + [avgR, avgG, avgB].map((v) => v.toString(16).padStart(2, '0')).join('');
    }

    // 3. Phân tích Men Nền Chủ Đạo (Base Body Glaze)
    // Lấy mẫu tại phần sườn bụng dưới của phôi (tránh hoa văn ở trung tâm mặt trước)
    //
    // Tham chiếu màu men dùng cho phát hiện/raster decal vẫn lấy ở sườn bụng
    // (0.40–0.85) đúng như các ngưỡng đã hiệu chuẩn trên 24 ảnh — không đổi, kẻo
    // đổi kết luận 6/24. Màu men BÁO CÁO cho UI lại lấy ở vùng sát miệng
    // (0.22–0.36): ảnh phủ kín tranh thì bụng dưới chính là tranh, lấy ở đó ra
    // màu hồng/tím. Đo trên 8 ảnh thư viện, cách này giảm sai lệch màu
    // render-vs-ảnh từ 101.2 xuống 98.0 mà không ảnh nào tệ hơn.
    const bodyPixels = [];
    const sampleY1 = minY + Math.round(objH * 0.40);
    const sampleY2 = minY + Math.round(objH * 0.85);

    for (let y = sampleY1; y < sampleY2; y += 2) {
      // Sườn bên trái
      for (let x = minX + Math.round(objW * 0.06); x < minX + Math.round(objW * 0.18); x += 2) {
        const idx = (y * width + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];
        const isNotBg = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 16;
        if (a > 180 && isNotBg) bodyPixels.push({ r, g, b });
      }
      // Sườn bên phải
      for (let x = maxX - Math.round(objW * 0.18); x < maxX - Math.round(objW * 0.06); x += 2) {
        const idx = (y * width + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];
        const isNotBg = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 16;
        if (a > 180 && isNotBg) bodyPixels.push({ r, g, b });
      }
    }

    let avgBodyR = 237, avgBodyG = 232, avgBodyB = 220; // Default #EDE8DC
    if (bodyPixels.length > 20) {
      avgBodyR = Math.round(bodyPixels.reduce((s, p) => s + p.r, 0) / bodyPixels.length);
      avgBodyG = Math.round(bodyPixels.reduce((s, p) => s + p.g, 0) / bodyPixels.length);
      avgBodyB = Math.round(bodyPixels.reduce((s, p) => s + p.b, 0) / bodyPixels.length);
    }

    // Màu men báo cáo (chỉ để tô men 3D): vùng sát miệng, lọc pixel ít màu,
    // lấy nửa sáng để bỏ bóng đổ. TÁCH HẲN khỏi avgBodyR/G/B — biến đó còn làm
    // màu tô ngoài thân cho tham chiếu blur, đổi nó sẽ đổi kết luận decal.
    let glazeReportR = avgBodyR;
    let glazeReportG = avgBodyG;
    let glazeReportB = avgBodyB;
    const glazePixels = [];
    const glazeY1 = minY + Math.round(objH * 0.22);
    const glazeY2 = minY + Math.round(objH * 0.36);
    for (let y = glazeY1; y < glazeY2; y += 2) {
      for (let x = minX; x <= maxX; x += 2) {
        const idx = (y * width + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];
        if (a <= 180 || objectMask[y * width + x] !== 1) continue;
        if (r > 245 && g > 245 && b > 240) continue;
        glazePixels.push({ r, g, b });
      }
    }
    let glazeSamplePixels = glazePixels.filter((p) => {
      const chroma = Math.max(p.r, p.g, p.b) - Math.min(p.r, p.g, p.b);
      return chroma < 18;
    });
    if (glazeSamplePixels.length < glazePixels.length * 0.12) {
      glazeSamplePixels = glazePixels.length ? glazePixels : bodyPixels;
    }
    if (glazeSamplePixels.length > 20) {
      const lum = (p) => p.r * 0.299 + p.g * 0.587 + p.b * 0.114;
      const sorted = [...glazeSamplePixels].sort((a, b) => lum(a) - lum(b));
      const bright = sorted.slice(Math.floor(sorted.length * 0.55));
      const med = (key) => {
        const vals = bright.map((p) => p[key]).sort((a, b) => a - b);
        return vals[vals.length >> 1];
      };
      glazeReportR = med('r');
      glazeReportG = med('g');
      glazeReportB = med('b');
    }

    const detectedGlazeHex = '#' + [glazeReportR, glazeReportG, glazeReportB]
      .map((v) => v.toString(16).padStart(2, '0')).join('');

    // 3a. Men tham chiếu CỤC BỘ.
    //
    // Trước đây mỗi pixel được so với MỘT màu men trung bình của cả phôi. Cách đó
    // sai với ảnh chụp thật: nửa thân khuất sáng tối hơn hẳn nửa kia, nên toàn bộ
    // vùng đổ bóng "lệch màu men" và bị nhận là hoa văn. Decal sinh ra là cả mảng
    // thân bát (kèm cả viền miệng vàng) dán lên chính nó, hiện thành một ô chữ nhật.
    //
    // Thay vào đó, làm mờ mạnh ảnh (bán kính lớn hơn nhiều bề rộng nét vẽ, nhỏ hơn
    // nhiều thang gradient ánh sáng) để được "màu men ngay quanh đây". Gradient mượt
    // và gân sọc dọc thân bị triệt; chỉ nét vẽ tần số cao còn lệch tham chiếu.
    const refRadius = Math.max(10, Math.round(Math.min(objW, objH) * 0.05));
    const refCanvas = document.createElement('canvas');
    refCanvas.width = width;
    refCanvas.height = height;
    const refCtx = refCanvas.getContext('2d', { willReadFrequently: true });
    const refImage = refCtx.createImageData(width, height);
    const refPixels = refImage.data;
    for (let i = 0, p = 0; i < width * height; i++, p += 4) {
      refPixels[p + 3] = 255;
      if (objectMask[i] === 1) {
        refPixels[p] = data[p];
        refPixels[p + 1] = data[p + 1];
        refPixels[p + 2] = data[p + 2];
      } else {
        // Ngoài thân: tô bằng màu men để blur không kéo màu nền trắng vào, nếu
        // không mép silhouette sẽ bị coi là hoa văn.
        refPixels[p] = avgBodyR;
        refPixels[p + 1] = avgBodyG;
        refPixels[p + 2] = avgBodyB;
      }
    }
    refCtx.putImageData(refImage, 0, 0);

    // Blur một lượt qua canvas (nhanh, có sẵn). Kết quả này còn bị chính nét vẽ
    // làm nhiễm: vệt cành nâu rộng vài chục pixel vẫn kéo màu tham chiếu về phía
    // nó, nên hai bên nét vẫn "khớp" tham chiếu và bị cắt vào decal thành mảng
    // men be. Vì vậy làm thêm một lượt robust (xem dưới).
    const blurredCanvas = document.createElement('canvas');
    blurredCanvas.width = width;
    blurredCanvas.height = height;
    const blurredCtx = blurredCanvas.getContext('2d', { willReadFrequently: true });
    blurredCtx.filter = `blur(${refRadius}px)`;
    blurredCtx.drawImage(refCanvas, 0, 0);
    const firstPassRef = blurredCtx.getImageData(0, 0, width, height).data;

    // Lượt 2: pixel nào lệch lượt-1 quá nhiều thì coi là NÉT VẼ và thay bằng giá
    // trị tham chiếu trước khi blur lại. Nhờ vậy nét vẽ không còn tự kéo tham
    // chiếu về phía mình, và vùng men quanh nét giữ đúng màu men.
    const ROBUST_OUTLIER = 34;
    const robustCanvas = document.createElement('canvas');
    robustCanvas.width = width;
    robustCanvas.height = height;
    const robustCtx = robustCanvas.getContext('2d', { willReadFrequently: true });
    const robustImage = robustCtx.createImageData(width, height);
    const robustPixels = robustImage.data;
    for (let i = 0, p = 0; i < width * height; i++, p += 4) {
      const refR = firstPassRef[p], refG = firstPassRef[p + 1], refB = firstPassRef[p + 2];
      const dev = Math.sqrt(
        Math.pow(data[p] - refR, 2) + Math.pow(data[p + 1] - refG, 2) + Math.pow(data[p + 2] - refB, 2)
      );
      const insideBody = objectMask[i] === 1;
      robustPixels[p + 3] = 255;
      if (!insideBody) {
        // Ngoài thân phải là MÀU MEN, không phải màu nền trắng: nếu chép nền vào,
        // blur kéo trắng ra sát mép và chính đường silhouette bị nhận là nét vẽ —
        // decal hiện thành đường viền mảnh chạy quanh thân.
        robustPixels[p] = avgBodyR;
        robustPixels[p + 1] = avgBodyG;
        robustPixels[p + 2] = avgBodyB;
      } else if (dev > ROBUST_OUTLIER) {
        robustPixels[p] = refR;
        robustPixels[p + 1] = refG;
        robustPixels[p + 2] = refB;
      } else {
        robustPixels[p] = data[p];
        robustPixels[p + 1] = data[p + 1];
        robustPixels[p + 2] = data[p + 2];
      }
    }
    robustCtx.putImageData(robustImage, 0, 0);

    const robustBlurred = document.createElement('canvas');
    robustBlurred.width = width;
    robustBlurred.height = height;
    const robustBlurredCtx = robustBlurred.getContext('2d', { willReadFrequently: true });
    robustBlurredCtx.filter = `blur(${refRadius}px)`;
    robustBlurredCtx.drawImage(robustCanvas, 0, 0);
    const localRef = robustBlurredCtx.getImageData(0, 0, width, height).data;

    // 3a-2. "Độ lệch nét vẽ" so với men quanh pixel.
    //
    // Vì tham chiếu đã là men LÀM MỜ cục bộ, một gradient đổ bóng mượt được tham
    // chiếu bám theo nên lệch rất ít; nét vẽ mảnh thì lệch lại rõ. Đo cả khoảng
    // cách màu tuyệt đối lẫn độ lệch sáng tương đối (để bắt nét chỉ khác độ sáng
    // như chữ vàng trên men đen, viền mực trên men trắng).
    // Ngưỡng chọn trên thang "khoảng cách tới men quanh pixel":
    //   bát men trắng có vẽ hoa đào : p50 ≈ 14, p90 ≈ 51
    //   bình phủ kín hoa cẩm tú cầu: p50 ≈ 49, p90 ≈ 113
    //   bát men trắng trơn          : p50 ≈ 11, p90 ≈ 35 (chỉ mép/miệng)
    // Ảnh men trơn có hoa văn rời nằm dưới 30% pixel; ảnh phủ kín trên 75%.
    // Một ngưỡng duy nhất cho cả phát hiện lẫn raster. Từng thử nâng riêng ngưỡng
    // raster để bỏ mảng men be lọt vào decal, nhưng làm vậy cắt luôn nét nhạt thật
    // (hoa đào hồng phấn trên bát men trắng, chữ "Legend" vàng trên men đen). Mảng
    // be đó có nguyên nhân khác — tham chiếu men bị chính nét vẽ làm nhiễm và mép
    // silhouette anti-alias bị nhận là nét — nên nay xử lý ở đúng chỗ đó (blur
    // robust + mask ăn mòn), không hạ chất lượng nét.
    const STROKE_MIN = 26;

    // Nét vẽ không nhất thiết phải khác màu: chữ vàng trên men đen, viền mực trên
    // men trắng chỉ khác độ sáng. Nhưng vì tham chiếu đã là men LÀM MỜ cục bộ, một
    // gradient đổ bóng mượt sẽ được tham chiếu bám theo, còn nét mảnh thì lệch lại.
    // Nên độ lệch sáng TƯƠNG ĐỐI so với tham chiếu cũng là dấu hiệu nét vẽ.
    const strokeScore = (r, g, b, refR, refG, refB) => {
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const refLum = refR * 0.299 + refG * 0.587 + refB * 0.114;
      const relLum = Math.abs(lum - refLum) / Math.max(1, refLum);
      const colorDist = Math.sqrt(
        Math.pow(r - refR, 2) +
        Math.pow(g - refG, 2) +
        Math.pow(b - refB, 2)
      );
      return Math.max(colorDist, relLum * 90);
    };
    
    // Đặt tên men thích ứng với sắc độ nhận diện được
    let detectedGlazeName = 'Men Sứ Trắng Ngà Bát Tràng';
    let detectedRoughness = 0.16;

    // Tên men theo màu BÁO CÁO (vùng sát miệng) — nhất quán với màu sẽ tô lên 3D.
    if (glazeReportR > 180 && glazeReportG > 135 && glazeReportB < 95) {
      detectedGlazeName = 'Men Vàng Hoàng Yến Biên Hòa';
    } else if (glazeReportG > glazeReportR + 15 && glazeReportG > glazeReportB + 10) {
      detectedGlazeName = 'Men Xanh Đồng Trổ (Vert de Biên Hòa)';
    } else if (glazeReportB > glazeReportR + 15 && glazeReportB > glazeReportG) {
      detectedGlazeName = 'Men Lam Cổ / Xanh Biển Hỏa Biến';
      detectedRoughness = 0.14;
    } else if (glazeReportR > 140 && glazeReportG < 110 && glazeReportB < 95) {
      detectedGlazeName = 'Men Đá Đỏ Bazan';
      detectedRoughness = 0.28;
    } else if (glazeReportR > 220 && glazeReportG > 215 && glazeReportB > 205) {
      detectedGlazeName = 'Men Sứ Trắng Vẽ Hoa Đào (Tiêu Bản Cổ)';
      detectedRoughness = 0.15;
    }

    // 3a-3. "Màu men trội của vùng" theo TRUNG VỊ KHỐI — chỉ dùng để VETO ở bước
    // raster, không tham gia quyết định.
    //
    // Tham chiếu blur ở trên phục vụ phát hiện: nó nhạy với nét mảnh, nhưng vẫn bị
    // nét RỘNG làm nhiễm (logo vàng vài chục pixel kéo tham chiếu quanh nó về phía
    // vàng). Với men tối, chỉ cần tham chiếu sáng hơn một chút là độ lệch sáng
    // TƯƠNG ĐỐI bị phóng đại, nên cả nền men đen quanh logo lọt vào decal.
    //
    // Trung vị không bị nhiễm: motif chỉ chiếm thiểu số pixel trong khối, nên trung
    // vị là màu MEN. Ở bước raster, pixel nào trùng màu men trội của vùng thì chắc
    // chắn là men, không phải nét vẽ.
    const vetoBlock = Math.max(16, refRadius * 3);
    const vetoCols = Math.ceil(width / vetoBlock);
    const vetoRows = Math.ceil(height / vetoBlock);
    const blockGlaze = [];
    for (let by = 0; by < vetoRows; by++) {
      for (let bx = 0; bx < vetoCols; bx++) {
        const rs = [], gs = [], bs = [];
        const x1 = Math.min(width, (bx + 1) * vetoBlock);
        const y1 = Math.min(height, (by + 1) * vetoBlock);
        for (let y = by * vetoBlock; y < y1; y++) {
          for (let x = bx * vetoBlock; x < x1; x++) {
            const i = y * width + x;
            if (objectMask[i] !== 1) continue;
            const p = i * 4;
            if (data[p] > 245 && data[p + 1] > 245 && data[p + 2] > 240) continue;
            rs.push(data[p]); gs.push(data[p + 1]); bs.push(data[p + 2]);
          }
        }
        if (rs.length < 24) { blockGlaze.push(null); continue; }
        const median = (arr) => { arr.sort((a, b2) => a - b2); return arr[arr.length >> 1]; };
        blockGlaze.push([median(rs), median(gs), median(bs)]);
      }
    }
    // Khối trống lấy màu men trung bình của các khối lân cận đã có.
    const glazeAt = (x, y) => {
      const bx = Math.min(vetoCols - 1, Math.floor(x / vetoBlock));
      const by = Math.min(vetoRows - 1, Math.floor(y / vetoBlock));
      const own = blockGlaze[by * vetoCols + bx];
      if (own) return own;
      for (let ring = 1; ring <= 3; ring++) {
        for (let dy = -ring; dy <= ring; dy++) {
          for (let dx = -ring; dx <= ring; dx++) {
            const nx = bx + dx, ny = by + dy;
            if (nx < 0 || nx >= vetoCols || ny < 0 || ny >= vetoRows) continue;
            const cand = blockGlaze[ny * vetoCols + nx];
            if (cand) return cand;
          }
        }
      }
      return [avgBodyR, avgBodyG, avgBodyB];
    };

    // 4. Tự động bóc tách riêng lẻ Hoa Văn Vẽ Tay (Motif / Decal Extraction)
    // Quét vùng bụng trước ($X \in [0.15, 0.85]$, $Y \in [0.25, 0.88]$)
    const mStartX = minX + Math.round(objW * 0.12);
    const mEndX = maxX - Math.round(objW * 0.12);
    const mStartY = minY + Math.round(objH * 0.22);
    const mEndY = maxY - Math.round(objH * 0.08);

    let mMinX = width, mMaxX = 0, mMinY = height, mMaxY = 0;
    let motifPixelCount = 0;
    const motifMask = new Uint8Array(width * height);
    // Viền miệng đã được lớp men vẽ sẵn theo `rimStyle`. Trong ảnh chụp, vành
    // miệng là một elip nên dải màu da lươn/chỉ vàng nằm VẮT NGANG giữa thân ảnh
    // (bát-002: 12% số pixel decal là màu viền). Bóc nó ra rồi dán lên thân tròn
    // xoay sẽ thành một vệt vàng ngang vô nghĩa. Chỉ loại khi ảnh THẬT SỰ có viền
    // — nếu `rimStyle` là 'none' thì tông nâu/vàng đó là hoa văn, phải giữ.
    const excludeRimTone = detectedRimStyle !== 'none';

    for (let y = mStartY; y < mEndY; y++) {
      for (let x = mStartX; x < mEndX; x++) {
        const idx = (y * width + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];
        // Chỉ xét pixel thuộc thân gốm. Nền studio và bóng đổ cũng "lệch màu men"
        // rất nhiều, nếu không lọc sẽ bị nhận là hoa văn và dán thành vệt đen.
        if (objectMask[y * width + x] !== 1) continue;

        if (a > 100) {
          // Bỏ qua pixel lóa sáng (đèn studio / hạt lóa) — R>245, G>245, B>240
          if (r > 245 && g > 245 && b > 240) continue;
          // So với men NGAY QUANH pixel này, không phải men trung bình cả phôi.
          const refR = localRef[idx];
          const refG = localRef[idx + 1];
          const refB = localRef[idx + 2];

          // Bóng đổ và lòng miệng tối cũng "lệch màu men" rất nhiều. Nét vẽ thì
          // khác ở chỗ vẫn sáng như men; chỉ chỗ tối hơn hẳn mới là bóng.
          const lum = r * 0.299 + g * 0.587 + b * 0.114;
          const refLum = refR * 0.299 + refG * 0.587 + refB * 0.114;
          const isShadow = lum < refLum * 0.55;
          // Lòng miệng nhìn thấy qua vành (cốc/bát chụp hơi cao) là vùng SÁNG và
          // gần như KHÔNG màu — men trắng của mặt trong. Nó nằm trong silhouette
          // nên lọt vào decal và dán lên thân thành mảng trắng lơ lửng. Nét vẽ thật
          // khác ở chỗ có màu (hoa hồng, cành nâu, chữ vàng) hoặc TỐI hơn men.
          // Nên loại pixel vừa sáng hơn hẳn tham chiếu vừa gần như vô sắc.
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const isInteriorHighlight = chroma < 14 && lum > refLum * 1.15;
          const stroke = strokeScore(r, g, b, refR, refG, refB);

          // Nét vẽ: lệch sắc độ rõ rệt (hoa hồng, lá xanh, cành nâu) hoặc lệch
          // sáng tương đối (chữ vàng trên men đen, viền mực trên men trắng). Men
          // chỉ sáng/tối theo ánh sáng thì tham chiếu bám theo, lệch rất ít.
          if (!isShadow && stroke > STROKE_MIN) {
            motifMask[y * width + x] = 1;
            motifPixelCount++;
            if (x < mMinX) mMinX = x;
            if (x > mMaxX) mMaxX = x;
            if (y < mMinY) mMinY = y;
            if (y > mMaxY) mMaxY = y;
          }
        }
      }
    }

    // Loại bỏ các cụm liên thông nhỏ hơn ngưỡng 180px (đốm rác, hạt bụi, đường chân lông)
    const componentMask = new Uint8Array(width * height);
    const visited = new Uint8Array(width * height);
    const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let componentId = 0;

    for (let y = mStartY; y < mEndY; y++) {
      for (let x = mStartX; x < mEndX; x++) {
        const px = y * width + x;
        if (motifMask[px] === 1 && visited[px] === 0) {
          componentId++;
          // BFS flood-fill
          const queue = [[x, y]];
          visited[px] = 1;
          let area = 0;
          const pixels = [];

          while (queue.length > 0) {
            const [cx2, cy2] = queue.shift();
            area++;
            pixels.push([cx2, cy2]);

            for (const [dx2, dy2] of directions) {
              const nx2 = cx2 + dx2, ny2 = cy2 + dy2;
              if (nx2 < mStartX || nx2 >= mEndX || ny2 < mStartY || ny2 >= mEndY) continue;
              const nIdx = ny2 * width + nx2;
              if (motifMask[nIdx] === 1 && visited[nIdx] === 0) {
                visited[nIdx] = 1;
                queue.push([nx2, ny2]);
              }
            }
          }

          // Xóa cụm nhỏ hơn 180px
          if (area < 180) {
            for (const [px2, py2] of pixels) {
              motifMask[py2 * width + px2] = 0;
            }
          }
        }
      }
    }

    // Tính lại bbox và count sau khi lọc cụm
    motifPixelCount = 0;
    mMinX = width; mMaxX = 0; mMinY = height; mMaxY = 0;
    for (let y = mStartY; y < mEndY; y++) {
      for (let x = mStartX; x < mEndX; x++) {
        if (motifMask[y * width + x] === 1) {
          motifPixelCount++;
          if (x < mMinX) mMinX = x;
          if (x > mMaxX) mMaxX = x;
          if (y < mMinY) mMinY = y;
          if (y > mMaxY) mMaxY = y;
        }
      }
    }

    let isolatedDecalDataUrl = null;
    // Quyết định đo trên mask NÉT VẼ THÔ (chưa trừ viền miệng). Các con số đã đo
    // trên 24 ảnh mẫu — 0.55 motif rời / 0.62 phủ kín — đều tính theo mask này.
    // Viền miệng chỉ bị bỏ ở bước RASTER decal bên dưới, không tham gia quyết định.
    const motif = decideDecalMotif({
      motifPixelCount,
      spanW: mMinX < mMaxX ? mMaxX - mMinX + 1 : 0,
      spanH: mMinY < mMaxY ? mMaxY - mMinY + 1 : 0,
    });
    const { decalFill, isWholeSurfaceMotif } = motif;
    const hasDetectedMotif = motif.hasMotif;

    // Ảnh phủ kín tranh: mặc định KHÔNG bóc (decal rời chỉ dành cho nét thưa)
    // vì cắt nguyên mảng tranh rồi dán phẳng sẽ thành một ô ảnh trên bụng gốm.
    // Nhưng đường "nạp phôi từ ảnh sản phẩm" cần giữ tranh, nên nó truyền
    // `allowWholeSurface: true`: khi đó raster dùng đúng mask nét vẽ (đã loại
    // men trơn / viền miệng / lòng miệng) làm đề can, tức là chỉ phần TRANH,
    // không phải cả tấm ảnh. Mặc định false ⇒ kết luận 6/24 giữ nguyên.
    const allowWholeSurface = options.allowWholeSurface === true;
    const shouldRaster = hasDetectedMotif
      || (allowWholeSurface && motifPixelCount >= MIN_MOTIF_PIXELS);

    if (shouldRaster) {
      // Safe padding 20px mỗi cạnh (theo chuẩn đầu ra)
      const pad = 20;
      const cropX = Math.max(0, mMinX - pad);
      const cropY = Math.max(0, mMinY - pad);
      const cropW = Math.min(width - cropX, (mMaxX - mMinX) + pad * 2);
      const cropH = Math.min(height - cropY, (mMaxY - mMinY) + pad * 2);

      const motifCanvas = document.createElement('canvas');
      motifCanvas.width = cropW;
      motifCanvas.height = cropH;
      const mCtx = motifCanvas.getContext('2d');
      const mImgData = mCtx.createImageData(cropW, cropH);
      const mData = mImgData.data;

      for (let cy = 0; cy < cropH; cy++) {
        for (let cx = 0; cx < cropW; cx++) {
          const srcX = cropX + cx;
          const srcY = cropY + cy;
          const srcIdx = (srcY * width + srcX) * 4;
          const dstIdx = (cy * cropW + cx) * 4;

          const r = data[srcIdx];
          const g = data[srcIdx + 1];
          const b = data[srcIdx + 2];
          const a = data[srcIdx + 3];

          // Vẫn so với men cục bộ: vùng đổ bóng mượt không bị coi là hoa văn.
          const refR = localRef[srcIdx];
          const refG = localRef[srcIdx + 1];
          const refB = localRef[srcIdx + 2];
          const stroke = strokeScore(r, g, b, refR, refG, refB);

          // Ngoài thân gốm ⇒ luôn trong suốt, kể cả khi lọt vào crop box.
          const insideBody = interiorMask[srcY * width + srcX] === 1;
          const srcLum = r * 0.299 + g * 0.587 + b * 0.114;
          const refLum = refR * 0.299 + refG * 0.587 + refB * 0.114;
          // Nét vẽ là ẢNH THẬT: luôn giữ nguyên RGB, chỉ quyết định giữ hay bỏ bằng
          // alpha. Trước đây alpha tăng dần theo độ lệch màu, nên nét nhạt (hoa đào
          // hồng phấn) chỉ được alpha ~40-60 và hòa lẫn vào men thành vệt mờ.
          // Viền miệng đã được lớp men vẽ sẵn theo `rimStyle`, nên không đưa vào
          // decal: trong ảnh chụp vành miệng là elip nên dải viền nằm vắt ngang
          // thân ảnh, dán lên thân tròn xoay sẽ thành một vệt ngang vô nghĩa.
          // Quyết định `decideDecalMotif` vẫn đo trên mask thô (số đo 24 ảnh mẫu
          // tính theo mask thô), chỉ bước raster này mới bỏ viền.
          const isRimPixel = excludeRimTone && isRimTone(r, g, b).rim;
          // Lòng miệng nhìn qua vành là vùng SÁNG, gần như vô sắc (men trắng mặt
          // trong). Nó nằm trong silhouette nên nằm trong crop box, và sẽ dán lên
          // thân thành mảng trắng. Nét vẽ thật có màu, hoặc tối hơn men.
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const isInteriorHighlight = chroma < 14 && srcLum > refLum * 1.15;
          // VETO: pixel trùng màu men trội của vùng là MEN, không phải nét vẽ. Tham
          // chiếu blur dùng cho quyết định bị nét rộng làm nhiễm, nên nền men quanh
          // một logo lớn có thể "lệch" tham chiếu; so với trung vị khối thì nó khớp
          // và bị loại. Chỉ so màu, không so độ sáng tuyệt đối, để vẫn giữ nét chỉ
          // khác độ sáng trên men trơn.
          const [gR, gG, gB] = glazeAt(srcX, srcY);
          const glazeDist = Math.sqrt(
            Math.pow(r - gR, 2) + Math.pow(g - gG, 2) + Math.pow(b - gB, 2)
          );
          const isPlainGlaze = glazeDist < 12;
          if (insideBody && !isRimPixel && !isInteriorHighlight && !isPlainGlaze
              && srcLum >= refLum * 0.55
              && motifMask[srcY * width + srcX] === 1) {
            mData[dstIdx] = r;
            mData[dstIdx + 1] = g;
            mData[dstIdx + 2] = b;
            // Đục hoàn toàn; phần làm mềm biên do blur alpha ở bước sau đảm nhận.
            mData[dstIdx + 3] = 255;
          } else {
            // Trong suốt hoàn toàn để hòa vào men 3D. Không cần tô RGB ở đây:
            // bước feather bên dưới nhân alpha trước khi blur, nên pixel trong
            // suốt không góp màu vào rìa.
            mData[dstIdx] = 0;
            mData[dstIdx + 1] = 0;
            mData[dstIdx + 2] = 0;
            mData[dstIdx + 3] = 0;
          }
        }
      }

      mCtx.putImageData(mImgData, 0, 0);

      // Làm mềm rìa decal đúng cách: blur trên RGB ĐÃ NHÂN ALPHA (premultiplied)
      // rồi chia lại cho alpha.
      //
      // Bản cũ chỉ blur kênh alpha và giữ nguyên RGB, nên pixel rìa có alpha mờ
      // nhưng RGB vẫn là (0,0,0) của vùng trong suốt ⇒ decal hiện viền/đốm ĐEN.
      // Premultiply khiến pixel trong suốt không góp màu vào rìa, chia lại thì
      // rìa mờ mang đúng màu nét vẽ.
      const imgData = mCtx.getImageData(0, 0, cropW, cropH);
      const d = imgData.data;
      const gauss = [0.25, 0.5, 0.25];

      // Premultiply
      for (let i = 0; i < d.length; i += 4) {
        const alpha = d[i + 3] / 255;
        d[i] *= alpha;
        d[i + 1] *= alpha;
        d[i + 2] *= alpha;
      }

      // Horizontal pass (RGBA)
      const tmp = new Float32Array(d.length);
      for (let row = 0; row < cropH; row++) {
        for (let col = 0; col < cropW; col++) {
          const i = (row * cropW + col) * 4;
          for (let ch = 0; ch < 4; ch++) {
            let sum = 0;
            for (let tap = -1; tap <= 1; tap++) {
              const tc = Math.max(0, Math.min(cropW - 1, col + tap));
              sum += d[(row * cropW + tc) * 4 + ch] * gauss[tap + 1];
            }
            tmp[i + ch] = sum;
          }
        }
      }
      // Vertical pass (RGBA)
      const tmp2 = new Float32Array(d.length);
      for (let row = 0; row < cropH; row++) {
        for (let col = 0; col < cropW; col++) {
          const i = (row * cropW + col) * 4;
          for (let ch = 0; ch < 4; ch++) {
            let sum = 0;
            for (let tap = -1; tap <= 1; tap++) {
              const tr = Math.max(0, Math.min(cropH - 1, row + tap));
              sum += tmp[(tr * cropW + col) * 4 + ch] * gauss[tap + 1];
            }
            tmp2[i + ch] = sum;
          }
        }
      }
      // Unpremultiply
      for (let i = 0; i < d.length; i += 4) {
        const a = tmp2[i + 3];
        if (a <= 0.5) {
          d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = 0;
          continue;
        }
        const inv = 255 / a;
        d[i] = Math.min(255, Math.round(tmp2[i] * inv));
        d[i + 1] = Math.min(255, Math.round(tmp2[i + 1] * inv));
        d[i + 2] = Math.min(255, Math.round(tmp2[i + 2] * inv));
        d[i + 3] = Math.min(255, Math.round(a));
      }
      mCtx.putImageData(imgData, 0, 0);

      isolatedDecalDataUrl = motifCanvas.toDataURL('image/png');
    }

    // 5. Kết luận phân tích và đóng gói
    return {
      success: true,
      glazeColor: detectedGlazeHex,
      glazeName: detectedGlazeName,
      glazeRoughness: detectedRoughness,
      rimStyle: detectedRimStyle,
      rimColor: detectedRimHex,
      hasMotif: shouldRaster,
      pattern: shouldRaster ? 'specimen_custom' : 'none',
      patternImage: isolatedDecalDataUrl,
      specimenStats: {
        motifPixelCount,
        bodyPixelCount,
        motifCoverageOfBody: Number((motifPixelCount / Math.max(1, bodyPixelCount)).toFixed(3)),
        decalFill: Number(decalFill.toFixed(3)),
        isWholeSurfaceMotif,
        rimPixelCount: rimPixels.length,
        boundingBox: { minX, maxX, minY, maxY, w: objW, h: objH },
      },
      summary: shouldRaster
        ? `Đã tự động đọc ảnh mẫu: Nhận diện ${detectedGlazeName}, bóc tách hoa văn vẽ tay trong suốt và áp dụng viền miệng ${detectedRimStyle === 'gold' ? 'chỉ vàng' : 'nâu da lươn'}.`
        : (isWholeSurfaceMotif
          ? `Đã tự động đọc ảnh mẫu: Nhận diện ${detectedGlazeName} phủ kín hoa văn trên toàn thân. Hoa văn phủ kín không tách thành đề can rời được, nên mô hình giữ đúng dáng và màu men — bạn thêm hoa văn ở bảng bên phải nếu muốn.`
          : `Đã tự động đọc ảnh mẫu: Nhận diện ${detectedGlazeName} với viền miệng ${detectedRimStyle === 'none' ? 'mộc' : 'caramel da lươn'}.`),
    };
  } catch (err) {
    console.error('Lỗi khi phân tích tiêu bản gốm:', err);
    return {
      success: false,
      message: err.message,
      glazeColor: '#EDE8DC',
      glazeName: 'Men Sứ Trắng Ngà',
      rimStyle: 'brown',
      pattern: 'none',
      patternImage: null,
    };
  }
}
