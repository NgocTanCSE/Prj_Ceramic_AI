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

dotenv.config();

// Thin adapter over the single AI provider (Cloudflare Workers AI).
// cloudflareService owns model fallback + the offline rule engine, so we just delegate.
import {
  chatWithAdvisor as cfChat,
  promptTo3DConcept as cfPromptTo3D,
  imageTo3DConcept as cfImageTo3D,
  getAiBackendStatus as cfStatus,
} from './cloudflareService.js';

export async function chatWithAdvisor(message = '', history = []) {
  return cfChat(message, history);
}

export async function promptTo3DConcept(userPrompt) {
  return cfPromptTo3D(userPrompt);
}

export async function imageTo3DConcept(imageBase64, userPrompt = '') {
  return cfImageTo3D(imageBase64, userPrompt);
}

export function getAiBackendStatus() {
  return cfStatus();
}
