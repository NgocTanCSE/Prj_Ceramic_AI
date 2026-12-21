# Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import base64
import io
import os

import numpy as np
from PIL import Image

from . import constants as C


def _to_rgba(image_bytes):
    img = Image.open(io.BytesIO(image_bytes))
    img = img.convert("RGBA")
    return img


def _resize_long_edge(img, long_edge):
    w, h = img.size
    scale = long_edge / max(1, max(w, h))
    nw = max(32, int(round(w * scale)))
    nh = max(32, int(round(h * scale)))
    if (nw, nh) == (w, h):
        return img
    return img.resize((nw, nh), Image.LANCZOS)


class Segmenter:
    def __init__(self, model_name="u2netp", long_edge=None):
        self.model_name = model_name
        self.long_edge = long_edge or C.MEASURE_RESOLUTION
        self._session = None
        self._error = None
        self._lock = None

    def _get_session(self):
        if self._session is not None or self._error is not None:
            return self._session
        import threading

        if self._lock is None:
            self._lock = threading.Lock()
        with self._lock:
            if self._session is not None or self._error is not None:
                return self._session
            try:
                from rembg import new_session

                os.environ.setdefault("OMP_NUM_THREADS", "2")
                self._session = new_session(self.model_name)
            except Exception as exc:
                self._error = str(exc)
                self._session = None
            return self._session

    @property
    def available(self):
        return self._get_session() is not None

    def status(self):
        session = self._get_session()
        return {
            "model": self.model_name,
            "available": session is not None,
            "error": self._error,
        }

    def alpha_mask(self, image_bytes):
        img = _to_rgba(image_bytes)
        img = _resize_long_edge(img, self.long_edge)
        session = self._get_session()
        if session is not None:
            try:
                from rembg import remove

                out = remove(
                    img,
                    session=session,
                    post_process_mask=True,
                    alpha_matting=False,
                )
                alpha = np.array(out.convert("RGBA"))[:, :, 3]
                mask = (alpha > 128).astype(np.uint8)
                if 50 <= int(mask.sum()) <= mask.size - 50:
                    return mask, "rembg"
            except Exception:
                pass
        return self._corner_mask(np.array(img)), "corner-fallback"

    @staticmethod
    def _corner_mask(rgba):
        h, w = rgba.shape[:2]
        data = rgba.astype(np.int16)
        corners = np.array([
            data[0, 0], data[0, w - 1], data[h - 1, 0], data[h - 1, w - 1],
        ], dtype=np.float64)
        opaque = corners[corners[:, 3] > 20]
        if len(opaque):
            bg = np.concatenate([[[255.0, 255.0, 255.0]], opaque[:, :3]], axis=0).mean(axis=0)
        else:
            bg = np.array([255.0, 255.0, 255.0])
        diff = np.abs(data[:, :, :3] - bg.reshape(1, 1, 3)).sum(axis=2)
        return ((data[:, :, 3] > 30) & (diff > 35)).astype(np.uint8)


def mask_to_data_url(mask):
    buf = io.BytesIO()
    Image.fromarray((mask * 255).astype(np.uint8)).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
