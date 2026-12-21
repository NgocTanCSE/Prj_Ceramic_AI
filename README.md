<!--
  Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)

  Licensed under the Apache License, Version 2.0 (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at

      http://www.apache.org/licenses/LICENSE-2.0

  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
-->

# GỐM VIỆT • 3D CERAMIC DESIGN STUDIO & WORKSHOP O2O PLATFORM (MVP)

Dự án nền tảng thương mại điện tử kết hợp trải nghiệm thực tế ảo (3D WebGL) và dịch vụ O2O (Online-to-Offline) cho làng gốm mỹ nghệ truyền thống Việt Nam — trọng tâm Làng gốm Biên Hòa (Tân Vạn, Đồng Nai).

**Bản quyền (c) 2026 Lê Ngọc Tân ([GitHub: NgocTanCSE](https://github.com/NgocTanCSE)).** Dự án được phát hành theo giấy phép [Apache License 2.0](LICENSE).

---

## 🏛 CẤU TRÚC THƯ MỤC CHUẨN YÊU CẦU

Dự án gồm **4 service** (`FE`, `BE`, `API`, `services/vision`), file cấu hình môi trường `.env` và `docker-compose.yml`:

```
Prj_Ecom_Design/
├── .env                  # Biến môi trường hệ thống (Cổng, API keys, endpoints)
├── .env.example          # File mẫu biến môi trường
├── docker-compose.yml    # Docker Compose — 4 services với healthcheck
├── services/vision/      # [4] VISION SERVICE (Python: ảnh sản phẩm → .glb)
├── FE/                   # [1] FRONTEND (React, Vite, Tailwind CSS, Three.js 3D Studio)
│   ├── src/
│   │   ├── ui/          # UI primitives (Button, Card, Input, Badge, RadioGroup)
│   │   ├── data/        # Data layer (glazes, patterns, products, workshopSlots)
│   │   ├── contexts/    # Context API (Navigation, Design, Cart, Toast)
│   │   ├── lib/         # Utilities (cn, formatVND, truncate, debounce)
│   │   ├── components/  # LeftSidebar, RightSidebar, CeramicCanvas3D, ChatbotAI
│   │   ├── screens/     # HomeScreen, GalleryScreen, AICoCreatorScreen, StudioScreen, CheckoutScreen
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── Dockerfile       # Multi-stage (node:builder → nginx:alpine)
│   ├── nginx.conf       # nginx config (SPA fallback, gzip, caching)
│   ├── .dockerignore
│   └── package.json
├── BE/                   # [2] BACKEND CORE (nguồn chân lý: catalog, đơn hàng, workshop)
│   ├── server.js          # Express, in-memory storage (MVP — no DB)
│   ├── catalog.js         # Đọc BE/data/catalog.json, phục vụ ảnh sản phẩm
│   ├── data/              # catalog.json + ảnh processed/ (đã chuyển từ FE)
│   ├── Dockerfile
│   ├── .dockerignore
│   └── package.json
└── API/                  # [3] AI & GENERATIVE ENGINE
    ├── server.js          # Express: chat, prompt→3D, image→3D, 6-view, clean, feasibility
    ├── cloudflareService.js # Cloudflare Workers AI (LLaMA + vision) + offline rule engine fallback
    ├── aiService.js       # Thin adapter: delegates everything to cloudflareService
    ├── auto_clean_pipeline.js # Background removal / text cleanup (sharp)
    ├── Dockerfile
    ├── .dockerignore
    └── package.json
```

### AI backend: Cloudflare Workers AI (primary) + rule-engine offline fallback
Toàn bộ AI chạy trên **một provider duy nhất là Cloudflare Workers AI**; Gradio Spaces / HuggingFace / Gemini đã bị gỡ bỏ hoàn toàn.

| Thành phần | Vai trò |
|---|---|
| `cloudflareService.js` | Gọi Workers AI `/chat/completions` (LLaMA cho chat + prompt→3D, LLaMA vision cho ảnh→3D), timeout `AbortController`, retry 1 lần cho lỗi mạng/5xx, tự chuyển model phụ khi 410/429. Chứa luôn rule-engine gốm sứ để trả lời khi không có key. |
| `aiService.js` | Adapter mỏng, chỉ export 4 hàm: `chatWithAdvisor`, `promptTo3DConcept`, `imageTo3DConcept`, `getAiBackendStatus`. |
| `server.js` | Route HTTP + health check trả `aiBackend` và danh sách endpoint AI còn sống. |

**Không có key Cloudflare → toàn bộ chat/3D vẫn chạy bằng rule-engine nội bộ (offline).**
**Kiến trúc 4 service:** FE (React, cổng 3000) → BE (Express, 5000: catalog/đơn hàng/workshop) + API (Express, 8000: AI engine) + Vision (FastAPI, 8100: ảnh → `.glb`). FE gửi ảnh cho API, API proxy sang Vision, FE chỉ render `.glb` trả về.

### v1.1 — CPU-only no-LLM rule engine (đã triển khai)
| Thành phần | Nơi | Chức năng |
|---|---|---|
| `AI/potterySuitabilityAnalyzer.js` | AI → import dyanimc bởi API | "Đọc vật thể": phân tích mask/silhouette → đánh giá khả năng **nặn** (symmetry, circularity, rim-risk, pliability) trả về response JSON `suitability` |
| `FE/src/utils/textNormalizer.js` | FE | Chuẩn hoá **bất kỳ** text nào (unicode/emoji/dài) lên thân gốm: tự động wrap + auto-scale fontSize — không còn "tạo đại"/tràn |
| `FE/src/utils/ceramicTextureGenerator.js` (cập nhật) | FE | Pattern **circumference-aware** (scale theo bán kính thành) + texture canvas cache |
| `FE/src/components/CeramicCanvas3D.jsx` | FE | Truyền `latheProfile` (customLathePoints) để pattern/text đồng bộ với mô hình 3D |

**Lưu ý:** `PYTHON_AI_URL` / Colab GPU layer (Zero123++) đã bị xóa toàn bộ; 6-view + lathe + feasibility chạy **CPU-only**.

### v1.2 — Cloudflare Workers AI Backend (single AI provider)
| Thành phần | Nơi | Chức năng |
|---|---|---|
| `API/cloudflareService.js` | API | **Cloudflare Workers AI** — provider AI duy nhất: chat (LLaMA), prompt→3D (JSON), ảnh→3D (LLaMA vision), kèm rule-engine offline |
| `API/aiService.js` | API | Adapter mỏng, chỉ delegate sang `cloudflareService.js` |
| `API/server.js` | API | Import từ `aiService.js`; `/api/health` trả `aiBackend` + `aiEndpoints` |

- **Model chính**: `@cf/meta/llama-3.1-8b-instruct-fp8` (thay `@cf/meta/llama-3.1-8b-instruct` đã deprecated từ 2026-05-30)
- **Model dự phòng**: `@cf/meta/llama-3.2-3b-instruct` → `@cf/meta/llama-3.2-1b-instruct` (tự chuyển khi 410/429)
- **Vision model**: `@cf/meta/llama-3.2-11b-vision-instruct`
- **Timeout**: 25s mặc định, đổi qua `CLOUDFLARE_TIMEOUT_MS`; retry 1 lần cho lỗi mạng/5xx, không retry 4xx khác
- **Endpoint AI đang sống**: `/api/ai/chat`, `/api/ai/prompt-to-3d`, `/api/ai/image-to-3d`, `/api/ai/concept-6views`, `/api/ai/clean-and-deconstruct`, `/api/ai/feasibility`

**Cấu hình:** Thêm `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` vào `.env` rồi `docker compose up -d --build api`. Khi không có key, hệ thống tự động dùng rule-engine nội bộ (offline) — không cần khởi động lại, không cần GPU ngoài.

---

## 🏗 KIẾN TRÚC HỆ THỐNG (4 services)

Dự án áp dụng **kiến trúc 4 service** — không có Database, mỗi service dùng bộ nhớ trong (in-memory):

| Service | Ngôn ngữ | Framework | Port | Chức năng |
|---------|----------|-----------|------|-----------|
| **FE** | JavaScript | React 18 + Vite 6 | 3000 | Giao diện người dùng, 3D WebGL studio (viewer) |
| **BE** | JavaScript | Express 4 | 5000 | Nguồn chân lý: catalog + ảnh sản phẩm, đơn hàng, đặt workshop |
| **API** | JavaScript | Express 4 | 8000 | AI Chatbot, 6-view vector, feasibility scoring; proxy sang Vision |
| **VISION** | **Python** | FastAPI + uvicorn | 8100 | Ảnh sản phẩm → `.glb`: rembg/ONNX → OpenCV → trimesh → Pillow UV/PBR |

**CORS**: BE & API chỉ chấp nhận origin từ `FE_ORIGIN` (mặc định `http://localhost:3000`)

### Pipeline ảnh → GLB (Vision, 4 bước)

| Bước | Thư viện | Việc làm |
|---|---|---|
| **B1** | `rembg` + ONNX Runtime (`u2netp` ~4MB) | Tách nền → mask nhị phân; fallback dò nền 4 góc khi thiếu model |
| **B2** | OpenCV + NumPy | Biên dạng, trục đối xứng Y, phân loại `ok` / `partial` / `rejected` (`pile`, `group`), vành `M(θ)`: `cv2.fitEllipse` làm baseline, FFT trên **phần dư** so với ellipse, chỉ nhận khi ổn định giữa 2 số tia |
| **B3** | NumPy + trimesh | Khối tròn xoay **kín** (thành trong + vành + foot), biến điệu vành, quai `sweep` cho cốc |
| **B4** | Pillow + trimesh | UV trụ (hoặc planar cho mặt bằng), PBR roughness 0.15, texture = **mask họa tiết** đã bóc → `.glb` nhị phân |

Ba trạng thái trả về, tất cả đều dán nhãn nguồn qua `shapeSource`:

| status | ý nghĩa | ảnh thư viện |
|---|---|---|
| `ok` | dựng hoàn toàn từ tiết diện đo được | 14/24 |
| `partial` | 5 đĩa mặt bằng (vành outline + tiết diện dáng mẫu) và 5 ảnh chồng có nhãn (dáng mẫu `reference`, R25) | 10/24 |
| `rejected` | hợp nhiều vật không có nhãn (không đoán) | 0/24 |

`dimensions.source` và `wallThickness.source` luôn nói rõ số nào đo, số nào giả định/reference — không in cm như số đo thật khi chưa có tham chiếu xưởng.

### Chạy Vision riêng (không Docker)

```bash
cd services/vision
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8100
```

```bash
# kiểm 24 ảnh thật + test pipeline
python3 services/vision/scripts/golden24.py
python3 services/vision/scripts/test_vision.py
python3 -m pytest services/vision/tests/test_pipeline.py -q
```

> Sau khi sửa `services/vision/app`, phải `docker compose up -d --build vision`
> rồi kiểm qua API thật (`FE/e2e/photo-3d-real.spec.js`). Cổng local xanh mà
> container chưa build lại thì app vẫn phục vụ model cũ (R30 trong `rule.md`).

---

## 🚀 CÁCH KHỞI CHẠY BẰNG DOCKER

### Production (Multi-stage Build → nginx)

```bash
docker compose up --build -d
```

Sau khi khởi chạy thành công:
* **Frontend (FE):** [http://localhost:3000](http://localhost:3000) — nginx serving static build
* **Backend Core (BE):** [http://localhost:5000/api/health](http://localhost:5000/api/health)
* **AI Generative Engine (API):** [http://localhost:8000/api/health](http://localhost:8000/api/health)
* **Vision (ảnh → GLB):** [http://localhost:8100/internal/health](http://localhost:8100/internal/health)

Mỗi service đều có **healthcheck tự động** và `restart: unless-stopped`.

### Dừng hệ thống

```bash
docker compose down
```

### Xem logs realtime

```bash
docker compose logs -f --tail 100
```

---

## 🌟 TÍNH NĂNG NỔI BẬT TRONG BẢN MVP

### 1. Không dùng Header - Điều hướng toàn diện bằng Left Sidebar
* **Trang chủ:** Triết lý làng nghề di sản, giới thiệu hành trình khép kín O2O.
* **Thư viện mẫu:** Danh mục các phôi gốm chuẩn xưởng (Cốc trụ quai uốn, Bình hoa thon, Bát thiền, Đĩa mỹ nghệ).
* **AI Tư vấn:** Trợ lý phác họa concept và sinh ảnh vector 6 mặt trực giao.
* **Xưởng 3D:** Trung tâm thiết kế mô hình 3D tương tác 360 độ.
* **Giỏ hàng & Đặt lịch:** Thanh toán và lựa chọn cách thức sở hữu.
* **Avatar người dùng:** Góc dưới bên trái cân bằng thị giác.

### 2. Màn hình AI Co-Creator (Tạo ảnh Vector 6 mặt trực giao)
> ⚠️ **DEPRECATED (v1.1):** The previous Google Colab / RunPod GPU layer
> (Zero123++ + Qwen LLM via `AI/server.py` / `ai_3d_worker.py`) has been **removed**.
> 6-view generation now runs **entirely on CPU** via the integrated Node.js rule engine
> (`Sharp` + silhouette analysis) — no external GPU/Colab tunnel required. Legacy setup
> preserved (archived) in `AI/README_COLAB_SETUP.md`.
> The later Gradio / HuggingFace Spaces pipeline (FLUX text→2D, SF3D 2D→3D) has also been
> **removed**: it was queue/quota-bound and depended on external GPUs. AI now runs only on
> Cloudflare Workers AI. See `/tasks/plan.md` → "Đã huỷ".
* Nhập mô tả ý tưởng bằng văn bản (hoặc chọn gợi ý mẫu).
* Hệ thống phân tích và tạo **6 mặt Vector SVG** (Top, Bottom, Front, Back, Left, Right) với lưới đo đạc chuẩn tỷ lệ 1:1.
* Phân tích **chỉ số khả thi tạo hình (%)**, cảnh báo độ co ngót đất sét (8-12%) và nguy cơ nứt lò.
* Nút chuyển thẳng thông số sang **Xưởng 3D & Tô màu**.

### 3. Màn hình Xưởng Thiết Kế 3D (3D Studio)
* **Canvas trung tâm (Three.js WebGL):**
  * Mô hình 3D gốm chân thực với vật liệu phản chiếu men gốm PBR (Clearcoat, roughness, sheen).
  * Xoay tự do 360°, zoom, chụp ảnh render và **xuất file 3D (.OBJ)** tải về máy.
* **Right Sidebar (Trượt ra khi thiết kế):**
  * Chọn các dòng men di sản: Men Lam cổ, Men Ngọc Celadon, Men Rạn trắng, Men Hỏa Biến, Men Nâu đất nung.
  * Tùy chỉnh độ bóng / độ ráp của men nung.
  * Dán họa tiết: Hoa Sen Cổ, Họa Tiết Đông Sơn, Song Ngư Vượt Sóng, Chấm Bi.
  * **Khắc chữ cá nhân hóa:** Chữ người dùng nhập được khắc chìm trực tiếp vào thân gốm 3D trong thời gian thực!

### 4. Màn hình Thanh Toán & 2 Lựa Chọn Sở Hữu (O2O)
* **Option 1: Để nghệ nhân làm giúp bạn:**
  * Điền địa chỉ nhận hàng.
  * Xưởng tại Biên Hòa (Tân Vạn) tiếp nhận bản thiết kế 3D, nghệ nhân vuốt phôi thủ công, khắc chìm, tráng men và nung lò rồng củi 1220°C (7-10 ngày).
  * Cam kết độ biến thiên màu sắc tự nhiên của gốm thủ công.
* **Option 2: Đặt lịch đến Workshop tự làm:**
  * Chọn ngày hẹn và ca giờ (Sáng 08:30, Chiều 14:00, Hoàng hôn sông Đồng Nai 16:45).
  * Xưởng chuẩn bị sẵn đúng loại đất sét, phôi và màu men mà bạn đã chọn trên 3D.
  * Nghệ nhân kèm 1-on-1 hướng dẫn kỹ thuật.
* Tích hợp thanh toán mô phỏng MoMo, VNPAY QR, Thẻ ngân hàng với hiệu ứng pháo hoa Confetti chúc mừng!

### 5. Chatbot AI Nghệ Nhân (Góc Dưới Phải)
* Luôn đồng hành ở góc phải dưới màn hình.
* Đóng vai Cụ Đạt - Cố vấn cao cấp về gốm sứ Việt Nam.
* Sẵn sàng giải đáp kỹ thuật nung, ý nghĩa hoa văn, cách chọn men hợp phong thủy và hướng dẫn đặt workshop.
* Hoạt động ổn định ngay cả khi không có kết nối internet/API key nhờ bộ máy tri thức gốm sứ tích hợp sẵn.
