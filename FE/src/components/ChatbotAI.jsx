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

import React, { useState, useRef, useEffect } from 'react';
import Icon from '../ui/Icon';

const CERAMIC_KNOWLEDGE = [
  'Trong nghệ thuật gốm Biên Hòa, dòng men xanh đồng trổ Vert de Biên Hòa là đỉnh cao danh tiếng thế giới từ triển lãm Paris 1925.',
  'Men xanh đồng pha từ oxit đồng, tro rơm nếp và quặng đá ong, nung lò rồng ở 1200°C - 1220°C cho sắc xanh ngọc ánh đồng rực rỡ.',
  'Kỹ thuật khắc chìm (champlevé) kết hợp chạm lộng và chấm men màu là linh hồn sáng tạo từ Trường Mỹ nghệ Biên Hòa 1903.',
  'Đất sét xám Tân Vạn dẻo dai, chịu lửa lò rồng tốt, co ngót khoảng 9-11% khi nung chín.',
  'Gợi ý từ nghệ nhân: giữ thành gốm dày 5-7mm để thuận lợi cho việc trổ nét khắc hoa văn mà không làm yếu cấu trúc.',
  'Họa tiết hoa cúc dây lá lật và hoa sen khắc chìm là biểu tượng vương giả trên các tác phẩm đôn voi Paris 1925.',
  'Bạn có thể vào mục "Phác thảo mẫu" để tính toán hình khối trực giao chuẩn xác trước khi lên bàn xoay.',
];

