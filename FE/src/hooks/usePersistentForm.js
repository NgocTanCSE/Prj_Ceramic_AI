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

import { useState, useEffect, useRef, useCallback } from 'react';

/**
 * Auto-saves form state to localStorage so a refresh or revisit keeps the draft.
 * The BE endpoint remains the source of truth once the form is submitted.
 *
 * Usage: const [form, setForm, { clear, updateField, exportData, importData, lastSaved }] = usePersistentForm(key, defaults);
 */
export function usePersistentForm(storageKey, defaults) {
  const [form, setForm] = useState(() => {
    if (typeof window === 'undefined') return defaults;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const saved = JSON.parse(raw);
        return { ...defaults, ...saved };
      }
    } catch {
      /* corrupt entry — fall back to defaults */
    }
    return defaults;
  });

  const [lastSaved, setLastSaved] = useState(null);

  // Skip the next auto-persist effect after clear() reset the state.
  const skipNextPersistRef = useRef(false);

  useEffect(() => {
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(form));
      setLastSaved(new Date());
    } catch {
      /* private mode or quota exceeded — skip silently */
    }
  }, [storageKey, form]);

  const updateField = useCallback(
    (field, value) => {
      setForm((prev) => ({ ...prev, [field]: value }));
    },
    []
  );

  const setFormField = useCallback((updater) => {
    setForm((prev) =>
      typeof updater === 'function' ? { ...prev, ...updater(prev) } : { ...prev, ...updater }
    );
  }, []);

  const clear = useCallback(() => {
    skipNextPersistRef.current = true;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
    setForm(defaults);
    setLastSaved(null);
  }, [storageKey, defaults]);

  const exportData = useCallback(() => JSON.stringify(form, null, 2), [form]);

  const importData = useCallback((jsonString) => {
    try {
      const parsed = JSON.parse(jsonString);
      setForm((prev) => ({ ...prev, ...parsed }));
      return true;
    } catch {
      return false;
    }
  }, []);

  return [form, setFormField, { clear, updateField, exportData, importData, lastSaved }];
}

export default usePersistentForm;
