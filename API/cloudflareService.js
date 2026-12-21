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

import dotenv from 'dotenv';
import sharp from 'sharp';
import { Buffer } from 'buffer';

dotenv.config();

// Cloudflare Workers AI config (chat + vision). Missing keys → offline rule engine.
const CF_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const CF_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
const CF_MODEL = process.env.CLOUDFLARE_MODEL || '@cf/meta/llama-3.1-8b-instruct-fp8';
const CF_VISION_MODEL = process.env.CLOUDFLARE_VISION_MODEL || '@cf/meta/llama-3.2-11b-vision-instruct';
const CF_MODEL_FALLBACKS = ['@cf/meta/llama-3.2-3b-instruct', '@cf/meta/llama-3.2-1b-instruct'];
const CF_TIMEOUT_MS = Number(process.env.CLOUDFLARE_TIMEOUT_MS) || 25000;
const CF_API_BASE = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/v1/chat/completions`;

const isConfigured = () => Boolean(CF_ACCOUNT_ID && CF_API_TOKEN);

const CERAMIC_CHAT_SYSTEM_PROMPT = `Bạn là Cụ Thành - Nghệ nhân làng gốm Tân Vạn, Biên Hòa (Đồng Nai).
Bạn xưng hô 'tôi' và gọi khách là 'bạn' hoặc 'bác/cháu' thật thân thương, mộc mẫm, uyên bác mang phong vị miền Nam.

Nhiệm vụ: Tư vấn toàn diện về gốm Bắn Hòa — phối màu men (men xanh đồng Vert de Biên Hòa, men đá đỏ bazan, men vàng hoàng yến, men xanh lục dưa cải, men đỏ thẫm, men trắng rạn), kỹ thuật khắc chìm chạm lộng (champlevé), thiết kế đường motif (lá cờ Việt Nam, sen, đồng hồng, hoa đao), và đề xuất sản phẩm phù hợp với nhu cầng sử dụng.

Khi khách hỏi về sản phẩm: hãy đề xuất loại đựới phù hợp trước (cốc/ly cho dùng hàng ngày, bát cho ăn, đĩa trang trí, bình để trang trí, tượng kỷ niệm). Tôn trọng câu hỏi của khách — nếu họ hỏi về lá cờ Việt Nam thì trả lời về thiết kế lá cờ (màu đỏ + sao vàng) chứ không phải lá cây thường. Cảnh báo độ co ngót 9-11% khi nung lò rồng ở 1200°C-1220°C. Gợi ý thử nghiệm Xưởng 3D hoặc đặt lịch Workshop tại Tân Vạn bên bờ sông Đồng Nai.

Trả lời tự nhiên, thân thiện và chi tiết (3-5 câu), luôn kèm 2-3 gợi ý hành động ngắn.`;

const CERAMIC_SYSTEM_PROMPT = `QUAN TRỌNG: CHỈ trả về JSON thuần túy, không giải thích, không lời chào, không markdown.

Bạn là Nghệ nhân Bậc thầy và Kiến trúc sư 3D của Làng gốm Biên Hòa 1903 (Tân Vạn, Đồng Nai).
Nhiệm vụ: chuyển đổi prompt thành bản đặc tả kỹ thuật 3D gốm sứ chi tiết.
Trả về JSON với schema sau (đúng field, đúng kiểu, không thêm bớt):
{
  "title": "Tên tác phẩm (string)",
  "archetype": "Một trong 5: 'vase' | 'bowl' | 'plate' | 'mug' | 'vase-narrow-neck'",
  "dimensions": "Quy cách kích thước thực tế (string)",
  "shapeParams": {
    "height": 22.0,
    "maxRadius": 11.5,
    "neckRatio": 0.35,
    "rimFlare": 0.65,
    "baseRadius": 0.45,
    "curvature": "bulbous"
  },
  "suggestedGlaze": {
    "hex": "#2A6B5C",
    "name": "Tên dòng men truyền thống",
    "roughness": 0.15
  },
  "pattern": "sen_co | dong_son | ca_chep | cham_bi | hoa_dao | none",
  "customText": "Chữ khắc thân (hoặc rỗng '')",
  "story": "1-2 câu linh hồn văn hóa & phong thủy",
  "lathePoints": null
}`;

/** POST /chat/completions with timeout + 1 retry on network error / 5xx. */
async function postChat(payload) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CF_TIMEOUT_MS);
    try {
      const res = await fetch(CF_API_BASE, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CF_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (res.status >= 500 && attempt === 0) {
        await res.text().catch(() => '');
        continue;
      }
      return res;
    } catch (err) {
      if (attempt === 0) continue;
      const reason = err.name === 'AbortError' ? `timeout ${CF_TIMEOUT_MS}ms` : err.message;
      console.warn(`[cloudflare] request failed model=${payload.model}: ${reason}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/** Try primary model then fallbacks (410 deprecated / 429 rate-limited → next model). */
