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

import React from 'react';
import { useDesign } from '../contexts/DesignContext';
import { useNavigation } from '../contexts/NavigationContext';
import PageShell, { PageHeader } from '../components/PageShell';
import { useReveal, useParallax, useMagnetic } from '../motion';
import Icon from '../ui/Icon';

const PROCESS_STEPS = [
  {
    tab: 'ai-creator',
    title: 'Dựng hình học & tỉ lệ phôi',
    body: 'Tính toán chiều cao, đường kính miệng và độ dày thành gốm 5–7mm qua 6 góc chiếu trực giao. Người làm gốm tính trước tỷ lệ co ngót 9–11% của đất Tân Vạn để khi nung chín sản phẩm không bị méo lệch.',
    cta: 'Mở phòng phác thảo bản vẽ',
  },
  {
    tab: 'studio-3d',
    title: 'Vạch rãnh khắc & Phối men màu',
    body: 'Dùng mũi sắt vạch rãnh sâu khi đất còn ẩm se mặt. Từng đường rãnh giữ vai trò như bờ đê ngăn các dòng men Vert de Biên Hòa, men đá đỏ Bửu Long và men vàng hoàng yến không chảy tràn lẫn vào nhau khi nhiệt độ lò dâng cao.',
    cta: 'Vào xưởng phối men 3D',
  },
  {
    tab: 'schedule',
    title: 'Ủ lửa trong lò rồng 36 giờ',
    body: 'Lò bầu Tân Vạn xây dốc theo triền đất ven sông, đốt củi cao su liên tục suốt 36 giờ. Người thợ nhìn qua lỗ giòi quan sát ngọn lửa trắng để biết khi nào men trổ bông tự nhiên rồi mới ngưng củi ủ lò.',
    cta: 'Xem lịch hẹn & Đặt chế tác',
  },
];

const FEATURED = [
  {
    title: 'Đôn Voi Men Xanh Đồng',
    price: '1.850.000đ',
    alt: 'Đôn voi gốm men xanh đồng Biên Hòa',
    image: 'https://images.unsplash.com/photo-1581783342308-f792dbdd27c5?auto=format&fit=crop&w=600&q=80',
    badge: 'PARIS 1925',
    body: 'Tượng voi mang hoa văn cúc dây và hoa sen lá lật, biểu tượng từng đạt giải danh dự tại triển lãm Quốc tế Paris năm 1925.',
    spec: 'Nung củi 36h',
    action: { label: 'Xem chi tiết tác phẩm', tab: 'gallery' },
  },
  {
    title: 'Bình Hoa Cúc Dây Chạm Lộng',
    price: '920.000đ',
    alt: 'Bình hoa cúc dây chạm lộng',
    image: 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=600&q=80',
    badge: 'CHAMPLEVÉ',
    body: 'Dáng bình tròn nở, bề mặt khắc chìm hoa cúc dây champlevé lộng men Vert de Biên Hòa kết hợp men vàng hoàng yến và men đá đỏ.',
    spec: 'Thành gốm 6mm',
    action: { label: 'Phối men mẫu này', model: 'vase' },
  },
  {
    title: 'Bát Trà Men Đá Đỏ Bửu Long',
    price: '210.000đ',
    alt: 'Bát trà men đá đỏ Bửu Long',
    image: 'https://images.unsplash.com/photo-1610701596007-11502861dcfa?auto=format&fit=crop&w=600&q=80',
    badge: 'GỐM MỘC NAM BỘ',
    body: 'Dáng bát đầm tay, nung củi lò rồng giữ trọn độ mộc của đất sét pha quặng đá ong, tôn vinh sắc nâu đỏ bazan nguyên bản phương Nam.',
    spec: 'Đường kính 13cm',
    action: { label: 'Phối men mẫu này', model: 'bowl' },
  },
];

