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

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigation } from '../contexts/NavigationContext';
import { NEWSROOM_FALLBACK, NEWSROOM_TYPES } from '../data/newsroom';
import { scrollToTop } from '../motion/scrollToTop';
import { useReveal } from '../motion';
import Icon from '../ui/Icon';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';
const READ_KEY = 'gomviet_newsroom_read';
const SEEN_KEY = 'gomviet_newsroom_seen';

const TYPE_ORDER = ['heritage', 'workshop', 'kiln'];

function loadReadSlugs() {
  try {
    const raw = window.localStorage.getItem(READ_KEY);
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string') : [];
  } catch (_) {
    return [];
  }
}

function formatDate(iso, withWeekday = false) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('vi-VN', withWeekday
    ? { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }
    : { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function typeLabel(type) {
  return NEWSROOM_TYPES[type]?.label || type;
}

export default function NewsroomScreen() {
  const { setActiveTab } = useNavigation();

  const [articles, setArticles] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [usingFallback, setUsingFallback] = useState(false);
  const [typeFilter, setTypeFilter] = useState('all');

  const [selectedSlug, setSelectedSlug] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  const [readSlugs, setReadSlugs] = useState(() => loadReadSlugs());

  const listRevealRef = useReveal({ stagger: 80 }, [typeFilter, isLoading, articles.length]);
  const detailRevealRef = useReveal({ stagger: 70 }, [selectedSlug, detailLoading]);

  const markRead = useCallback((slug) => {
    setReadSlugs((prev) => {
      if (prev.includes(slug)) return prev;
      const next = [...prev, slug];
      try {
        window.localStorage.setItem(READ_KEY, JSON.stringify(next));
      } catch (_) {}
      return next;
    });
  }, []);

  const markAllRead = () => {
    const all = articles.map((a) => a.slug);
    const next = Array.from(new Set([...readSlugs, ...all]));
    setReadSlugs(next);
    try {
      window.localStorage.setItem(READ_KEY, JSON.stringify(next));
    } catch (_) {}
  };

  const loadList = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/announcements?limit=50`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      const data = Array.isArray(payload?.data) ? payload.data : [];
      setArticles(data);
      setUsingFallback(false);
    } catch (_) {
      if (NEWSROOM_FALLBACK.length > 0) {
        setArticles(NEWSROOM_FALLBACK);
        setUsingFallback(true);
      } else {
        setArticles([]);
        setError('Không kết nối được máy chủ bảng tin. Kiểm tra kết nối rồi thử lại.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SEEN_KEY, '1');
    } catch (_) {}
  }, []);

  const openArticle = async (article) => {
    setSelectedSlug(article.slug);
    setDetail(article.body ? article : null);
    setDetailError(null);
    markRead(article.slug);
    scrollToTop();

    if (article.body) return;

    setDetailLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/announcements/${encodeURIComponent(article.slug)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (!payload?.data) throw new Error('empty');
      setDetail(payload.data);
    } catch (_) {
      const cached = NEWSROOM_FALLBACK.find((a) => a.slug === article.slug);
      if (cached?.body) {
        setDetail(cached);
      } else {
        setDetailError('Không tải được nội dung bài viết. Kiểm tra kết nối rồi thử lại.');
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const closeArticle = () => {
    setSelectedSlug(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
    scrollToTop();
  };

  const sorted = useMemo(
    () => [...articles].sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt)),
    [articles]
  );

  const hero = sorted[0];
  const rest = sorted.slice(1);

  const filtered = typeFilter === 'all'
    ? sorted
    : sorted.filter((a) => a.type === typeFilter);

  const showHero = typeFilter === 'all' && Boolean(hero);
  const gridArticles = selectedSlug ? [] : (typeFilter === 'all' ? rest : filtered);

  const related = useMemo(
    () => sorted.filter((a) => a.slug !== selectedSlug).slice(0, 3),
    [sorted, selectedSlug]
  );

  if (selectedSlug) {
    const current = detail || articles.find((a) => a.slug === selectedSlug);

    return (
      <div ref={detailRevealRef} className="swap-enter w-full bg-ceramic-paper text-ceramic-charcoal font-body">
        <div className="w-full max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-12 py-8 lg:py-12 space-y-10">
          <button
            type="button"
            onClick={closeArticle}
            className="reveal group inline-flex items-center gap-2 rounded-lg text-xs font-mono uppercase tracking-wider text-ceramic-slate hover:text-ceramic-terracotta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
          >
            <Icon name="arrowLeft" size={14} className="transition-transform duration-200 group-hover:-translate-x-1" />
            <span>Về bảng tin</span>
          </button>

          {detailLoading && (
            <div className="max-w-3xl space-y-4">
              <div className="skeleton h-4 w-32 rounded" />
              <div className="skeleton h-10 w-full rounded" />
              <div className="skeleton h-10 w-2/3 rounded" />
              <div className="skeleton h-64 w-full rounded-xl" />
              <div className="skeleton h-4 w-full rounded" />
              <div className="skeleton h-4 w-5/6 rounded" />
            </div>
          )}

          {!detailLoading && detailError && (
            <div className="animate-slide-down border border-dashed border-ceramic-border p-8 max-w-xl">
              <p className="text-sm text-ceramic-slate">{detailError}</p>
              <button
                type="button"
                onClick={() => current && openArticle(current)}
                className="mt-4 px-4 py-2 rounded-xl bg-ceramic-terracotta text-ceramic-paper text-xs font-mono uppercase tracking-wider transition-all duration-200 hover:bg-ceramic-terracotta/90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
              >
                Thử lại
              </button>
            </div>
          )}

          {!detailLoading && !detailError && current && (
            <article className="max-w-3xl space-y-6">
              <header className="reveal space-y-3 border-b border-ceramic-border pb-6">
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono uppercase tracking-wider text-ceramic-slate">
                  <span className="px-2 py-0.5 border border-ceramic-border text-ceramic-terracotta">
                    {typeLabel(current.type)}
                  </span>
                  <span>{formatDate(current.publishedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{current.readMinutes} phút đọc</span>
                </div>
                <h1 className="font-editorial text-3xl sm:text-4xl lg:text-5xl font-bold leading-tight text-ceramic-charcoal">
                  {current.title}
                </h1>
                <p className="font-editorial text-xl italic text-ceramic-terracotta leading-snug">
                  {current.dek}
                </p>
                <p className="text-[11px] font-mono uppercase tracking-wider text-ceramic-slate">
                  {current.author}
                </p>
              </header>

              {current.image && (
                <div className="reveal group aspect-[16/9] overflow-hidden border border-ceramic-border bg-ceramic-cream" data-reveal-step="1">
                  <img
                    src={current.image}
                    alt={current.title}
                    loading="lazy"
                    className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                  />
                </div>
              )}

              <div className="space-y-8">
                {(current.body || []).map((section, i) => (
                  <section key={i} className="reveal space-y-3" data-reveal-step={Math.min(i + 1, 6)}>
                    {section.heading && (
                      <h2 className="font-editorial text-2xl font-bold text-ceramic-charcoal">
                        {section.heading}
                      </h2>
                    )}
                    {section.paragraphs?.map((p, j) => (
                      <p key={j} className="text-sm sm:text-base leading-relaxed text-ceramic-slate">
                        {p}
                      </p>
                    ))}
                  </section>
                ))}
              </div>

              {current.tags?.length > 0 && (
                <div className="reveal flex flex-wrap items-center gap-2 pt-4 border-t border-ceramic-border">
                  {current.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2.5 py-1 border border-ceramic-border text-[10px] font-mono uppercase tracking-wider text-ceramic-slate transition-colors hover:border-ceramic-terracotta hover:text-ceramic-terracotta"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="reveal hover-lift border border-ceramic-border bg-ceramic-paper p-6 sm:p-8 space-y-3">
                <p className="text-[11px] font-mono uppercase tracking-wider text-ceramic-terracotta">
                  Từ bảng tin đến bàn xoay
                </p>
                <h2 className="font-editorial text-2xl font-bold text-ceramic-charcoal">
                  Muốn tự tay khắc một mẻ gốm?
                </h2>
                <p className="text-sm text-ceramic-slate leading-relaxed">
                  Xưởng mở ca workshop 2,5 giờ vào cuối tuần, phôi đất Tân Vạn và bảng men xanh đồng đã chuẩn bị sẵn.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('schedule')}
                  className="group inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-ceramic-terracotta hover:bg-ceramic-terracotta/90 text-ceramic-paper text-xs font-medium tracking-wide transition-all duration-200 shadow-paper active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                >
                  <span>Đặt lịch workshop</span>
                  <Icon name="arrowRight" size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>
              </div>
            </article>
          )}

          {related.length > 0 && (
            <section className="space-y-4 pt-6 border-t border-ceramic-border">
              <h2 className="font-editorial text-2xl font-bold text-ceramic-charcoal">Đọc tiếp</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {related.map((a, index) => (
                  <div key={a.slug} className="reveal h-full" data-reveal-step={index}>
                    <ArticleCard
                      article={a}
                      unread={!readSlugs.includes(a.slug)}
                      onOpen={() => openArticle(a)}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  return (
    <div ref={listRevealRef} className="w-full bg-ceramic-paper text-ceramic-charcoal font-body">
      <div className="w-full max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-12 py-8 lg:py-12 space-y-10">

        <header className="reveal border-b-2 border-ceramic-charcoal pb-4 space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-ceramic-terracotta">
                Xưởng Gốm Sáng Tạo Biên Hòa
              </p>
              <h1 className="font-editorial text-4xl sm:text-5xl lg:text-6xl font-bold uppercase tracking-tight text-ceramic-charcoal leading-none mt-1.5">
                Bảng tin xưởng
              </h1>
            </div>
            <div className="text-right font-mono text-[11px] uppercase tracking-wider text-ceramic-slate space-y-1">
              <div>{formatDate(new Date().toISOString(), true)}</div>
              <div className="text-ceramic-terracotta">SỐ 01</div>
            </div>
          </div>
          <p className="text-sm text-ceramic-slate leading-relaxed max-w-3xl">
            Ghi chép từ làng gốm Tân Vạn: chuyện nghề, lịch mở lò và những buổi workshop bên bờ sông Đồng Nai.
          </p>
          {usingFallback && (
            <p className="animate-slide-down text-[11px] font-mono text-ceramic-slate pt-1">
              Đang xem bản lưu ngoại tuyến
            </p>
          )}
        </header>

        {isLoading && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-7 aspect-[16/10] skeleton border border-ceramic-border" />
              <div className="lg:col-span-5 space-y-4">
                <div className="h-3 skeleton w-24 rounded" />
                <div className="h-8 skeleton w-full rounded" />
                <div className="h-8 skeleton w-4/5 rounded" />
                <div className="h-4 skeleton w-full rounded" />
                <div className="h-4 skeleton w-3/4 rounded" />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[0, 1, 2].map((i) => (
                <div key={i} className="border border-ceramic-border">
                  <div className="aspect-[16/10] skeleton border-b border-ceramic-border" />
                  <div className="p-5 space-y-3">
                    <div className="h-3 skeleton w-20 rounded" />
                    <div className="h-5 skeleton w-5/6 rounded" />
                    <div className="h-3 skeleton w-full rounded" />
                    <div className="h-3 skeleton w-2/3 rounded" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {!isLoading && error && (
          <div className="animate-slide-down border border-dashed border-ceramic-border p-10 text-center max-w-xl mx-auto">
            <h2 className="font-editorial text-xl font-bold text-ceramic-charcoal">Chưa tải được bảng tin</h2>
            <p className="text-xs text-ceramic-slate mt-1.5">{error}</p>
            <button
              type="button"
              onClick={loadList}
              className="mt-4 px-4 py-2 rounded-xl border border-ceramic-terracotta text-ceramic-terracotta text-xs font-mono uppercase tracking-wider hover:bg-ceramic-terracotta hover:text-ceramic-paper transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
            >
              Thử lại
            </button>
          </div>
        )}

        {!isLoading && !error && (
          <>
            {showHero && (
              <section
                aria-label="Bài mới nhất"
                className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start"
              >
                <button
                  type="button"
                  onClick={() => openArticle(hero)}
                  className="reveal hover-lift lg:col-span-7 block text-left group rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                >
                  <div className="aspect-[16/10] overflow-hidden border border-ceramic-border bg-ceramic-cream">
                    <img
                      src={hero.image}
                      alt={hero.title}
                      className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.035]"
                    />
                  </div>
                </button>

                <div className="reveal lg:col-span-5 space-y-4" data-reveal-step="1">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono uppercase tracking-wider text-ceramic-slate">
                    <span className="px-2 py-0.5 bg-ceramic-terracotta text-ceramic-paper">
                      {typeLabel(hero.type)}
                    </span>
                    <span>{formatDate(hero.publishedAt)}</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => openArticle(hero)}
                    className="block text-left rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    <h2 className="font-editorial text-3xl sm:text-4xl lg:text-5xl font-bold leading-[1.1] text-ceramic-charcoal hover:text-ceramic-terracotta transition-colors duration-200">
                      {hero.title}
                    </h2>
                  </button>

                  <p className="font-editorial text-lg sm:text-xl italic text-ceramic-terracotta leading-snug">
                    {hero.dek}
                  </p>

                  <p className="text-sm text-ceramic-slate leading-relaxed">
                    {hero.excerpt}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono uppercase tracking-wider text-ceramic-slate pt-2 border-t border-ceramic-border">
                    <span>{hero.author}</span>
                    <span aria-hidden="true">·</span>
                    <span>{hero.readMinutes} phút đọc</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => openArticle(hero)}
                    className="group inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-ceramic-border text-xs font-medium text-ceramic-charcoal hover:border-ceramic-terracotta hover:text-ceramic-terracotta transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                  >
                    <span>Đọc bài</span>
                    <Icon name="arrowRight" size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                  </button>
                </div>
              </section>
            )}

            <div className="reveal flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-ceramic-border pb-3">
              <div
                className="flex flex-wrap items-center gap-2"
                role="tablist"
                aria-label="Lọc loại bài viết"
              >
                {[{ id: 'all', label: 'Tất cả' }, ...TYPE_ORDER.map((t) => ({ id: t, label: typeLabel(t) }))].map((tab) => {
                  const isActive = typeFilter === tab.id;
                  const count = tab.id === 'all' ? sorted.length : sorted.filter((a) => a.type === tab.id).length;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setTypeFilter(tab.id)}
                      className={`
                        px-3.5 py-1.5 rounded-xl text-xs transition-all duration-200 font-mono flex items-center gap-2 border active:scale-95
                        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2
                        ${isActive
                          ? 'bg-ceramic-terracotta text-ceramic-paper border-ceramic-terracotta font-medium shadow-paper'
                          : 'bg-ceramic-paper text-ceramic-slate border-ceramic-border hover:-translate-y-0.5 hover:border-ceramic-terracotta hover:text-ceramic-charcoal'
                        }
                      `}
                    >
                      <span>{tab.label}</span>
                      <span className={`text-[10px] ${isActive ? 'text-ceramic-cream/80' : 'text-ceramic-slate/60'}`}>
                        [{String(count).padStart(2, '0')}]
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={markAllRead}
                className="self-start sm:self-auto text-[11px] font-mono uppercase tracking-wider text-ceramic-slate hover:text-ceramic-terracotta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 rounded"
              >
                Đánh dấu tất cả đã đọc
              </button>
            </div>

            {gridArticles.length > 0 && (
              <div key={typeFilter} className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
                {gridArticles.map((a, index) => (
                  <div key={a.slug} className="reveal h-full" data-reveal-step={index % 8}>
                    <ArticleCard
                      article={a}
                      unread={!readSlugs.includes(a.slug)}
                      onOpen={() => openArticle(a)}
                    />
                  </div>
                ))}
              </div>
            )}

            {gridArticles.length === 0 && (
              <div className="animate-scale-in text-center py-20 border border-dashed border-ceramic-border p-8">
                <h3 className="font-editorial text-lg font-bold text-ceramic-charcoal">
                  Chưa có bài trong mục này
                </h3>
                <p className="text-xs text-ceramic-slate mt-1">
                  Chọn mục khác hoặc quay lại xem toàn bộ bảng tin.
                </p>
                <button
                  type="button"
                  onClick={() => setTypeFilter('all')}
                  className="mt-4 px-4 py-2 rounded-xl border border-ceramic-terracotta text-ceramic-terracotta text-xs font-mono uppercase tracking-wider hover:bg-ceramic-terracotta hover:text-ceramic-paper transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
                >
                  Xem tất cả
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ArticleCard({ article, unread, onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="hover-lift group text-left h-full w-full border border-ceramic-border bg-ceramic-paper shadow-paper flex flex-col overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2"
    >
      <div className="aspect-[16/10] overflow-hidden bg-ceramic-cream border-b border-ceramic-border">
        {article.image && (
          <img
            src={article.image}
            alt={article.title}
            loading="lazy"
            className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
          />
        )}
      </div>

      <div className="p-5 space-y-3 flex-1 flex flex-col">
        <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-ceramic-slate">
          <span className="text-ceramic-terracotta">{typeLabel(article.type)}</span>
          <span aria-hidden="true">·</span>
          <span>{formatDate(article.publishedAt)}</span>
          {unread && (
            <span
              className="ml-auto w-1.5 h-1.5 rounded-full bg-ceramic-terracotta animate-pulse"
              title="Chưa đọc"
              aria-label="Chưa đọc"
            />
          )}
        </div>

        <h3 className={`font-editorial text-lg leading-snug text-ceramic-charcoal transition-colors duration-200 group-hover:text-ceramic-terracotta ${unread ? 'font-bold' : 'font-semibold'}`}>
          {article.title}
        </h3>

        <p className="text-xs text-ceramic-slate leading-relaxed line-clamp-3">
          {article.excerpt || article.dek}
        </p>

        <div className="mt-auto pt-3 border-t border-ceramic-border text-[10px] font-mono uppercase tracking-wider text-ceramic-slate flex items-center justify-between transition-colors group-hover:border-ceramic-terracotta/40">
          <span>{article.author}</span>
          <span>{article.readMinutes} phút</span>
        </div>
      </div>
    </button>
  );
}