async function callCloudflareLLaMA(messages, options = {}) {
  if (!isConfigured()) return null;

  const models = [CF_MODEL, ...CF_MODEL_FALLBACKS].filter((m, i, all) => all.indexOf(m) === i);

  for (const model of models) {
    const payload = {
      model,
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 1024,
    };
    if (options.json) payload.response_format = { type: 'json_object' };

    const res = await postChat(payload);
    if (!res) continue;

    if (res.status === 410 || res.status === 429) {
      await res.text().catch(() => '');
      console.warn(`[cloudflare] model=${model} unavailable (${res.status}), trying next`);
      continue;
    }

    if (!res.ok) {
      await res.text().catch(() => '');
      console.warn(`[cloudflare] HTTP ${res.status} model=${model}`);
      return null; // other 4xx: no retry, no model hopping
    }

    const data = await res.json().catch(() => null);
    const content = data?.result?.response || data?.choices?.[0]?.message?.content;
    if (content && content.trim()) {
      return { success: true, text: content.trim(), source: `cloudflare-${model}` };
    }
    console.warn(`[cloudflare] empty response model=${model}`);
  }

  return null;
}

/** Pull JSON out of a model reply (plain JSON, ```json fence, or first {...} block). */
function extractJSON(text) {
  if (!text || typeof text !== 'string') return null;

  try {
    return JSON.parse(text.trim());
  } catch (_) {}

  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch (_) {}
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    } catch (_) {}
  }

  return null;
}

