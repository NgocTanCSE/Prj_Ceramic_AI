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

import React, { useEffect, useId } from 'react';
import Button from '../ui/Button';

/**
 * Hộp thoại xác nhận dùng chung cho các thao tác xóa / thay thế thiết kế.
 *
 * Vì sao cần: "Xóa thiết kế" và "Xóa ảnh" gỡ mất công sức đang tạo (phôi, men,
 * họa tiết, chữ khắc). Không được xóa ngay khi bấm nhầm — phải hỏi lại.
 */
export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Xóa',
  cancelLabel = 'Hủy',
  tone = 'danger',
  onConfirm,
  onCancel,
}) {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onCancel?.();
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-ceramic-charcoal/45 p-4 animate-fade-in"
      role="presentation"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        className="w-full max-w-sm rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 shadow-card space-y-4 animate-scale-in"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="space-y-2">
          <h3 id={titleId} className="font-editorial text-lg font-bold text-ceramic-charcoal">
            {title}
          </h3>
          {description && (
            <p id={descId} className="text-xs leading-relaxed font-body text-ceramic-slate">
              {description}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            variant="secondary"
            size="sm"
            onClick={onCancel}
            autoFocus
            className="rounded-xl"
          >
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'destructive' : 'primary'}
            size="sm"
            onClick={onConfirm}
            className="rounded-xl"
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
