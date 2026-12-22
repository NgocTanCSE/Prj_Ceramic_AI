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

import React from 'react';
import Icon from '../ui/Icon';

/**
 * DecalAlignControls — các khối điều khiển căn chỉnh dùng chung cho Họa tiết
 * và Chữ khắc trong bảng tạo tác bên phải.
 */

/** Hàng trượt có nhãn + giá trị hiển thị, dùng cho mọi thông số căn chỉnh. */
export function AlignSlider({ label, value, display, min, max, step = 1, onChange, ariaLabel }) {
  return (
    <div className="block space-y-1">
      <span className="flex items-center justify-between gap-2 text-[10px] font-mono text-ceramic-charcoal">
        <span>{label}</span>
        <strong className="text-ceramic-terracotta tabular-nums">{display ?? value}</strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full accent-ceramic-terracotta cursor-pointer"
        aria-label={ariaLabel || label}
      />
    </div>
  );
}

const NUDGE_ITEMS = [
  { icon: 'arrowLeft', label: 'Xoay trái 5 độ', title: 'Xoay trái 5° quanh thân', dAngle: -5, dY: 0 },
  { icon: 'arrowRight', label: 'Xoay phải 5 độ', title: 'Xoay phải 5° quanh thân', dAngle: 5, dY: 0 },
  { icon: 'arrowUp', label: 'Dịch lên', title: 'Dịch lên trên thân gốm', dAngle: 0, dY: -2 },
  { icon: 'arrowDown', label: 'Dịch xuống', title: 'Dịch xuống dưới thân gốm', dAngle: 0, dY: 2 },
];

/** Cụm nút mũi tên tinh chỉnh vị trí + nút căn chính giữa. */
export function NudgePad({ onNudge, onCenter, centerTitle = 'Căn chính giữa mặt trước' }) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label="Tinh chỉnh vị trí">
      {NUDGE_ITEMS.map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={() => onNudge(item.dAngle, item.dY)}
          title={item.title}
          aria-label={item.label}
          className="w-8 h-8 rounded-lg border border-ceramic-border bg-ceramic-paper text-ceramic-slate hover:border-ceramic-terracotta hover:text-ceramic-terracotta active:scale-95 transition-all cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1"
        >
          <Icon name={item.icon} size={14} />
        </button>
      ))}
      <button
        type="button"
        onClick={onCenter}
        title={centerTitle}
        className="flex-1 h-8 px-2 rounded-lg border border-ceramic-border bg-ceramic-paper hover:border-ceramic-terracotta hover:text-ceramic-terracotta text-ceramic-slate text-[10px] font-mono font-semibold active:scale-95 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1"
      >
        Giữa
      </button>
    </div>
  );
}

/** Nút bật/tắt chế độ kéo trực tiếp đối tượng trên mô hình 3D. */
export function DragOnModelButton({ active, label, activeLabel, onClick, icon = 'move' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`w-full py-2 px-3 text-[10px] font-mono rounded-lg cursor-pointer transition-all flex items-center justify-center gap-1.5 border active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1 ${
        active
          ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta shadow-paper font-semibold'
          : 'bg-ceramic-paper text-ceramic-slate border-ceramic-border hover:border-ceramic-terracotta hover:text-ceramic-terracotta shadow-paper'
      }`}
    >
      <Icon name={active ? 'check' : icon} size={14} />
      <span>{active ? activeLabel : label}</span>
    </button>
  );
}