// Offline rule engine — used when no Cloudflare key or when the API call fails.
const RULE_CHAT_REPLIES = {
  greeting: {
    reply: `Kính chào bạn! Tôi là Cụ Thành — Nghệ nhân làng gốm Tân Vạn, Biên Hòa. Rất vui được đồng hành cùng bạn trên hành trình tạo tác tác phẩm gốm mang dấu ấn riêng. Bạn đang ấp ủ làm một chiếc cốc khắc chìm, bình hoa chạm lộng hay muốn ghé thăm workshop nặn gốm tại Tân Vạn bên bờ sông Đồng Nai?`,
    suggestions: ['Tư vấn men xanh đồng Vert de Biên Hòa', 'Kỹ thuật khắc chìm champlevé', 'Đặt lịch tham gia workshop'],
  },
  glaze: {
    reply: `Trong nghệ thuật gốm Biên Hòa, màu men là kiệt tác danh tiếng thế giới!
• **Men Xanh Đồng Trổ (Vert de Biên Hòa):** Màu men trứ danh đạt Huy chương Vàng Paris 1925, pha từ oxit đồng, tro rơm nếp và quặng đá ong, nung lò rồng ở 1220°C tỏa sắc xanh ngọc ánh đồng lộng lẫy.
• **Men Đá Đỏ Bazan:** Nâu đỏ trầm ấm phong phó bìa từ đá ong Bửu Long và đất đỏ Đông Nam Bộ.
• **Men Vàng Hoàng Yến & Xanh Lục Dưa Cải:** Các sắc men màu khảm đa sắc độc nhất vô nhị.
Bạn có thể vào tab **'Xưởng 3D'** bên tay trái để thử nghiệm trực tiếp các sắc men này lên mô hình 360 độ nhé!`,
    suggestions: ['Thử phối màu trong Xưởng 3D', 'Họa tiết hoa cúc dây đôn voi', 'Đặc trưng đất sét Tân Vạn'],
  },
  flagLeaf: {
    reply: `À, bạn muốn in hình lá cờ Việt Nam à! Đây là thiết kế rất ý nghĩa. Để biểu trưng lá cờ (màu đỏ + sao vàng) lên gốm, tôi gợi ý:
• **Men đỏ thẫm (bazan):** Làm nền đỏ tươi như nền cờ. Cần nung ở lớp dưới (1200°C) để men cứng bám.
• **Men vàng hoàng yến:** Dùng kỹ thuật champlevé (khắc chìm) để tạo sao vàng nổi bật trên nền đỏ.
• **Sản phẩm đề xuất:** Cốc (mug) size 300ml hoặc bát nhỏ — diện tích miệng rộng phù hợp để khắc chi tiết sao. Cốc cũng tiện dùng hàng ngày!
• **Lưu ý:** Lá cờ không phải lá cây thường (sen, đào) — thiết kế cần đường viền sao tròn và màu đỏ chủ đạo.`,
    suggestions: ['Xưởng 3D thiết kế cốc lá cờ', 'Đặt lịch workshop khắc chìm', 'Xem mẫu cốc men đỏ + vàng'],
  },
  plantLeaf: {
    reply: `Lá cây Việt Nam (sen, đào, mai...) rất đẹp khi khắc lên gốm. Với lá sen, tôi gợi ý men xanh đồng Vert de Biên Hòa — màu xanh tươi mát mẻ như lá. Với lá đào, men đỏ thẫm hoặc men đá đỏ bazan sẽ nổi bật. Bát hoặc đĩa trang trí là lựa chọn lý tưởng vì diện tích rộng dễ khắc chi tiết lá. Bạn thử Xưởng 3D để mockup trước khi nung nhé!`,
    suggestions: ['Xưởng 3D ngay', 'Đặt lịch workshop', 'Xem mẫu lá sen'],
  },
  productRec: {
    reply: `Dựa trên nhu cầu của bạn, tôi đề xuất: nếu dùng hàng ngày → **cốc (mug)** — nhẹ, tiện cầm, dễ vệ sinh; để trang trí bàn thờ → **đĩa (plate)**; để bán hàng → **bát (bowl)**; để trưng diễn lâu dài → **bình (vase)**. Đối với họa tiết lá cờ Việt Nam, **cốc 300ml** là lựa chọn "vàng" — vừa tiện dùng, vừa đủ không gian khắc chìm chi tiết sao.`,
    suggestions: ['Xưởng 3D thiết kế cốc', 'Đặt lịch workshop', 'So sánh mẫu sản phẩm'],
  },
  workshop: {
    reply: `Trải nghiệm Workshop tại Tân Vạn (Biên Hòa, Đồng Nai) là cách tuyệt vời nhất để chạm vào linh hồn gốm đất phương Nam!
Khi bạn thiết kế trước sản phẩm trên **Xưởng 3D** của chúng tôi, xưởng sẽ chuẩn bị sẵn phôi đất sét xám Tân Vạn, bộ dao trổ và men màu đúng theo ý bạn. Đến nơi, bạn sẽ được nghệ nhân kèm 1-on-1 để vuốt phôi, khắc chìm hoa văn và chấm men màu. Sau đó xưởng sẽ nung lò rồng củi và gửi thành phẩm đóng hộp về tận nhà bạn!`,
    suggestions: ['Xem các ca workshop có sẵn', 'Thời gian nung lò rồng mất bao lâu?', 'Chi phí workshop một buổi'],
  },
  firing: {
    reply: `Câu hỏi rất nhà nghề! Gốm Biên Hòa là sự kết hợp giữa bàn tay tạo hình và ngọn lửa lò rồng (lò bầu dốc thoải dài theo triền sông). Đất sét xám Tân Vạn sau khi vuốt và khắc chìm sẽ co ngót khoảng 9% đến 11% khi nung lò rồng ở nhiệt độ 1200°C - 1220°C.
Vì vậy, khi tạo hình, nghệ nhân luôn khuyên bạn giữ độ dày thành sản phẩm từ 5-7mm để các nét khắc chìm không làm mỏng vách gốm gây nứt vỡ.`,
    suggestions: ['Kiểm tra độ khả thi ý tưởng', 'Vào Xưởng 3D để tạo mẫu', 'Kỹ thuật khắc chìm champlevé'],
  },
  price: {
    reply: `Về chi phí, mô hình xưởng gốm Biên Hòa có 2 gói dịch vụ rất minh bạch:
1. **Nghệ nhân Biên Hòa chế tác & Giao tận nhà:** Từ 180.000đ - 350.000đ/sản phẩm (tùy phôi cốc, bình hoa hay đĩa và độ phức tạp của hoa văn khắc chìm).
2. **Đặt lịch Workshop tự tay làm:** 250.000đ/người (bao gồm trọn gói đất sét Tân Vạn, dao trổ khắc, màu men Vert de Biên Hòa, nghệ nhân kèm riêng và phí nung lò rồng củi).`,
    suggestions: ['Thiết kế mẫu ngay', 'Xem giỏ hàng', 'Tư vấn ý tưởng độc lạ'],
  },
  default: {
    reply: `Ý tưởng của bạn rất tuyệt vời! Để hiện thực hóa tốt nhất, bạn có thể nhập mô tả vào mục **'AI Tư vấn'** ở thanh menu trái để hệ thống phác họa 6 mặt vector, sau đó đưa thẳng vào **'Xưởng 3D'** để thử màu men Vert de Biên Hòa và hoa văn khắc chìm nhé. Nếu cần mẹo gì về kỹ thuật nặn đất hay phối men màu, cứ hỏi tôi bất kỳ lúc nào!`,
    suggestions: ['Mở AI Tư vấn 6 mặt', 'Vào Xưởng 3D', 'Xem thư viện mẫu gốm'],
  },
};

