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
