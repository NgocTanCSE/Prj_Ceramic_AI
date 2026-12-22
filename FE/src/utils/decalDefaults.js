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

/**
 * decalDefaults.js — giá trị mặc định & phép toán dùng chung cho việc căn chỉnh
 * họa văn / chữ khắc trên mô hình 3D (RightSidebar, DesignContext, CeramicCanvas3D).
 */

export const DEFAULT_PATTERN_TRANSFORM = Object.freeze({
  yPercent: 68,
  rotationAngle: 0,
  scale: 1.0,
  rotation: 0,
});

export const DEFAULT_TEXT_TRANSFORM = Object.freeze({
  yPercent: 82,
  rotationAngle: 0,
  fontSize: 44,
  placement: 'belly',
  rotation: 0,
});

/** Vị trí dọc mặc định của họa văn theo dáng phôi (khớp computePatternPlacement). */
export function defaultPatternYPercent(modelType) {
  switch (modelType) {
    case 'bowl':
      return 68;
    case 'mug':
      return 60;
    case 'plate':
      return 28;
    case 'vase':
    case 'vase-narrow-neck':
      return 52;
    default:
      // Dáng tự tạo: computePatternPlacement xếp vào nhánh mặc định (vase).
      return 52;
  }
}

/** Vị trí dọc mặc định của chữ theo "mặt khắc". */
export function defaultTextYPercent(placement) {
  return placement === 'bottom' ? 92 : 82;
}

/** Chuẩn hoá góc về khoảng (-180, 180]. */
export function wrapAngleDeg(deg) {
  let angle = ((Number(deg) || 0) + 180) % 360;
  if (angle <= 0) angle += 360;
  return angle - 180;
}