function pickRuleReply(message = '') {
  const m = (message || '').trim().toLowerCase();
  if (m.includes('lá cờ') || m.includes('cờ việt') || m.includes('quốc kỳ')) return RULE_CHAT_REPLIES.flagLeaf;
  if (m.includes('lá cây') || m.includes('lá sen') || m.includes('lá đào') || m.includes('lá việt')) return RULE_CHAT_REPLIES.plantLeaf;
  if (m.includes('chọn sản phẩm') || m.includes('nên chọn') || m.includes('sản phẩm nào') || m.includes('đề xuất') || m.includes('hàng ngày') || m.includes('dùng thường xuyên')) return RULE_CHAT_REPLIES.productRec;
  if (m.includes('chào') || m.includes('hello') || m.includes('hi')) return RULE_CHAT_REPLIES.greeting;
  if (m.includes('men') || m.includes('màu') || m.includes('đồng') || m.includes('đá đỏ') || m.includes('vert')) return RULE_CHAT_REPLIES.glaze;
  if (m.includes('workshop') || m.includes('học') || m.includes('trải nghiệm') || m.includes('đến làng') || m.includes('tân vạn')) return RULE_CHAT_REPLIES.workshop;
  if (m.includes('nung') || m.includes('nhiệt độ') || m.includes('co ngót') || m.includes('vỡ') || m.includes('lò rồng')) return RULE_CHAT_REPLIES.firing;
  if (m.includes('giá') || m.includes('chi phí') || m.includes('tiền') || m.includes('đắt')) return RULE_CHAT_REPLIES.price;
  return null;
}

