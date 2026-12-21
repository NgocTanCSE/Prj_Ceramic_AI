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
 * decalMotifDecision.js
 *
 * Quyết định xem phần "lệch màu men" tìm thấy trên ảnh tiêu bản có phải là một
 * MOTIF RỜI để bóc ra dán lên mô hình 3D hay không.
 *
 * Vì sao cần: mọi ảnh gốm chụp thật đều cho ra một đám pixel "lệch màu men" —
 * hoa văn vẽ tay, men loang, hoặc cả bức tranh phủ kín thân. Nếu cứ cắt đám đó
 * ra làm decal thì với bình phủ kín tranh, decal chính là nguyên tấm ảnh cái
 * bình; dán lên chính nó sẽ hiện thành một ô ảnh chữ nhật trên thân gốm.
 *
 * Thước đo phân biệt: ĐỘ ĐẶC của vùng nét vẽ trong khung bao quanh nó.
 *   - Motif rời (cành hoa trên bát men trắng, chữ in trên cốc): nét mảnh, thưa,
 *     phần lớn khung vẫn là men ⇒ độ đặc thấp.
 *   - Tranh phủ kín (bình cẩm tú cầu, đĩa men loang): gần như mọi pixel đều lệch
 *     men ⇒ độ đặc cao, sát 1.
 *
 * Đo trên 24 ảnh mẫu trong FE/src/data/processed (sau khi đã lọc theo men tham
 * chiếu cục bộ):
 *   motif rời : bowl-001 0.31 · bowl-002 0.28 · bowl-003 0.11 · mug-001 0.16
 *               mug-002 0.11 · mug-003 0.10 · mug-004 0.30 · mug-005 0.43
 *               mug-006 0.52 · vase-005 0.24  ⇒ cao nhất 0.55
 *   phủ kín   : vase-001 0.68 · vase-002 0.63 · vase-003 0.68 · vase-004 0.63
 *               vase-006 0.62 · plate-004 0.64  ⇒ thấp nhất 0.62
 * Hai nhóm không chồng lấn (0.55 < 0.62), nên ngưỡng 0.6 nằm giữa khoảng trống.
 */

/** Ngưỡng độ đặc: trên mức này coi là tranh phủ kín, không bóc decal. */
export const WHOLE_SURFACE_FILL = 0.6;

/** Số pixel nét vẽ tối thiểu để coi là có hoa văn. */
export const MIN_MOTIF_PIXELS = 45;

/**
 * @param {object} input
 * @param {number} input.motifPixelCount số pixel được đánh dấu là nét vẽ
 * @param {number} input.spanW bề rộng khung bao quanh nét vẽ (px)
 * @param {number} input.spanH bề cao khung bao quanh nét vẽ (px)
 * @returns {{ decalFill:number, hasMotif:boolean, isWholeSurfaceMotif:boolean }}
 */
export function decideDecalMotif({ motifPixelCount, spanW, spanH }) {
  const w = Math.max(1, spanW || 0);
  const h = Math.max(1, spanH || 0);
  const decalFill = (motifPixelCount || 0) / (w * h);
  const isWholeSurfaceMotif = decalFill > WHOLE_SURFACE_FILL;
  const hasMotif =
    (motifPixelCount || 0) >= MIN_MOTIF_PIXELS && spanW > 0 && spanH > 0 && !isWholeSurfaceMotif;
  return { decalFill, hasMotif, isWholeSurfaceMotif };
}