export default function HomeScreen() {
  const revealRef = useReveal({ stagger: 90 });
  const heroImageRef = useParallax(null, { strength: 34 });
  const ctaRef = useMagnetic({ max: 6, scale: 1.015 });
  const { setModelType, activateStudioDesign } = useDesign();
  const { setActiveTab } = useNavigation();

  const handleSelectFeaturedModel = (modelType) => {
    if (setModelType) {
      setModelType(modelType);
    }
    if (activateStudioDesign) {
      activateStudioDesign();
    }
    setActiveTab('studio-3d');
  };

  return (
    <div ref={revealRef} className="w-full bg-ceramic-paper text-ceramic-charcoal font-body">
      <PageShell className="border-b border-ceramic-border py-14 lg:py-20">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-14">
          <div className="space-y-6 lg:col-span-7">
            <div className="space-y-3">
              <h1 data-reveal-step="0" className="mask-reveal font-editorial text-4xl font-bold leading-[1.08] tracking-tight text-ceramic-charcoal sm:text-5xl xl:text-6xl">
                Gốm men xanh đồng Biên Hòa bên bờ sông Đồng Nai
              </h1>
              <p data-reveal-step="1" className="reveal font-editorial text-xl italic leading-snug text-ceramic-terracotta sm:text-2xl">
                Từ lối khắc champlevé thời Trường Mỹ nghệ Biên Hòa 1903 đến những mẻ nung củi trong lò rồng Tân Vạn.
              </p>
            </div>

            <p data-reveal-step="2" className="reveal max-w-2xl text-sm leading-relaxed text-ceramic-slate sm:text-base">
              Ở Tân Vạn, người thợ giữ thói quen lấy đất sét phù sa từ bãi bồi ven sông Đồng Nai, ủ qua mùa mưa rồi lọc sạch sạn trước khi lên bàn xoay. Men xanh đồng pha từ gỉ đồng và tro rơm nếp, đưa vào lò rồng đốt củi cao su suốt 36 giờ để men tự biến hóa. Bạn có thể tự dựng bản vẽ trực giao để tính độ dày thành gốm, thử men màu trên bàn xoay 3D, hoặc gửi mẫu để thợ xưởng tiện phôi theo kích thước mong muốn.
            </p>

            <div data-reveal-step="3" className="reveal flex flex-wrap items-center gap-3.5 pt-2">
              <button
                ref={ctaRef}
                type="button"
                onClick={() => setActiveTab('ai-creator')}
                className="sheen group flex items-center gap-2 rounded-xl bg-ceramic-terracotta px-5 py-3 text-xs font-medium tracking-wide text-ceramic-paper shadow-paper transition-all duration-200 hover:-translate-y-0.5 hover:bg-ceramic-terracotta/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 active:scale-[0.98]"
              >
                <span>Phác thảo bản vẽ dáng gốm</span>
                <Icon name="arrowRight" size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
              </button>

              <button
                type="button"
                onClick={() => handleSelectFeaturedModel('vase')}
                className="rounded-xl border border-ceramic-border bg-ceramic-paper px-5 py-3 text-xs font-medium tracking-wide text-ceramic-charcoal shadow-paper transition-all duration-200 hover:-translate-y-0.5 hover:border-ceramic-terracotta hover:bg-ceramic-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 active:scale-[0.98]"
              >
                <span>Thử men trên bàn xoay 3D</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('gallery')}
                className="link-sweep inline-flex items-center gap-1.5 px-3.5 py-3 text-xs font-medium text-ceramic-slate transition-colors hover:text-ceramic-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 rounded"
              >
                <span>Xem thư viện phôi gốm</span>
                <Icon name="arrowRight" size={14} />
              </button>
            </div>

            <div data-reveal-step="4" className="reveal grid grid-cols-1 gap-3 border-t border-ceramic-border/60 pt-4 text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-ceramic-border/50 bg-ceramic-cream/40 p-3 transition-colors duration-200 hover:border-ceramic-terracotta/50">
                <div className="font-semibold text-ceramic-charcoal">Đất sét xám Tân Vạn</div>
                <div className="mt-0.5 text-[11px] text-ceramic-slate">Dẻo dai, lọc 3 tầng bể, co ngót 9–11%</div>
              </div>
              <div className="rounded-lg border border-ceramic-border/50 bg-ceramic-cream/40 p-3 transition-colors duration-200 hover:border-ceramic-terracotta/50">
                <div className="font-semibold text-ceramic-charcoal">Rãnh khắc champlevé</div>
                <div className="mt-0.5 text-[11px] text-ceramic-slate">Vạch khi đất ẩm se, ngăn các mảng men loang</div>
              </div>
              <div className="rounded-lg border border-ceramic-border/50 bg-ceramic-cream/40 p-3 transition-colors duration-200 hover:border-ceramic-terracotta/50">
                <div className="font-semibold text-ceramic-charcoal">Men Vert de Biên Hòa</div>
                <div className="mt-0.5 text-[11px] text-ceramic-slate">Oxit đồng & tro rơm nếp, nung củi 1.220°C</div>
              </div>
            </div>
          </div>

          <div className="reveal stagger-2 lg:col-span-5">
            <div className="relative">
              <span
                aria-hidden="true"
                className="ink-spread pointer-events-none absolute -inset-6 rounded-full border border-ceramic-terracotta/25 sm:-inset-8"
              />
              <div className="hover-lift relative overflow-hidden rounded-2xl border border-ceramic-border bg-ceramic-paper shadow-paper">
                <div className="relative aspect-[8/9] overflow-hidden bg-ceramic-cream">
                  <div ref={heroImageRef} className="absolute inset-x-0 -inset-y-[10%] will-change-transform">
                    <img
                      src="https://cdnmedia.baotintuc.vn/Upload/rGkvwNpj74Z1EcpzQ6ltA/files/2024/06/tuan1/gom-3624(1).jpg"
                      alt="Bình gốm khắc chìm hoa cúc dây Biên Hòa"
                      className="h-full w-full object-cover object-center"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </PageShell>

      <PageShell className="border-b border-ceramic-border py-14 lg:py-20">
        <PageHeader
          className="reveal mb-12 border-b-0 pb-0"
          eyebrow="Quy trình tạo tác"
          title="Ba công đoạn từ bản vẽ đến mẻ lò"
          dek="Từ bản vẽ trực giao trên máy đến bàn tay thợ gọt đất bên bờ sông Đồng Nai."
        />

        <div className="mt-10 grid grid-cols-1 gap-6 lg:gap-8 md:grid-cols-3">
          {PROCESS_STEPS.map((step, index) => (
            <div key={step.title} className="reveal" data-reveal-step={index}>
              <div
                onClick={() => setActiveTab(step.tab)}
                className="hover-lift group flex h-full cursor-pointer flex-col justify-between rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 shadow-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta"
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveTab(step.tab);
                  }
                }}
              >
                <div className="space-y-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-ceramic-border bg-ceramic-cream font-editorial text-lg font-bold text-ceramic-terracotta transition-all duration-300 group-hover:-translate-y-0.5 group-hover:bg-ceramic-terracotta group-hover:text-ceramic-paper">
                    {index + 1}
                  </div>
                  <div>
                    <h3 className="font-editorial text-xl font-bold text-ceramic-charcoal transition-colors group-hover:text-ceramic-terracotta">
                      {step.title}
                    </h3>
                    <p className="mt-2.5 text-xs leading-relaxed text-ceramic-slate sm:text-sm">
                      {step.body}
                    </p>
                  </div>
                </div>
                <div className="mt-6 flex items-center border-t border-ceramic-border/60 pt-6 text-xs font-medium text-ceramic-terracotta">
                  <span>{step.cta}</span>
                  <Icon name="arrowRight" size={14} className="ml-1.5 transition-transform duration-200 group-hover:translate-x-1" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </PageShell>

      <PageShell className="border-b border-ceramic-border py-14 lg:py-20">
        <PageHeader
          className="reveal mb-10"
          eyebrow="Di sản tạo hình"
          title="Các dáng gốm tiêu biểu của xưởng"
          dek="Những mẫu phôi gắn liền với lịch sử Trường Mỹ nghệ Biên Hòa và lò gốm ven sông Đồng Nai."
          actions={
            <button
              type="button"
              onClick={() => setActiveTab('gallery')}
              className="link-sweep inline-flex items-center gap-1.5 text-xs font-semibold text-ceramic-terracotta transition-colors hover:text-ceramic-terracotta/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 rounded"
            >
              <span>Xem tất cả phôi mẫu trong kho</span>
              <Icon name="arrowRight" size={14} />
            </button>
          }
        />

        <div className="grid grid-cols-1 gap-6 lg:gap-8 md:grid-cols-3">
          {FEATURED.map((item, index) => (
            <article key={item.title} className="reveal" data-reveal-step={index}>
              <div className="hover-lift sheen group flex h-full flex-col overflow-hidden rounded-2xl border border-ceramic-border bg-ceramic-paper shadow-paper">
                <div className="relative aspect-[4/3] overflow-hidden bg-ceramic-cream">
                  <img
                    src={item.image}
                    alt={item.alt}
                    className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
                  />
                  <span className="absolute left-3 top-3 rounded-md bg-ceramic-charcoal/80 px-2 py-0.5 font-mono text-[10px] text-ceramic-paper">
                    {item.badge}
                  </span>
                </div>
                <div className="flex flex-1 flex-col justify-between space-y-3 p-5">
                  <div>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="font-editorial text-xl font-bold text-ceramic-charcoal">
                        {item.title}
                      </h3>
                      <span className="whitespace-nowrap font-mono text-xs font-semibold text-ceramic-terracotta">
                        {item.price}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-ceramic-slate">
                      {item.body}
                    </p>
                  </div>
                  <div className="flex items-center justify-between border-t border-ceramic-border/60 pt-3 text-xs">
                    <span className="font-mono text-[11px] text-ceramic-slate">{item.spec}</span>
                    <button
                      type="button"
                      onClick={() =>
                        item.action.tab
                          ? setActiveTab(item.action.tab)
                          : handleSelectFeaturedModel(item.action.model)
                      }
                      className="link-sweep font-medium text-ceramic-terracotta hover:text-ceramic-terracotta/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 rounded"
                    >
                      {item.action.label}
                    </button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </PageShell>

      <section className="bg-ceramic-cream/50 py-14 lg:py-20">
        <PageShell>
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-14">
            <div data-reveal-step="0" className="reveal space-y-6 lg:col-span-7">
              <div className="font-mono text-[11px] uppercase tracking-wider text-ceramic-terracotta">
                Ghé thăm xưởng gốm
              </div>

              <h2 className="font-editorial text-3xl font-bold leading-tight text-ceramic-charcoal sm:text-4xl">
                Lò gốm bên bờ sông Đồng Nai
              </h2>

              <p className="text-sm leading-relaxed text-ceramic-slate sm:text-base">
                Dọc theo khúc sông Tân Vạn, những xưởng gốm gia đình vẫn duy trì lò rồng nung củi qua nhiều thế hệ. Ghe thuyền chở đất sét phù sa cập bến từ hạ lưu, củi cao su xếp thành từng đống dài chờ ngày nổi lửa. Nếu bạn muốn tự tay nặn đất và cảm nhận độ trơn mịn của bàn xoay, xưởng luôn mở cửa đón khách vào mỗi dịp cuối tuần.
              </p>

              <div className="grid grid-cols-1 gap-4 pt-3 text-xs sm:grid-cols-2">
                <div className="rounded-xl border border-ceramic-border bg-ceramic-paper p-4">
                  <div className="font-semibold text-ceramic-charcoal">Địa chỉ xưởng Tân Vạn</div>
                  <div className="mt-1 leading-relaxed text-ceramic-slate">
                    Bờ kè sông Đồng Nai, phường Tân Vạn, thành phố Biên Hòa
                  </div>
                </div>
                <div className="rounded-xl border border-ceramic-border bg-ceramic-paper p-4">
                  <div className="font-semibold text-ceramic-charcoal">Thời gian mở cửa</div>
                  <div className="mt-1 leading-relaxed text-ceramic-slate">
                    Thứ Bảy và Chủ Nhật: 8:30 sáng – 16:30 chiều
                  </div>
                </div>
              </div>
            </div>

            <div className="reveal stagger-2 lg:col-span-5">
              <div className="hover-lift space-y-5 rounded-2xl border border-ceramic-border bg-ceramic-paper p-6 shadow-paper sm:p-8">
                <div className="flex items-center justify-between border-b border-ceramic-border/60 pb-3">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-ceramic-terracotta">
                    Buổi học nặn gốm
                  </span>
                  <span className="font-mono text-[11px] text-ceramic-slate">Kèm 1-kèm-1</span>
                </div>

                <div>
                  <h3 className="font-editorial text-2xl font-bold text-ceramic-charcoal">
                    Tự tay vuốt phôi & Khắc chìm hoa văn
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-ceramic-slate">
                    Nghệ nhân xưởng hướng dẫn từng thao tác: từ vỗ đất, lấy tâm trên bàn xoay, vuốt thành gốm đến dùng mũi dao sắt vạch nét rãnh champlevé.
                  </p>
                </div>

                <div className="space-y-2 border-t border-ceramic-border/60 pt-2 font-mono text-[11px] text-ceramic-slate">
                  <div className="flex justify-between py-1">
                    <span>Thời lượng:</span>
                    <span className="font-medium text-ceramic-charcoal">120 phút bên bàn xoay</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span>Vật liệu:</span>
                    <span className="font-medium text-ceramic-charcoal">Đất sét xám Tân Vạn không giới hạn</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span>Sau khi xong:</span>
                    <span className="font-medium text-ceramic-terracotta">Xưởng tráng men xanh đồng & nung giao tận nhà</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('schedule')}
                  className="sheen group inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-ceramic-terracotta py-3.5 text-center text-xs font-medium tracking-wide text-ceramic-paper shadow-paper transition-all duration-200 hover:-translate-y-0.5 hover:bg-ceramic-terracotta/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ceramic-terracotta focus-visible:ring-offset-2 active:scale-[0.98]"
                >
                  <span>Đặt lịch hẹn trải nghiệm tại xưởng Tân Vạn</span>
                  <Icon name="arrowRight" size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>
              </div>
            </div>
          </div>
        </PageShell>
      </section>
    </div>
  );
}