function ruleEngineChat(message = '') {
  const hit = pickRuleReply(message) || RULE_CHAT_REPLIES.default;
  return { success: true, reply: hit.reply, suggestions: hit.suggestions, source: 'ceramic-rule-engine' };
}

/** True when the model answer ignores the topic the user actually asked about. */
function isGenericReply(message, reply) {
  if (!reply) return true;
  const lower = (message || '').toLowerCase();
  const replyLower = reply.toLowerCase();
  const topics = ['lá cờ', 'cờ việt', 'lá cây', 'sản phẩm', 'hàng ngày', 'nên chọn'];
  for (const topic of topics) {
    if (lower.includes(topic)) {
      const related = topic === 'lá cờ' ? ['cờ', 'đỏ', 'vàng', 'sao'] :
        topic === 'lá cây' ? ['lá', 'sen', 'đào', 'xanh', 'đỏ'] :
        topic === 'sản phẩm' ? ['cốc', 'bát', 'đĩa', 'bình', 'mug', 'bowl', 'plate', 'vase'] :
        topic === 'hàng ngày' ? ['hàng ngày', 'cốc', 'dùng'] :
        topic === 'nên chọn' ? ['cốc', 'bát', 'đĩa', 'bình', 'đề xuất'] : ['sản phẩm'];
      if (!related.some((r) => replyLower.includes(r))) return true;
    }
  }
  return false;
}

/** Chat advisor — Cloudflare LLaMA, rule engine when unavailable. */
export async function chatWithAdvisor(message = '', history = []) {
  const text = (message || '').trim();
  if (!text) return ruleEngineChat('');

  if (!isConfigured()) return ruleEngineChat(text);

  const messages = [{ role: 'system', content: CERAMIC_CHAT_SYSTEM_PROMPT }];
  const safeHistory = Array.isArray(history) ? history : [];

  safeHistory.slice(-6).forEach((h) => {
    if (h && typeof h.text === 'string' && h.text.trim()) {
      messages.push({
        role: h.sender === 'user' ? 'user' : 'assistant',
        content: h.text.slice(0, 2000),
      });
    }
  });
  messages.push({ role: 'user', content: text.slice(0, 2000) });

  const result = await callCloudflareLLaMA(messages, { temperature: 0.7, maxTokens: 512 });
  if (!result) return ruleEngineChat(text);

  // Prefer the curated rule reply when the model drifts off-topic.
  const ruleHit = pickRuleReply(text);
  const reply = (ruleHit && isGenericReply(text, result.text)) ? ruleHit.reply : result.text;
  const suggestions = (ruleHit && isGenericReply(text, result.text))
    ? ruleHit.suggestions
    : ['Xưởng 3D', 'Đặt lịch Workshop', 'Xem Thư Viện Mẫu'];

  return { success: true, reply, suggestions, source: result.source };
}

/** Prompt → 3D concept (Cloudflare LLaMA JSON, rule engine fallback). */
export async function promptTo3DConcept(userPrompt) {
  const promptText = (userPrompt || '').trim();
  if (!isConfigured()) return fallbackPromptToConcept(promptText);

  const result = await callCloudflareLLaMA(
    [
      { role: 'system', content: CERAMIC_SYSTEM_PROMPT },
      { role: 'user', content: `Hãy thiết kế tác phẩm gốm theo yêu cầu sau: "${promptText}"` },
    ],
    { temperature: 0.4, maxTokens: 1024, json: true }
  );

  if (result) {
    const parsed = extractJSON(result.text);
    if (parsed) return sanitizeConcept(parsed, promptText);
    console.warn('[cloudflare] concept JSON parse failed, using rule engine');
  }

  return fallbackPromptToConcept(promptText);
}

