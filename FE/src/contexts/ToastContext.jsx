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

import React, { createContext, useContext, useState, useCallback, useMemo, useRef, useEffect } from 'react';
import Icon from '../ui/Icon';

/**
 * Toast Context - global notification system.
 *
 * Provides a `showToast(message, options)` function that any component
 * can call without prop-drilling. Toasts auto-dismiss after 3.2s.
 */
const ToastContext = createContext(null);

export const useToast = () => {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within a ToastProvider');
  return ctx;
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());

  const schedule = useCallback((fn, delay) => {
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      fn();
    }, delay);
    timersRef.current.set(timer, true);
  }, []);

  useEffect(() => () => {
    timersRef.current.forEach((_, timer) => window.clearTimeout(timer));
    timersRef.current.clear();
  }, []);

  const remove = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Mark as leaving first so the exit animation can play before unmount.
  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    schedule(() => remove(id), 190);
  }, [remove, schedule]);

  const showToast = useCallback((message, options = {}) => {
    const opts = typeof options === 'string' ? { type: options } : options;
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const toast = {
      id,
      message,
      type: opts?.type || 'info',
      duration: opts?.duration ?? 3200,
    };
    setToasts((prev) => [...prev, toast]);

    // Auto-dismiss with the same exit motion as a manual close.
    schedule(() => dismiss(id), toast.duration);
  }, [dismiss, schedule]);

  const value = useMemo(() => ({ showToast, dismiss }), [showToast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

/**
 * Toast Container - rendered once at the root.
 * Supports multiple stacked toasts.
 */
function ToastContainer({ toasts, onDismiss }) {
  if (!toasts.length) return null;

  return (
    <div
      className="fixed top-6 left-1/2 -translate-x-1/2 z-[100] flex flex-col items-center gap-2"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`
            relative max-w-[min(28rem,calc(100vw-2rem))] px-5 py-3 pr-8 rounded-2xl
            bg-ceramic-charcoal text-ceramic-paper text-xs font-medium
            shadow-card shadow-ceramic-charcoal/20
            ${toast.leaving ? 'animate-toast-out pointer-events-none' : 'animate-toast-in'}
            border border-ceramic-paper/10
          `}
        >
          {toast.message}
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            className="absolute top-1/2 right-2 -translate-y-1/2 w-5 h-5 flex items-center justify-center text-ceramic-paper/50 hover:text-ceramic-paper text-xs transition-all duration-200 active:scale-90 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-paper/60"
            aria-label="Đóng thông báo"
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