export default function ChatbotAI({
  isOpen: controlledIsOpen,
  setIsOpen: setControlledIsOpen,
  aiApiBase = 'http://localhost:8000',
}) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isOpen = controlledIsOpen !== undefined ? controlledIsOpen : internalIsOpen;
  const setIsOpen = setControlledIsOpen || setInternalIsOpen;
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [messages, setMessages] = useState([
    {
      id: 1,
      sender: 'bot',
      text: 'Kính chào bạn! Tôi là nhân viên tư vấn làng gốm Tân Vạn, Biên Hòa.\n\nBạn cần tư vấn về dòng men xanh đồng Vert de Biên Hòa, kỹ thuật khắc chìm chạm lộng hay đặt lịch đến workshop tại xưởng bên bờ sông Đồng Nai?',
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      suggestions: [
        'Tư vấn men xanh đồng Vert de Biên Hòa',
        'Kỹ thuật khắc chìm champlevé',
        'Workshop nặn gốm tại Tân Vạn',
      ],
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const inputRef = useRef(null);

  // Scroll only the message list. `scrollIntoView` also scrolls ancestor
  // scrollers (the page) and made the whole app jump when the chat opened.
  const scrollToBottom = () => {
    const el = messagesContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    const frame = requestAnimationFrame(() => {
      scrollToBottom();
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, isOpen, isFullscreen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, setIsOpen]);

  // ── Message send handler ──
  const handleSend = async (textToSend) => {
    const query = (textToSend || input).trim();
    if (!query || isLoading) return;

    const userMessage = {
      id: Date.now(),
      sender: 'user',
      text: query,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMessage]);
    if (!textToSend) setInput('');
    setIsLoading(true);

    try {
      const res = await fetch(`${aiApiBase}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: query,
          history: messages.slice(-4),
        }),
      });

      const data = await res.json();
      if (data.success && data.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now() + 1,
            sender: 'bot',
            text: data.reply,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            suggestions: data.suggestions || [],
          },
        ]);
      } else {
        throw new Error('Không nhận được phản hồi');
      }
    } catch (err) {
      // Fallback to built-in ceramic knowledge engine
      const fallback =
        CERAMIC_KNOWLEDGE[Math.floor(Math.random() * CERAMIC_KNOWLEDGE.length)];
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          sender: 'bot',
          text: `[Nghệ nhân Thành]: ${fallback}`,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          suggestions: [
            'Xem phác thảo mẫu',
            'Men xanh đồng Vert de Biên Hòa',
            'Đặt lịch xưởng Tân Vạn',
          ],
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  // The dialog stays mounted so both opening and closing animate smoothly;
  // `invisible` keeps it out of the tab order and accessibility tree while closed.
  return (
    <div
      aria-hidden={!isOpen}
      className={`
        z-50 select-none flex flex-col bg-ceramic-paper shadow-card origin-bottom-right
        transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]
        ${isFullscreen
          ? 'fixed inset-0 w-screen h-[100dvh] max-h-none rounded-none border-none'
          : 'fixed right-4 bottom-4 left-4 sm:left-auto sm:w-[430px] w-auto h-[min(85dvh,820px)] max-h-[calc(100dvh-2rem)] min-h-0 rounded-2xl border border-ceramic-border'
        }
        ${isOpen
          ? 'opacity-100 translate-y-0 scale-100 visible'
          : 'opacity-0 translate-y-4 scale-[0.97] invisible pointer-events-none'}
        overflow-hidden
      `}
      role="dialog"
      aria-modal="true"
      aria-label="Cửa sổ tư vấn nghệ nhân gốm Biên Hòa"
    >
      {/* ── Header ── */}
      <div className="bg-ceramic-terracotta text-ceramic-paper px-4 py-3.5 flex items-center justify-between border-b border-ceramic-border/30">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="relative flex-shrink-0">
            <div className="w-9 h-9 rounded-xl bg-ceramic-paper/20 text-ceramic-paper flex items-center justify-center font-editorial text-base font-bold shadow-paper border border-ceramic-paper/30">
              T
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-ceramic-paper ring-2 ring-ceramic-terracotta animate-pulse" />
          </div>
          <div className="overflow-hidden">
            <div className="text-[10px] text-ceramic-cream/75 truncate">
              Làng gốm Biên Hòa - Tân Vạn, Đồng Nai
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0 text-ceramic-cream/70">
          {/* Nút Toàn màn hình / Thu nhỏ */}
          <button
            type="button"
            onClick={() => setIsFullscreen((prev) => !prev)}
            className="w-8 h-8 rounded-lg hover:bg-ceramic-paper/10 hover:text-ceramic-paper flex items-center justify-center transition-all duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-paper/80"
            aria-label={isFullscreen ? 'Thu nhỏ cửa sổ' : 'Toàn màn hình'}
            title={isFullscreen ? 'Thu nhỏ cửa sổ' : 'Toàn màn hình'}
          >
            <Icon name={isFullscreen ? 'collapse' : 'expand'} size={16} />
          </button>

          {/* Nút Đóng */}
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="w-8 h-8 rounded-lg hover:bg-ceramic-paper/10 hover:text-ceramic-paper flex items-center justify-center transition-all duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-paper/80"
            aria-label="Đóng tư vấn"
            title="Đóng tư vấn"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>

      {/* ── Messages Body ── */}
      <div
        ref={messagesContainerRef}
        data-lenis-prevent
        className="flex-1 min-h-0 p-4 overflow-y-auto overscroll-contain space-y-3.5 bg-ceramic-cream/30 text-xs"
      >
        <div key={isOpen ? 'open' : 'closed'} className={`space-y-3.5 ${isFullscreen ? 'max-w-4xl mx-auto w-full' : ''}`}>
          {messages.map((m) => (
            <MessageBubble key={m.id} message={m} onSelectPrompt={handleSend} />
          ))}

          {isLoading && <LoadingDots />}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* ── Input Box ── */}
      <div className="p-3 bg-ceramic-paper border-t border-ceramic-border">
        <div className={`${isFullscreen ? 'max-w-4xl mx-auto' : ''}`}>
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              placeholder="Hỏi về men Vert de Biên Hòa, tạo hình, nung lò..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              disabled={isLoading}
              className="
                flex-1 text-xs px-3.5 py-2.5 bg-ceramic-cream rounded-xl
                border border-ceramic-border focus:outline-none focus:border-ceramic-terracotta focus:ring-2 focus:ring-ceramic-terracotta/25
                text-ceramic-charcoal placeholder-ceramic-slate/70 font-body transition-all duration-200
              "
              aria-label="Nhắn tin tư vấn"
            />
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={isLoading || !input.trim()}
              className="
                w-9 h-9 rounded-xl bg-ceramic-terracotta hover:bg-ceramic-terracotta/90 disabled:opacity-40 disabled:cursor-not-allowed
                text-ceramic-paper flex items-center justify-center transition-all duration-200 active:scale-90 shadow-paper flex-shrink-0
                focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
              "
              aria-label="Gửi tin nhắn"
              title="Gửi"
            >
              <Icon name="send" size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function MessageBubble({ message, onSelectPrompt }) {
  const isBot = message.sender === 'bot';
  const bubbleClasses = isBot
    ? 'bg-ceramic-paper text-ceramic-charcoal border border-ceramic-border/80 shadow-paper'
    : 'bg-ceramic-terracotta text-ceramic-paper shadow-paper';

  return (
    <div
      className={`animate-message-in flex gap-2.5 ${isBot ? 'justify-start' : 'justify-end'}`}
    >
      {isBot && (
        <div className="w-6 h-6 rounded-lg bg-ceramic-terracotta text-ceramic-paper flex-shrink-0 flex items-center justify-center text-[10px] font-editorial font-bold shadow-paper">
          T
        </div>
      )}
      <div
        className={`
          max-w-[84%] p-3.5 rounded-2xl leading-relaxed whitespace-pre-wrap
          ${bubbleClasses}
        `}
      >
        <div className="font-body text-xs">{message.text}</div>
        <div
          className={`text-[9px] mt-1.5 font-mono text-right ${isBot ? 'text-ceramic-slate/50' : 'text-ceramic-cream/60'
            }`}
        >
          {message.time}
        </div>

        {/* Post-bot suggestions */}
        {message.suggestions && message.suggestions.length > 0 && isBot && (
          <div className="mt-2.5 flex flex-wrap gap-1.5 pt-2 border-t border-ceramic-border/50">
            {message.suggestions.map((s, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSelectPrompt && onSelectPrompt(s)}
                className="text-[10.5px] font-mono px-2.5 py-1 rounded-md bg-ceramic-cream hover:border-ceramic-terracotta hover:text-ceramic-charcoal text-ceramic-slate border border-ceramic-border transition-all duration-200 active:scale-95 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-1"
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function LoadingDots() {
  return (
    <div className="animate-message-in flex gap-2.5 items-center text-ceramic-slate text-xs">
      <div className="w-6 h-6 rounded-lg bg-ceramic-terracotta text-ceramic-paper flex-shrink-0 flex items-center justify-center text-[10px] font-editorial font-bold shadow-paper">
        T
      </div>
      <div className="bg-ceramic-paper px-3 py-2.5 rounded-xl border border-ceramic-border flex items-center gap-1.5 shadow-paper">
        <span className="typing-dot h-1.5 w-1.5 bg-ceramic-slate rounded-full" />
        <span className="typing-dot h-1.5 w-1.5 bg-ceramic-slate rounded-full" style={{ animationDelay: '0.18s' }} />
        <span className="typing-dot h-1.5 w-1.5 bg-ceramic-slate rounded-full" style={{ animationDelay: '0.36s' }} />
      </div>
    </div>
  );
}