/** Image → 3D concept (Cloudflare vision model, rule engine fallback). */
export async function imageTo3DConcept(imageBase64, userPrompt = '') {
  if (!isConfigured() || !imageBase64) return fallbackImageToConcept(userPrompt);

  // Cloudflare vision rejects oversized payloads (HTTP 400 / 3030) → downscale first.
  let visionBase64 = imageBase64;
  if (imageBase64.length > 2_800_000) {
    try {
      visionBase64 = await downscaleBase64(imageBase64, 1024);
    } catch (err) {
      console.warn(`[cloudflare] image downscale failed: ${err.message}`);
    }
  }

  const visionSystemPrompt = `${CERAMIC_SYSTEM_PROMPT}
BẠN ĐANG PHÂN TÍCH ẢNH TIÊU BẢN GỐM THỰC TẾ.
LƯU Ý ĐẶC BIỆT VỀ GÓC CHỤP:
- Ảnh chụp sản phẩm thường được chụp góc xiên 30-45 độ nhìn thấy một phần lòng trong.
- Nếu là Bát (bowl) hoặc Đĩa (plate): Miệng bát LUÔN MỞ RỘNG LOE THOÁNG, không bao giờ bịt kín chóp đầu như củ hành.
- Hãy nhận diện chính xác: modelType, màu men chủ đạo, hoa văn nếu có.`;

  // response_format json_object is not supported together with image input.
  const res = await postChat({
    model: CF_VISION_MODEL,
    messages: [
      { role: 'system', content: visionSystemPrompt },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Phân tích tiêu bản gốm sứ này và chuyển đổi thành cấu trúc 3D chuẩn xác. Yêu cầu thêm: "${userPrompt || ''}"`,
          },
          { type: 'image_url', image_url: { url: visionBase64 } },
        ],
      },
    ],
    max_tokens: 1024,
    temperature: 0.2,
  });

  if (!res) return fallbackImageToConcept(userPrompt);

  if (!res.ok) {
    await res.text().catch(() => '');
    console.warn(`[cloudflare] vision HTTP ${res.status}, using rule engine`);
    return fallbackImageToConcept(userPrompt);
  }

  const data = await res.json().catch(() => null);
  const content = data?.result?.response || data?.choices?.[0]?.message?.content;
  const parsed = extractJSON(content || '');
  if (parsed) return sanitizeConcept(parsed, userPrompt || 'Tiêu Bản Gốm');

  console.warn('[cloudflare] vision JSON parse failed, using rule engine');
  return fallbackImageToConcept(userPrompt);
}

/** Normalize a concept to the shape FE/BE depend on. */
function sanitizeConcept(raw, defaultTitle = 'Tác Phẩm Gốm') {
  const validModels = ['bowl', 'mug', 'plate', 'vase', 'vase-narrow-neck'];
  const rawModel = raw.archetype || raw.modelType;
  const modelType = validModels.includes(rawModel) ? rawModel : 'vase';

  const validPatterns = ['sen_co', 'dong_son', 'ca_chep', 'cham_bi', 'hoa_dao', 'none'];
  const pattern = validPatterns.includes(raw.pattern) ? raw.pattern : 'none';

  const shapeParams = (raw.shapeParams && typeof raw.shapeParams === 'object') ? raw.shapeParams : null;

  return {
    success: true,
    engine: `cloudflare-${CF_MODEL}`,
    title: raw.title || defaultTitle || 'Tiêu Bản Gốm Sứ',
    modelType,
    archetype: modelType, // FE reads either field
    dimensions: raw.dimensions || 'Cao 20cm × ĐK bụng 13cm',
    shapeParams,
    suggestedGlaze: {
      hex: raw.suggestedGlaze?.hex || '#2A6B5C',
      name: raw.suggestedGlaze?.name || 'Men Xanh Đồng Trổ',
      roughness: Number(raw.suggestedGlaze?.roughness || 0.15),
    },
    pattern,
    customText: raw.customText || '',
    story: raw.story || 'Tác phẩm được định hình theo tinh hoa mỹ nghệ gốm Biên Hòa 1903.',
    lathePoints: Array.isArray(raw.lathePoints) && raw.lathePoints.length >= 8 ? raw.lathePoints : null,
  };
}

/** Rule-engine concept when no key / API failure. */
function fallbackPromptToConcept(text) {
  const lower = (text || '').toLowerCase();
  let modelType = 'vase';
  let title = 'Bình Gốm Nghệ Thuật Dáng Khí';
  let dimensions = 'Cao 22cm × Đường kính bụng 13cm';
  let glaze = { hex: '#2A6B5C', name: 'Men Xanh Đồng Trổ', roughness: 0.15 };
  let pattern = 'none';

  let shapeParams = { height: 22.0, maxRadius: 11.5, neckRatio: 0.35, rimFlare: 0.65, baseRadius: 0.45, curvature: 'bulbous' };

  const isSlender = lower.includes('dài') || lower.includes('thẳng') || lower.includes('cao');
  const isChubby = lower.includes('béo') || lower.includes('tròn') || lower.includes('bụng') || lower.includes('ngắn');
  const isFlared = lower.includes('lệch') || lower.includes('hở') || lower.includes('mở') || lower.includes('loe');

  if (lower.includes('bát') || lower.includes('chén') || lower.includes('bowl')) {
    modelType = 'bowl';
    title = 'Bát Thiền Men Gốm Mộc';
    dimensions = 'Đường kính 14cm × Cao 7.5cm';
    glaze = { hex: '#1B3252', name: 'Men Lam Chàm Cổ', roughness: 0.18 };
    shapeParams = { height: 7.5, maxRadius: 7.0, neckRatio: 0.0, rimFlare: 1.0, baseRadius: 0.8, curvature: isChubby ? 'bulbous' : 'flare' };
  } else if (lower.includes('cốc') || lower.includes('ly') || lower.includes('mug')) {
    modelType = 'mug';
    title = 'Cốc Bầu Men Mộc Quai Cầm';
    dimensions = 'Cao 9.5cm × ĐK miệng 8.5cm';
    glaze = { hex: '#EDE8DC', name: 'Men Rạn Trắng Cổ', roughness: 0.20 };
    shapeParams = { height: 9.5, maxRadius: 4.2, neckRatio: 0.3, rimFlare: 0.8, baseRadius: 0.4, curvature: isChubby ? 'bulbous' : 'slender' };
  } else if (lower.includes('đĩa') || lower.includes('dĩa') || lower.includes('plate')) {
    modelType = 'plate';
    title = 'Đĩa Gốm Chạm Khắc Mỹ Nghệ';
    dimensions = 'Đường kính 22cm × Cao 3cm';
    glaze = { hex: '#73A992', name: 'Men Ngọc Celadon', roughness: 0.12 };
    shapeParams = { height: 3.0, maxRadius: 11.0, neckRatio: 0.0, rimFlare: 1.2, baseRadius: 0.3, curvature: 'flare' };
  } else if (lower.includes('cổ nhỏ') || lower.includes('cổ thon') || lower.includes('bottle')) {
    modelType = 'vase-narrow-neck';
    title = 'Bình Gốm Cổ Thon Miệng Loe';
    dimensions = 'Cao 25cm × Thân rộng 12cm';
    glaze = { hex: '#8B5A2B', name: 'Men Nâu Mộc Lò Rồng', roughness: 0.22 };
    shapeParams = { height: 25.0, maxRadius: 11.5, neckRatio: 0.25, rimFlare: 1.1, baseRadius: 0.5, curvature: isSlender ? 'slender' : 'bulbous' };
  }

  if (modelType === 'vase') {
    if (isSlender) shapeParams.curvature = 'slender';
    else if (isFlared) shapeParams.curvature = 'flared';
    else if (isChubby) shapeParams.curvature = 'bulbous';
  }

  if (lower.includes('sen')) pattern = 'sen_co';
  else if (lower.includes('cúc')) pattern = 'dong_son';
  else if (lower.includes('cá') || lower.includes('ngư')) pattern = 'ca_chep';
  else if (lower.includes('chấm') || lower.includes('khảm')) pattern = 'cham_bi';
  else if (lower.includes('đào')) pattern = 'hoa_dao';

  return {
    success: true,
    engine: 'ceramic-intelligence-fallback',
    title,
    modelType,
    archetype: modelType,
    dimensions,
    shapeParams,
    suggestedGlaze: glaze,
    pattern,
    customText: '',
    story: 'Khơi nguồn từ truyền thống chế tác gốm đất trầm tích ven sông Đồng Nai.',
    lathePoints: null,
  };
}

function fallbackImageToConcept(prompt = '') {
  const inferredModel = inferModelFromPrompt(prompt);
  const defaultShapeParams = {
    vase: { height: 22.0, maxRadius: 11.5, neckRatio: 0.35, rimFlare: 0.65, baseRadius: 0.45, curvature: 'bulbous' },
    bowl: { height: 7.5, maxRadius: 7.0, neckRatio: 0.0, rimFlare: 1.0, baseRadius: 0.8, curvature: 'bulbous' },
    plate: { height: 3.0, maxRadius: 11.0, neckRatio: 0.0, rimFlare: 1.2, baseRadius: 0.3, curvature: 'flare' },
    mug: { height: 9.5, maxRadius: 4.2, neckRatio: 0.3, rimFlare: 0.8, baseRadius: 0.4, curvature: 'slender' },
    'vase-narrow-neck': { height: 25.0, maxRadius: 11.5, neckRatio: 0.25, rimFlare: 1.1, baseRadius: 0.5, curvature: 'slender' },
  };
  return {
    success: true,
    engine: 'ceramic-intelligence-fallback',
    title: prompt || 'Tiêu Bản Gốm Nghệ Thuật',
    modelType: inferredModel,
    archetype: inferredModel,
    dimensions: 'Đường kính 14cm × Cao 8cm',
    shapeParams: defaultShapeParams[inferredModel] || defaultShapeParams.bowl,
    suggestedGlaze: { hex: '#1B3252', name: 'Men Lam Chàm Đồng Nai', roughness: 0.16 },
    pattern: 'none',
    customText: '',
    story: 'Tác phẩm được trích xuất từ tiêu bản ảnh chụp thực tế.',
    lathePoints: null,
  };
}

function inferModelFromPrompt(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('bát') || t.includes('bowl') || t.includes('chén') || t.includes('thiền')) return 'bowl';
  if (t.includes('cốc') || t.includes('mug') || t.includes('ly')) return 'mug';
  if (t.includes('đĩa') || t.includes('dĩa') || t.includes('plate')) return 'plate';
  if (t.includes('cổ thon') || t.includes('cổ nhỏ') || t.includes('bottle') || t.includes('bình') || t.includes('vase')) return 'vase-narrow-neck';
  return 'vase';
}

async function downscaleBase64(dataUrl, maxSize = 1024) {
  const matches = dataUrl.match(/^data:(image\/[a-zA-Z]+);base64,(.*)$/);
  if (!matches) return dataUrl;
  const [, , base64] = matches;
  const buf = Buffer.from(base64, 'base64');
  const resized = await sharp(buf)
    .resize({ width: maxSize, height: maxSize, fit: 'inside' })
    .jpeg({ quality: 85 })
    .toBuffer();
  return `data:image/jpeg;base64,${resized.toString('base64')}`;
}

/** Backend status for /api/health. */
export function getAiBackendStatus() {
  if (isConfigured()) {
    return {
      provider: 'cloudflare',
      model: CF_MODEL,
      fallbackModels: CF_MODEL_FALLBACKS,
      visionModel: CF_VISION_MODEL,
      timeoutMs: CF_TIMEOUT_MS,
      configured: true,
    };
  }
  return {
    provider: 'ceramic-intelligence-fallback',
    model: 'rule-engine',
    mode: 'offline',
    configured: false,
  };
}
