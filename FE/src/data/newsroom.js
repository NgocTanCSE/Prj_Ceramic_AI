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

// Dữ liệu dự phòng cho Bảng tin khi backend không phản hồi.
export const NEWSROOM_TYPES = {
  heritage: { label: 'Di sản & Làng nghề' },
  workshop: { label: 'Sự kiện Workshop' },
  kiln: { label: 'Lò nung & Mẻ gốm' },
};

export const NEWSROOM_FALLBACK = [
  {
    slug: 'truong-my-nghe-bien-hoa-1903',
    title: 'Trường Mỹ nghệ Biên Hòa 1903 và thế hệ thợ mở lò ở Tân Vạn',
    dek: 'Ngôi trường dạy nghề đầu tiên ở Đông Dương đặt nền cho kỹ thuật khắc chìm và bảng men màu mà các lò Tân Vạn còn giữ tới hôm nay.',
    type: 'heritage',
    publishedAt: '2026-12-06T09:00:00+07:00',
    readMinutes: 8,
    author: 'Biên tập Gốm Việt',
    image: 'https://images.unsplash.com/photo-1493106641515-6b5631de4bb9?auto=format&fit=crop&w=1200&q=80',
    tags: ['Biên Hòa 1903', 'lịch sử làng nghề', 'Tân Vạn'],
    excerpt: 'Năm 1903, Trường Mỹ nghệ Biên Hòa được lập trên khu đất gần bờ sông Đồng Nai, cách chợ Biên Hòa chừng vài cây số. Đây là một trong những',
    body: [
      {
        heading: 'Một xưởng dạy nghề mọc bên bờ sông',
        paragraphs: [
          'Năm 1903, Trường Mỹ nghệ Biên Hòa được lập trên khu đất gần bờ sông Đồng Nai, cách chợ Biên Hòa chừng vài cây số. Đây là một trong những trường dạy nghề sớm nhất ở Đông Dương, nhận cả học trò người Việt lẫn người Hoa, dạy từ vẽ mẫu, nặn tay đến tráng men và đốt lò.',
          'Sau khi trường giải thể, nhiều người học nghề mang khuôn đúc, dao trổ và sổ ghi công thức men về mở lò riêng. Xưởng Tân Vạn là nơi tập trung dày nhất, làm theo lô nhỏ và dùng chung người canh lửa.'
        ]
      }
    ]
  },
  {
    slug: 'lo-rong-cui-cao-su-36-gio',
    title: 'Lò rồng 36 giờ: nhật ký một mẻ nung bằng củi cao su',
    dek: 'Củi cao su cháy chậm, cho ngọn lửa dài và ít tro bay. Ba mươi sáu giờ giữ nhiệt là quãng thời gian men xanh đồng tự tìm ra màu cuối cùng.',
    type: 'kiln',
    publishedAt: '2026-11-29T06:00:00+07:00',
    readMinutes: 6,
    author: 'Tổ lò Tân Vạn',
    image: 'https://images.unsplash.com/photo-1610701596007-11502861dcfa?auto=format&fit=crop&w=1200&q=80',
    tags: ['lò rồng', 'củi cao su', 'nung củi'],
    excerpt: 'Lò rồng ở Tân Vạn dài gần 12 mét, nằm nghiêng theo triền đất để hơi nóng tự leo về cuối lò. Ngày chất lò, phôi được xếp từ cửa chính vào theo thứ',
    body: [
      {
        heading: 'Chất lò',
        paragraphs: [
          'Lò rồng ở Tân Vạn dài gần 12 mét, nằm nghiêng theo triền đất để hơi nóng tự leo về cuối lò. Củi dùng cho mẻ này là cành cao su khô phơi nắng ba tháng; mỗi mẻ tốn khoảng 4,5 tấn củi.',
          'Lửa châm từ 5 giờ sáng, giữ 1200–1220°C trong khoảng 12 giờ cuối rồi bịt cửa lò để nguội tự nhiên 24 giờ. Mở lò sớm hơn, gốm sẽ rạn vì chênh nhiệt.'
        ]
      }
    ]
  },
  {
    slug: 'workshop-hoa-cuc-day-thang-12',
    title: 'Buổi chuyên đề hoa cúc dây: từ bản vẽ 3D đến mẻ nung 1220°C',
    dek: 'Một buổi chiều dành cho người đã quen đất: khắc hoa cúc dây trên bình, chấm men xanh đồng và theo dõi phôi qua lò.',
    type: 'workshop',
    publishedAt: '2026-12-02T10:00:00+07:00',
    readMinutes: 5,
    author: 'Xưởng Gốm Sáng Tạo Biên Hòa',
    image: 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=1200&q=80',
    tags: ['workshop', 'hoa cúc dây', 'khắc chìm'],
    excerpt: 'Buổi chuyên đề kéo dài 2,5 giờ, nhận tối đa 6 người để mỗi bàn có một nghệ nhân kèm. Người tham gia nhận một phôi bình dáng khí cao 22cm, đã được',
    body: [
      {
        heading: 'Nội dung buổi học',
        paragraphs: [
          'Buổi chuyên đề kéo dài 2,5 giờ, nhận tối đa 6 người để mỗi bàn có một nghệ nhân kèm. Kỹ thuật ở đây là khắc chìm champlevé: rãnh khắc sâu khoảng 1,5mm, thành rãnh vuông góc để men không chảy tràn khi nung.',
          'Chi phí 420.000 đồng một người, đã gồm phôi, men, công nung và hộp đóng gói. Sản phẩm nhận sau khoảng 10 ngày.'
        ]
      }
    ]
  },
  {
    slug: 'co-ngot-8-11-phan-tram',
    title: 'Co ngót 8–11%: vì sao phôi gốm không đo bằng thước thẳng',
    dek: 'Một chiếc bình cao 22cm khi còn ẩm sẽ chỉ còn khoảng 20cm sau nung. Người thợ tính trước phần sẽ mất, không sửa sau.',
    type: 'kiln',
    publishedAt: '2026-11-15T08:00:00+07:00',
    readMinutes: 6,
    author: 'Biên tập Gốm Việt',
    image: 'https://images.unsplash.com/photo-1603199506016-b9a594b593c0?auto=format&fit=crop&w=1200&q=80',
    tags: ['co ngót', 'kỹ thuật', 'kích thước phôi'],
    excerpt: 'Đất sét phù sa sông Đồng Nai co ngót theo hai giai đoạn. Lần đầu là khi phôi khô: nước bay khỏi các mao quản, phôi nhỏ lại chừng 5–6%. Lần thứ hai',
    body: [
      {
        heading: 'Hai lần mất kích thước',
        paragraphs: [
          'Đất sét phù sa sông Đồng Nai co ngót theo hai giai đoạn. Lần đầu là khi phôi khô, phôi nhỏ lại chừng 5–6%. Lần thứ hai là khi nung lên 1200–1220°C, phôi co thêm 3–5%. Tổng cộng mất khoảng 8–11%.',
          'Vì vậy khi khách đặt một chiếc đĩa đường kính 21cm, thợ nặn phôi 23–23,5cm tùy mẻ đất. Bù trước, không sửa sau.'
        ]
      }
    ]
  }
];
