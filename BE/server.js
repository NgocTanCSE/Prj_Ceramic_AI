import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const app = express();
const PORT = process.env.PORT || 5000;

// Suppress fingerprinting
app.disable('x-powered-by');

// Restrictive CORS: reflect FE_ORIGIN (+ localhost dev ports) only; deny all others.
const BE_ALLOWED_ORIGINS = new Set();
if (process.env.FE_ORIGIN) BE_ALLOWED_ORIGINS.add(process.env.FE_ORIGIN);
for (const o of ['http://localhost:3000','http://127.0.0.1:3000','http://localhost:3002','http://127.0.0.1:3002','http://localhost:5173','http://127.0.0.1:5173','http://localhost:8080']) BE_ALLOWED_ORIGINS.add(o);
const beCorsOrigin = (origin, cb) => cb(null, (origin && BE_ALLOWED_ORIGINS.has(origin)) ? origin : false);
app.use(cors({
  origin: beCorsOrigin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin']
}));
app.options('*', cors({ origin: beCorsOrigin, credentials: true }));
app.use(express.json({ limit: '10mb' }));

// Initial Seed Data for Ceramic Blanks & Signature Products
const initialProducts = [
  {
    id: 'blank-mug-01',
    name: 'Cốc Gốm Khắc Chìm Tân Vạn',
    category: 'blank',
    type: 'mug',
    basePrice: 180000,
    dimensions: '8.5cm x 10.5cm',
    volume: '380ml',
    description: 'Phôi cốc đất dẻo trầm tích sông Đồng Nai, bề mặt mịn hoàn hảo cho nghệ thuật khắc chìm (champlevé) và chấm men màu xanh đồng.',
    image: 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?auto=format&fit=crop&w=600&q=80',
    clayType: 'Đất sét xám Tân Vạn pha cao lanh Chơn Thành',
    firingTemp: '1200°C'
  },
  {
    id: 'blank-vase-01',
    name: 'Bình Hoa Dáng Khí Khắc Chìm Biên Hòa',
    category: 'blank',
    type: 'vase',
    basePrice: 320000,
    dimensions: '12cm x 22cm',
    volume: '1200ml',
    description: 'Dáng bình mỹ nghệ trường phái Bá Nghệ Biên Hòa 1903, thân bình khoáng đạt để khắc hoa cúc dây chạm lộng, phối men Vert de Biên Hòa trứ danh.',
    image: 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=600&q=80',
    clayType: 'Đất sét phù sa sông Đồng Nai & cát thạch anh',
    firingTemp: '1220°C'
  },
  {
    id: 'blank-bowl-01',
    name: 'Bát Trà Thiền Men Đá Đỏ Bửu Long',
    category: 'blank',
    type: 'bowl',
    basePrice: 210000,
    dimensions: '13cm x 7.5cm',
    volume: '450ml',
    description: 'Dáng bát đầm tay, nung lò rồng giữ trọn độ mộc, tôn vinh sắc men đá đỏ bazan và men tro rơm tự nhiên phương Nam.',
    image: 'https://images.unsplash.com/photo-1610701596007-11502861dcfa?auto=format&fit=crop&w=600&q=80',
    clayType: 'Đất sét pha quặng đá ong Bửu Long',
    firingTemp: '1200°C'
  },
  {
    id: 'blank-plate-01',
    name: 'Đĩa Mỹ Nghệ Chạm Lộng Cù Lao Phố',
    category: 'blank',
    type: 'plate',
    basePrice: 260000,
    dimensions: 'Đường kính 21cm',
    volume: '-',
    description: 'Mặt đĩa viền chạm lộng hoa văn rồng mây và cúc dây, thích hợp phối men nhiều màu theo kỹ thuật khảm men thủy tinh truyền thống Biên Hòa.',
    image: 'https://images.unsplash.com/photo-1603199506016-b9a594b593c0?auto=format&fit=crop&w=600&q=80',
    clayType: 'Đất sét xám Tân Vạn tuyển lọc',
    firingTemp: '1200°C'
  },
  {
    id: 'artisan-don-voi',
    name: 'Đôn Voi Gốm Men Xanh Đồng (Vert de Biên Hòa)',
    category: 'signature',
    type: 'vase',
    basePrice: 1850000,
    dimensions: '38cm x 45cm',
    volume: 'Tác phẩm điêu khắc',
    description: 'Kiệt tác biểu tượng của gốm Biên Hòa từng đạt Huy chương Vàng Paris 1925. Tạo hình voi dũng mãnh, chạm khắc hoa lá lộng men xanh đồng Vert de Biên Hòa độc bản.',
    image: 'https://images.unsplash.com/photo-1581783342308-f792dbdd27c5?auto=format&fit=crop&w=600&q=80',
    clayType: 'Đất sét xám Tân Vạn & cao lanh Chơn Thành',
    firingTemp: '1220°C'
  },
  {
    id: 'artisan-vase-cuc-day',
    name: 'Bình Hoa Khắc Chìm Cúc Dây Lộng Men Màu',
    category: 'signature',
    type: 'vase',
    basePrice: 920000,
    dimensions: '15cm x 26cm',
    volume: '1600ml',
    description: 'Tác phẩm nguyên bản từ truyền nhân Trường Mỹ nghệ Biên Hòa, kỹ thuật khắc chìm phối men xanh đồng, men vàng hoàng yến và men đá đỏ.',
    image: 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=600&q=80',
    clayType: 'Đất trầm tích lưu vực sông Đồng Nai',
    firingTemp: '1220°C'
  },
  {
    id: 'artisan-choe-rong',
    name: 'Chóe Rồng Ẩn Mây Men Đá Đỏ Đông Nam Bộ',
    category: 'signature',
    type: 'bowl',
    basePrice: 1250000,
    dimensions: '22cm x 32cm',
    volume: '4500ml',
    description: 'Chóe gốm cổ phong chạm nổi hình tượng rồng mây phương Nam, phủ lớp men đá đỏ bazan óng ánh ánh lửa lò rồng.',
    image: 'https://images.unsplash.com/photo-1563729784474-d77dbb933a9e?auto=format&fit=crop&w=600&q=80',
    clayType: 'Đất sét Tân Vạn nung củi truyền thống',
    firingTemp: '1200°C'
  }
];

// Newsroom articles — làng nghề gốm Biên Hòa (heritage / workshop / kiln)
const initialAnnouncements = [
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
    body: [
      {
        heading: 'Một xưởng dạy nghề mọc bên bờ sông',
        paragraphs: [
          'Năm 1903, Trường Mỹ nghệ Biên Hòa được lập trên khu đất gần bờ sông Đồng Nai, cách chợ Biên Hòa chừng vài cây số. Đây là một trong những trường dạy nghề sớm nhất ở Đông Dương, nhận cả học trò người Việt lẫn người Hoa, dạy từ vẽ mẫu, nặn tay đến tráng men và đốt lò. Thầy giáo người Pháp phụ trách phần tạo hình và luật xa gần, còn những người thợ giỏi trong vùng đứng lớp thực hành.',
          'Học trình ba năm, nhưng phần lớn thời gian học trò ở lì trong xưởng. Các em tập vẽ hoa cúc dây, rồng mây, chim trĩ trên giấy trước khi chuyển sang khắc lên phôi đất còn ẩm. Những bài tập ấy về sau thành mẫu chung của cả vùng: một bộ hoa văn, một bảng men, một cách pha màu không đổi qua nhiều thế hệ thợ.'
        ]
      },
      {
        heading: 'Từ trường ra lò gia đình',
        paragraphs: [
          'Sau khi trường giải thể, nhiều người học nghề mang khuôn đúc, dao trổ và sổ ghi công thức men về mở lò riêng. Xưởng Tân Vạn là nơi tập trung dày nhất: nhà nọ san đất cho nhà kia, lò của xóm dùng chung một người canh lửa, mẻ nung của gia đình này xếp thêm vài chục phôi của gia đình bên cạnh. Cách làm theo lô nhỏ ấy khiến mỗi mẻ nung vừa có sản phẩm hàng loạt, vừa có vài món đặt riêng.',
          'Hiện ở Tân Vạn vẫn còn những người thợ làm theo lối cũ: đất ủ qua mùa mưa, phôi phơi trong bóng râm, men pha bằng cân tiểu ly. Họ không gọi mình là nghệ nhân. Họ nói đơn giản là làm gốm, và nhớ tên ông thầy dạy nghề của mình như nhớ tên một người trong họ.'
        ]
      }
    ]
  },
  {
    slug: 'lich-nung-lo-thang-12',
    title: 'Lịch nung lò tháng 12: ba mẻ củi và hạn nhận phôi',
    dek: 'Mẻ ngày 12, 19 và 26 tháng 12. Phôi cần có mặt trước giờ xếp lò ba ngày để kịp sấy và tráng men lớp cuối.',
    type: 'kiln',
    publishedAt: '2026-12-05T07:30:00+07:00',
    readMinutes: 4,
    author: 'Tổ lò Tân Vạn',
    image: 'https://images.unsplash.com/photo-1565193566173-7a0ee3dbe261?auto=format&fit=crop&w=1200&q=80',
    tags: ['lịch nung', 'lò rồng', 'nhận phôi'],
    body: [
      {
        heading: 'Ba mẻ trong tháng',
        paragraphs: [
          'Tháng 12 xưởng mở ba mẻ nung củi: thứ Bảy ngày 12, thứ Bảy ngày 19 và thứ Bảy ngày 26. Lò được chất từ sáng thứ Sáu, châm lửa lúc 5 giờ, giữ nhiệt đến trưa Chủ nhật rồi để nguội tự nhiên thêm một ngày. Người đến nhận sản phẩm nên chờ tới thứ Ba, vì gốm còn ấm thì dễ nứt khi gặp gió lạnh.',
          'Hạn nhận phôi cho từng mẻ lần lượt là ngày 9, 16 và 23 tháng 12. Phôi gửi muộn hơn sẽ được giữ lại cho mẻ kế tiếp, không nhận nung gấp vì men cần đủ thời gian khô trong bóng râm.'
        ]
      },
      {
        heading: 'Những việc cần làm trước khi gửi phôi',
        paragraphs: [
          'Phôi phải khô đều, không còn vết nứt chân và đã được lau sạch bụi trong rãnh khắc. Với đồ đặt riêng, ghi rõ kích thước mong muốn trên giấy dán đáy, kèm số điện thoại. Xưởng không nhận phôi đã tráng men sẵn từ nơi khác vì nhiệt độ nung của mỗi loại men khác nhau.',
          'Khách ở xa có thể gửi qua đơn vị vận chuyển, nhưng nên đóng thùng xốp và chèn giấy vụn. Mỗi tháng vẫn có vài kiện phôi vỡ trên đường, tiếc nhất là những chiếc bình đã khắc xong hoa văn.'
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
    body: [
      {
        heading: 'Nội dung buổi học',
        paragraphs: [
          'Buổi chuyên đề kéo dài 2,5 giờ, nhận tối đa 6 người để mỗi bàn có một nghệ nhân kèm. Người tham gia nhận một phôi bình dáng khí cao 22cm, đã được làng xử lý và sấy se. Phần đầu buổi là vẽ dàn hoa cúc dây lên thân bình bằng bút chì mềm, sau đó khắc theo nét đã vẽ bằng dao trổ mũi nhọn.',
          'Kỹ thuật ở đây là khắc chìm champlevé: rãnh khắc sâu khoảng 1,5mm, thành rãnh vuông góc để men không chảy tràn khi nung. Người mới thường khắc quá nông, men phủ lên làm mất nét; nghệ nhân sẽ chỉnh từng đường cho tới khi rãnh đủ độ.',
          'Cuối buổi, từng mảng hoa được chấm men xanh đồng Vert de Biên Hòa bằng que tre. Men để trong chén nhỏ, chấm một lớp mỏng rồi lau miệng rãnh bằng ngón tay ướt. Phôi ở lại xưởng để sấy và vào mẻ nung gần nhất ở 1220°C.'
        ]
      },
      {
        heading: 'Ai nên đăng ký',
        paragraphs: [
          'Buổi này không dành cho người chưa từng chạm đất. Người tham gia cần đã làm ít nhất một buổi nhập môn, biết giữ phôi ẩm và cầm dao trổ đúng chiều. Nếu chưa, xưởng khuyên bắt đầu từ buổi cuối tuần cơ bản rồi quay lại chuyên đề sau.',
          'Chi phí 420.000 đồng một người, đã gồm phôi, men, công nung và hộp đóng gói. Sản phẩm nhận sau khoảng 10 ngày. Buổi gần nhất còn 2 chỗ trống, đăng ký qua trang đặt lịch của xưởng.'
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
    body: [
      {
        heading: 'Chất lò',
        paragraphs: [
          'Lò rồng ở Tân Vạn dài gần 12 mét, nằm nghiêng theo triền đất để hơi nóng tự leo về cuối lò. Ngày chất lò, phôi được xếp từ cửa chính vào theo thứ tự: đồ nhỏ, đồ cao, rồi những món đặt riêng ở buồng cuối — nơi nhiệt ổn định nhất nhưng cũng khó canh nhất.',
          'Củi dùng cho mẻ này là cành cao su khô chặt từ vườn quanh xã, phơi nắng ba tháng. Củi cao su cháy chậm, ngọn lửa dài và ít tro bay hơn củi tạp, phù hợp với men xanh đồng vốn nhạy với tro rơi. Mỗi mẻ tốn khoảng 4,5 tấn củi, chia thành từng bó nhỏ buộc bằng dây chuối.'
        ]
      },
      {
        heading: 'Ba mươi sáu giờ giữ lửa',
        paragraphs: [
          'Lửa được châm từ 5 giờ sáng. Sáu giờ đầu chỉ giữ nhiệt thấp để đuổi hơi nước còn lại trong phôi; nếu tăng nhanh, phôi sẽ nổ dọc thân. Từ giờ thứ bảy, người canh lò bắt đầu dồn củi theo từng cửa, nâng dần nhiệt lên 1200°C rồi giữ ở 1200–1220°C trong khoảng 12 giờ cuối.',
          'Men xanh đồng chín trong quãng nhiệt ấy. Gỉ đồng hòa cùng tro rơm nếp tạo màu xanh rêu, chỗ mỏng ngả sang lam, chỗ dày thành màu mật ong sẫm. Không mẻ nào giống mẻ nào, kể cả khi cùng một công thức men và cùng một người chấm.',
          'Sau khi ngừng củi, cửa lò được bịt kín và để nguội tự nhiên 24 giờ. Mở lò sớm hơn, gốm sẽ rạn vì chênh nhiệt. Người canh lò ngủ ngay bên cạnh lò trong suốt thời gian nguội, chỉ để nghe tiếng gốm kêu lách tách trong buồng.'
        ]
      }
    ]
  },
  {
    slug: 'men-xanh-dong-vert-de-bien-hoa',
    title: 'Men xanh đồng Vert de Biên Hòa: gỉ đồng, tro rơm và một bảng thử',
    dek: 'Không có công thức duy nhất. Mỗi lò giữ một tỉ lệ riêng, và màu xanh chỉ hiện ra sau khi lò nguội.',
    type: 'heritage',
    publishedAt: '2026-11-24T08:30:00+07:00',
    readMinutes: 7,
    author: 'Biên tập Gốm Việt',
    image: 'https://images.unsplash.com/photo-1581783342308-f792dbdd27c5?auto=format&fit=crop&w=1200&q=80',
    tags: ['men xanh đồng', 'Vert de Biên Hòa', 'men tro'],
    body: [
      {
        heading: 'Màu xanh không đến từ một thứ',
        paragraphs: [
          'Men xanh đồng Biên Hòa — người Pháp gọi là Vert de Biên Hòa — là men tro pha oxit đồng. Gỉ đồng lấy từ dây điện cũ hoặc lá đồng gò, ngâm nước vôi rồi phơi khô, tán mịn. Tro thì dùng tro rơm nếp đốt trong lu, sàng bỏ hạt than, ngâm nước ba lần để bớt chất kiềm.',
          'Tỉ lệ thường gặp là 10 phần tro, 3 phần gỉ đồng, cộng một ít cao lanh Chơn Thành để men bám phôi. Nhưng tỉ lệ ấy chỉ là điểm khởi đầu. Cùng công thức, nung ở 1200°C cho màu xanh rêu đục; lên 1220°C, màu trong hơn và ngả lam ở chỗ men mỏng.',
          'Vì vậy mỗi lò đều có một bảng thử men riêng: vài chục miếng phôi nhỏ chấm các tỉ lệ khác nhau, nung chung một mẻ, ghi số bằng bút chì mỡ dưới đáy. Bảng thử treo trên vách xưởng, ai cần màu gì thì nhìn vào đó mà pha.'
        ]
      },
      {
        heading: 'Dấu vết của lửa',
        paragraphs: [
          'Men xanh đồng không phủ đều. Ở chỗ rãnh khắc chìm, men dày nên màu sẫm và óng; ở mặt phẳng, men mỏng nên ánh lên như lớp nước. Đôi khi tro củi rơi vào mặt phôi tạo một đốm nâu nhỏ — thợ gọi là dấu lò, không xóa đi vì đó là bằng chứng món gốm đã qua lửa thật.',
          'Người mua thường hỏi vì sao hai chiếc cốc cùng mẫu lại khác màu. Câu trả lời nằm ở chỗ đứng của phôi trong lò: gần cửa gió thì men chín nhanh hơn, cuối lò thì chậm hơn. Đó không phải lỗi. Đó là cách men xanh đồng kể lại mẻ nung của mình.'
        ]
      }
    ]
  },
  {
    slug: 'workshop-cuoi-tuan-khac-chim',
    title: 'Workshop cuối tuần: tự khắc một chiếc cốc trong 2,5 giờ',
    dek: 'Buổi nhập môn dành cho người chưa từng làm gốm. Xưởng chuẩn bị phôi, dao trổ và bảng men; bạn chỉ cần đến với đôi tay sạch.',
    type: 'workshop',
    publishedAt: '2026-11-20T09:00:00+07:00',
    readMinutes: 5,
    author: 'Xưởng Gốm Sáng Tạo Biên Hòa',
    image: 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?auto=format&fit=crop&w=1200&q=80',
    tags: ['workshop nhập môn', 'khắc chìm', 'cuối tuần'],
    body: [
      {
        heading: 'Buổi học diễn ra thế nào',
        paragraphs: [
          'Mỗi ca nhận 8 người, chia thành hai bàn. Sau phần giới thiệu ngắn về đất sét phù sa sông Đồng Nai và cách phôi được ủ, người học nhận một chiếc cốc phôi cao 10,5cm. Nửa giờ đầu là tập khắc trên miếng đất thừa: giữ dao nghiêng 60 độ, đi nét một lần, không day đi day lại.',
          'Khi đã quen tay, mỗi người chọn một mẫu đơn giản — lá trúc, sóng nước, hoa bốn cánh — rồi khắc lên thân cốc. Nghệ nhân đi từng bàn, chỉnh độ sâu rãnh và cách xoay phôi trên bàn xoay nhỏ để đường khắc liền mạch.',
          'Phần cuối là chấm men. Bảng men có ba màu: xanh đồng, men đá đỏ và men tro trắng ngà. Người học tự chọn một màu, chấm theo hướng dẫn rồi lau sạch miệng rãnh. Cốc được để lại xưởng, nung trong mẻ gần nhất và gửi về sau 7–10 ngày.'
        ]
      },
      {
        heading: 'Ca giờ và chi phí',
        paragraphs: [
          'Các ca cuối tuần: 9:00–11:30 và 14:00–16:30. Chi phí 250.000 đồng một người, đã gồm phôi, dụng cụ, men, công nung và hộp giấy đóng gói. Trẻ dưới 12 tuổi cần người lớn đi cùng, nhưng chỉ người lớn được cầm dao trổ.',
          'Nên mặc áo tối màu và cắt móng tay ngắn. Đất sét phù sa bám vào vải trắng rất khó giặt, còn móng dài thì không giữ được dao đúng góc. Xưởng có tạp dề và khăn lau tay, không cần mang theo gì.'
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
    body: [
      {
        heading: 'Hai lần mất kích thước',
        paragraphs: [
          'Đất sét phù sa sông Đồng Nai co ngót theo hai giai đoạn. Lần đầu là khi phôi khô: nước bay khỏi các mao quản, phôi nhỏ lại chừng 5–6%. Lần thứ hai là khi nung lên 1200–1220°C: các hạt đất kết khối, phôi co thêm 3–5%. Tổng cộng, một phôi Tân Vạn mất khoảng 8–11% kích thước ban đầu.',
          'Vì vậy thợ không đo chiếc bình đang ẩm rồi trừ đi vài milimét. Họ làm một phôi thử cùng mẻ đất, khắc dấu hai vạch cách nhau đúng 100mm, nung thử rồi đo lại. Khoảng cách còn 89mm nghĩa là mẻ đất ấy co 11%. Con số đó được ghi lên vách xưởng và dùng cho cả tuần.'
        ]
      },
      {
        heading: 'Bù trước, không sửa sau',
        paragraphs: [
          'Khi khách đặt một chiếc đĩa đường kính 21cm, thợ nặn phôi 23–23,5cm tùy mẻ đất. Nếu đất co nhiều mà vẫn nặn đúng 21cm, chiếc đĩa ra lò sẽ hụt, viền mỏng và dễ mẻ. Ngược lại, đất co ít mà nặn dư nhiều thì đĩa dày, nặng tay và nung dễ nứt chân.',
          'Độ co ngót cũng ảnh hưởng tới rãnh khắc. Rãnh khắc trên phôi ẩm sẽ hẹp lại sau nung, nên muốn nét khắc rộng 1,5mm trên thành phẩm, người thợ phải khắc rộng hơn một chút. Đây là lý do những món khắc chìm đặt riêng thường được làm dư kích thước và chỉ nhận đúng một lần, không chỉnh sửa sau khi nung.'
        ]
      }
    ]
  },
  {
    slug: 'khac-chim-champleve',
    title: 'Khắc chìm champlevé: giữ men trong rãnh và giữ tay thật đều',
    dek: 'Kỹ thuật đặc trưng của gốm Biên Hòa không nằm ở nét vẽ mà ở thành rãnh: sâu vừa đủ, đứng vừa đủ để men không tràn.',
    type: 'heritage',
    publishedAt: '2026-11-09T09:30:00+07:00',
    readMinutes: 5,
    author: 'Biên tập Gốm Việt',
    image: 'https://images.unsplash.com/photo-1563729784474-d77dbb933a9e?auto=format&fit=crop&w=1200&q=80',
    tags: ['champlevé', 'khắc chìm', 'kỹ thuật'],
    body: [
      {
        heading: 'Rãnh trước, màu sau',
        paragraphs: [
          'Champlevé là cách khoét lõm mặt phôi để lát men màu vào, thay vì vẽ men lên bề mặt phẳng. Trên gốm Biên Hòa, thợ dùng dao trổ mũi nhọn, khắc khi đất còn ẩm se — ấn nhẹ là đất rời thành sợi, ấn mạnh là rách miệng rãnh. Thành rãnh phải gần như vuông góc với mặt phôi, sâu khoảng 1,5mm.',
          'Sau khi khắc, phôi để khô se rồi mới chấm men. Men đặc, pha hơi khô, được đưa vào rãnh bằng que tre. Người thợ lau miệng rãnh bằng ngón tay ướt để men không lem ra mặt phẳng. Công đoạn này quyết định gần như toàn bộ vẻ sạch của món gốm.',
          'Khi nung, men chảy xuống đáy rãnh và đông lại. Nếu rãnh nông, men sẽ tràn, chảy thành vệt; nếu rãnh quá sâu, men co lại để lộ đáy đất, thành một đốm xám. Kinh nghiệm nằm ở chỗ biết đất hôm ấy dẻo bao nhiêu để chỉnh độ sâu dao.'
        ]
      },
      {
        heading: 'Một nét không đi lại',
        paragraphs: [
          'Thợ mới hay day dao đi lại trên cùng một nét, làm miệng rãnh bị nhuyễn và mất góc. Người lành nghề đi một lần, xoay phôi đều bằng tay trái, mắt nhìn vào điểm dao chạm đất chứ không nhìn theo đường vẽ. Nhịp thở giữ đều; nhiều người nín thở ở những đoạn cong.',
          'Hoa văn truyền thống — cúc dây, rồng mây, chim trĩ — đều được khắc theo lối ấy. Không có bản in, không có khuôn. Mỗi chiếc bình là một lần tay đi lại trên đất, nên hai chiếc cùng mẫu vẫn khác nhau ở chỗ nét nặng nét nhẹ.'
        ]
      }
    ]
  },
  {
    slug: 'dat-set-phu-sa-song-dong-nai',
    title: 'Đất sét phù sa sông Đồng Nai: ba tầng bể lắng và một mùa ủ',
    dek: 'Đất lấy ở bãi bồi không dùng được ngay. Phải phơi, ngâm, lắng, rồi ủ qua mùa mưa cho đất chín.',
    type: 'heritage',
    publishedAt: '2026-11-03T08:00:00+07:00',
    readMinutes: 7,
    author: 'Biên tập Gốm Việt',
    image: 'https://images.unsplash.com/photo-1556910103-1c02745aae4d?auto=format&fit=crop&w=1200&q=80',
    tags: ['đất sét', 'sông Đồng Nai', 'vật liệu'],
    body: [
      {
        heading: 'Lấy đất ở bãi bồi',
        paragraphs: [
          'Đất sét phù sa sông Đồng Nai được lấy ở các bãi bồi quanh Tân Vạn vào mùa khô, khi nước xuống để lộ lớp đất mịn màu xám xanh. Người thợ đào thành từng hố nhỏ, bỏ lớp đất mặt lẫn rễ cỏ, lấy lớp dày chừng một mét phía dưới. Đất này dẻo nhưng nhiều sạn, phải lọc kỹ trước khi lên bàn xoay.',
          'Đất đào về được rải mỏng trên sân gạch, phơi hai nắng cho vỡ hòn, rồi cho vào bể ngâm. Bể có ba ngăn thông nhau: ngăn đầu đánh tan đất, ngăn giữa để sạn và cát lắng, ngăn cuối hứng nước đất mịn. Sau khi lắng, người thợ gạn nước trong, hớt lớp bùn mịn đem phơi trong khuôn gỗ tới khi dẻo lại.',
          'Đất lọc xong không dùng liền. Đất được vo thành từng nắm, gói trong bao tải ẩm và ủ ở góc xưởng qua cả mùa mưa. Trong thời gian ủ, vi khuẩn phân hủy tạp chất hữu cơ, đất trở nên dai và ổn định hơn. Thợ gọi đó là đất chín — nặn không dính tay, khô không nứt chân.'
        ]
      },
      {
        heading: 'Trộn thêm gì',
        paragraphs: [
          'Đất phù sa quá dẻo nếu dùng một mình, dễ co và dễ biến dạng khi nung. Xưởng trộn thêm cao lanh Chơn Thành để tăng độ chịu nhiệt và một ít cát thạch anh già để giảm co ngót. Tỉ lệ thay đổi theo mẻ đất và theo món: phôi bình lớn cần nhiều cát hơn phôi cốc.',
          'Có lò dùng đất sét xám Tân Vạn trộn với đất ong Bửu Long cho màu men đỏ tự nhiên. Nhưng đất phù sa vẫn là nền chính, vì nó cho độ dẻo đủ để khắc chìm mà không rạn. Một bao đất ủ đúng mùa có thể để ba tháng mà không hỏng, miễn đừng để khô trắng mặt.'
        ]
      }
    ]
  }
];

// In-Memory Data Storage for MVP
const db = {
  products: [...initialProducts],
  announcements: [...initialAnnouncements],
  designs: [
    {
      id: 'DES-DEMO-01',
      modelType: 'mug',
      glazeName: 'Men Xanh Đồng Trổ (Vert de Biên Hòa)',
      glazeColor: '#2A6B5C',
      glazeRoughness: 0.15,
      pattern: 'dong_son',
      customText: 'Biên Hòa 1903',
      createdAt: new Date().toISOString()
    }
  ],
  orders: [],
  workshops: [
    {
      id: 'WS-001',
      customerName: 'Nguyễn Văn Nam',
      customerPhone: '0912345678',
      date: '2026-10-15',
      timeSlot: '14:00 - 16:30',
      attendees: 2,
      designId: 'DES-DEMO-01',
      status: 'confirmed',
      notes: 'Đã chuẩn bị trước màu men xanh đồng Vert de Biên Hòa và phôi cốc khắc chìm Tân Vạn'
    }
  ]
};

// Available workshop time slots
// Configurable via WORKSHOP_SLOTS env var (JSON array) with fallback to defaults
let workshopSlots = [
  '09:00 - 11:30 (Sáng - Ca 1)',
  '14:00 - 16:30 (Chiều - Ca 2)',
  '17:00 - 19:30 (Hoàng hôn - Ca 3)'
];
try {
  const envSlots = JSON.parse(process.env.WORKSHOP_SLOTS || '');
  if (Array.isArray(envSlots) && envSlots.length > 0) {
    workshopSlots = envSlots;
  }
} catch {
  // Fall back to hardcoded defaults if env var is missing or invalid JSON
}

// Lightweight input validation helpers (MVP — no extra deps)
const sanitizeStr = (val, max = 500) => {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, max);
};

const validatePhone = (val) => {
  if (typeof val !== 'string') return false;
  const digits = val.replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 11;
};

const validateDate = (val) => {
  if (typeof val !== 'string') return false;
  return !isNaN(Date.parse(val));
};

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'ceramic-backend-core',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});

// Products & Base Blanks
app.get('/api/products', (req, res) => {
  const { category, type } = req.query;
  let results = db.products;

  if (category) {
    results = results.filter(p => p.category === category);
  }
  if (type) {
    results = results.filter(p => p.type === type);
  }

  res.json({
    success: true,
    total: results.length,
    data: results
  });
});

app.get('/api/products/:id', (req, res) => {
  const product = db.products.find(p => p.id === req.params.id);
  if (!product) {
    return res.status(404).json({ success: false, message: 'Không tìm thấy sản phẩm' });
  }
  res.json({ success: true, data: product });
});

// Newsroom & announcements
app.get('/api/announcements', (req, res) => {
  const { type } = req.query;
  const parsedLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 50) : 20;

  let results = db.announcements;

  if (type) {
    results = results.filter(a => a.type === type);
  }

  const sorted = [...results].sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
  );

  const limited = sorted.slice(0, limit).map(({ body, ...rest }) => {
    const firstParagraph = body?.[0]?.paragraphs?.[0] || '';
    // Cut on a word boundary so the preview never ends mid-word ("...một trong những").
    let excerpt = firstParagraph.slice(0, 120);
    if (firstParagraph.length > 120) {
      const lastSpace = excerpt.lastIndexOf(' ');
      if (lastSpace > 80) excerpt = excerpt.slice(0, lastSpace);
      excerpt = `${excerpt.replace(/[,;:\-–—]$/, '')}…`;
    }
    return {
      ...rest,
      excerpt
    };
  });

  res.json({
    success: true,
    total: results.length,
    data: limited
  });
});

app.get('/api/announcements/:slug', (req, res) => {
  const announcement = db.announcements.find(a => a.slug === req.params.slug);
  if (!announcement) {
    return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết' });
  }
  res.json({ success: true, data: announcement });
});

// 3D Designs Management
app.post('/api/designs', (req, res) => {
  try {
    const { modelType, glazeName, glazeColor, glazeRoughness, pattern, customText, previewImage } = req.body;
    const newDesign = {
      id: `DES-${Date.now().toString().slice(-6)}`,
      modelType: modelType || 'mug',
      glazeName: glazeName || 'Men Lam Cổ',
      glazeColor: glazeColor || '#1E3A5F',
      glazeRoughness: glazeRoughness ?? 0.2,
      pattern: pattern || 'none',
      customText: customText || '',
      previewImage: previewImage || null,
      createdAt: new Date().toISOString()
    };

    db.designs.push(newDesign);
    res.status(201).json({
      success: true,
      message: 'Lưu bản thiết kế 3D thành công',
      data: newDesign
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Lỗi khi lưu thiết kế', error: error.message });
  }
});

app.get('/api/designs/:id', (req, res) => {
  const design = db.designs.find(d => d.id === req.params.id);
  if (!design) {
    return res.status(404).json({ success: false, message: 'Bản thiết kế không tồn tại' });
  }
  res.json({ success: true, data: design });
});

// Orders (Artisan Production & Delivery - Option 1)
app.post('/api/orders', (req, res) => {
  try {
    const {
      customerName,
      customerPhone,
      customerAddress,
      items,
      designData,
      paymentMethod,
      totalAmount,
      customerNotes
    } = req.body;

    // Input validation & sanitization
    if (!sanitizeStr(customerName, 100) || !validatePhone(customerPhone) || !sanitizeStr(customerAddress, 500)) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng điền đủ Tên, Số điện thoại và Địa chỉ nhận hàng'
      });
    }

    if (totalAmount !== undefined && (typeof totalAmount !== 'number' || totalAmount < 0 || totalAmount > 100000000)) {
      return res.status(400).json({ success: false, message: 'Số tiền thanh toán không hợp lệ' });
    }

    if (items !== undefined && !Array.isArray(items)) {
      return res.status(400).json({ success: false, message: 'Dữ liệu giỏ hàng không hợp lệ' });
    }

    const orderId = `GV-ORD-${Math.floor(100000 + Math.random() * 900000)}`;
    const newOrder = {
      orderId,
      customerName: sanitizeStr(customerName, 100),
      customerPhone: sanitizeStr(customerPhone, 20),
      customerAddress: sanitizeStr(customerAddress, 500),
      items: Array.isArray(items) ? items : [],
      designData: designData || null,
      paymentMethod: paymentMethod || 'momo',
      paymentStatus: 'pending',
      fulfillmentType: 'artisan_craft_delivery',
      estimatedDays: '7 - 10 ngày làm việc (nung 2 lửa thủ công)',
      totalAmount: totalAmount || 280000,
      customerNotes: sanitizeStr(customerNotes, 1000),
      disclaimerAcknowledged: true,
      ceramicNotice: 'Sản phẩm thủ công nung lò rồng 1220°C. Độ biến thiên của men xanh đồng Vert de Biên Hòa và độ co ngót đất sét Tân Vạn (khoảng 8-11%) tạo nên nét độc bản riêng biệt của từng tác phẩm.',
      createdAt: new Date().toISOString()
    };

    db.orders.push(newOrder);

    res.status(201).json({
      success: true,
      message: 'Đặt đơn hàng sản xuất thủ công thành công!',
      order: newOrder
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Lỗi xử lý đơn hàng', error: error.message });
  }
});

app.get('/api/orders', (req, res) => {
  res.json({
    success: true,
    total: db.orders.length,
    data: db.orders
  });
});

// Workshops Booking (Option 2)
app.get('/api/workshops/available-slots', (req, res) => {
  res.json({
    success: true,
    slots: workshopSlots,
    location: 'Xưởng Gốm Sáng Tạo Biên Hòa - Khu phố 1, Đường Bùi Hữu Nghĩa, Phường Tân Vạn, TP. Biên Hòa, Tỉnh Đồng Nai',
    included: [
      '1 Phôi gốm theo mẫu thiết kế 3D từ đất sét xám Tân Vạn trầm tích',
      'Bàn xoay cơ học & bộ dao trổ khắc chìm (champlevé) thủ công',
      'Bảng men màu Vert de Biên Hòa, men đá đỏ và men tro rơm pha sẵn',
      'Nghệ nhân ưu tú Biên Hòa kèm 1-on-1 hướng dẫn kỹ thuật khắc lộng và chấm men',
      'Bao gồm chi phí sấy, nung lò rồng củi 1220°C và đóng gói hộp quà xuất xưởng giao tận nhà'
    ]
  });
});

app.post('/api/workshops', (req, res) => {
  try {
    const {
      customerName,
      customerPhone,
      customerEmail,
      date,
      timeSlot,
      attendees,
      designData,
      notes
    } = req.body;

    // Input validation & sanitization
    if (!sanitizeStr(customerName, 100) || !validatePhone(customerPhone) || !validateDate(date) || !timeSlot) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp Họ tên, Số điện thoại, Ngày và Ca giờ workshop mong muốn'
      });
    }

    if (!workshopSlots.includes(timeSlot)) {
      return res.status(400).json({ success: false, message: 'Ca giờ workshop không hợp lệ' });
    }

    const attendeeCount = Number(attendees) || 1;
    if (attendeeCount < 1 || attendeeCount > 10) {
      return res.status(400).json({ success: false, message: 'Số lượng khách phải từ 1 đến 10' });
    }

    const bookingId = `GV-WS-${Math.floor(100000 + Math.random() * 900000)}`;
    const newBooking = {
      bookingId,
      customerName: sanitizeStr(customerName, 100),
      customerPhone: sanitizeStr(customerPhone, 20),
      customerEmail: sanitizeStr(customerEmail, 100),
      date,
      timeSlot,
      attendees: attendeeCount,
      designData: designData || null,
      notes: sanitizeStr(notes, 1000),
      pricePerPerson: 250000,
      totalPrice: attendeeCount * 250000,
      status: 'confirmed',
      prepStatus: 'Xưởng đang chuẩn bị phôi đất & bảng màu theo bản thiết kế 3D',
      createdAt: new Date().toISOString()
    };

    db.workshops.push(newBooking);

    res.status(201).json({
      success: true,
      message: 'Đặt lịch trải nghiệm Workshop làng gốm thành công!',
      booking: newBooking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Lỗi đặt lịch workshop', error: error.message });
  }
});

app.get('/api/workshops', (req, res) => {
  res.json({
    success: true,
    total: db.workshops.length,
    data: db.workshops
  });
});

// ──────────────────────────────────────────────────────────
// Appointments (Visit booking — Đặt lịch đến ngắm mẫu tại xưởng)
// ──────────────────────────────────────────────────────────

// Available visit time slots (configurable via env, fallback to defaults)
let visitSlots = [
  '08:30 - 10:30 (Sáng)',
  '10:30 - 12:30 (Trưa)',
  '14:00 - 16:00 (Chiều)',
  '16:00 - 18:00 (Hoàng hôm)'
];
try {
  const envSlots = JSON.parse(process.env.VISIT_SLOTS || '');
  if (Array.isArray(envSlots) && envSlots.length > 0) {
    visitSlots = envSlots;
  }
} catch {
  // Fall back to hardcoded defaults
}

app.get('/api/appointments/available-slots', (req, res) => {
  res.json({
    success: true,
    slots: visitSlots,
    location: 'Xưởng Gốm Sáng Tạo Biên Hòa - Khu phố 1, Đường Bùi Hữu Nghĩa, Phường Tân Vạn, TP. Biên Hòa, Tỉnh Đồng Nai',
    free: true,
    note: 'Lịch hẹn ngắm mẫu là hoạt động hoàn toàn miễn phí.'
  });
});

app.post('/api/appointments', (req, res) => {
  try {
    const {
      customerName,
      customerPhone,
      customerEmail,
      date,
      timeSlot,
      attendees,
      notes,
      bookingType,
      purpose,
      paymentMethod,
      depositAmount
    } = req.body;

    // Input validation & sanitization
    if (!sanitizeStr(customerName, 100) || !validatePhone(customerPhone) || !validateDate(date) || !timeSlot) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp Họ tên, Số điện thoại, Ngày và Ca giờ mong muốn'
      });
    }

    if (!visitSlots.includes(timeSlot)) {
      return res.status(400).json({ success: false, message: 'Ca giờ không hợp lệ' });
    }

    const attendeeCount = Number(attendees) || 1;
    if (attendeeCount < 1 || attendeeCount > 8) {
      return res.status(400).json({ success: false, message: 'Số lượng khách phải từ 1 đến 8' });
    }

    const appointmentId = `GV-VST-${Math.floor(100000 + Math.random() * 900000)}`;
    const newAppointment = {
      appointmentId,
      customerName: sanitizeStr(customerName, 100),
      customerPhone: sanitizeStr(customerPhone, 20),
      customerEmail: sanitizeStr(customerEmail, 100),
      date,
      timeSlot,
      attendees: attendeeCount,
      notes: sanitizeStr(notes, 1000),
      bookingType: bookingType || 'visit',
      purpose: purpose || 'sample_viewing',
      paymentMethod: paymentMethod || 'momo',
      depositAmount: depositAmount || 0,
      depositStatus: paymentMethod === 'cod' ? 'pending_cod' : 'pending',
      status: 'confirmed',
      prepStatus: 'Xưởng đang chuẩn bị bộ sưu tập mẫu men màu & bảng họa tiết theo yêu cầu của bạn',
      totalPrice: 0,
      createdAt: new Date().toISOString()
    };

    db.appointments = db.appointments || [];
    db.appointments.push(newAppointment);

    res.status(201).json({
      success: true,
      message: 'Đặt lịch ngắm mẫu tại xưởng thành công!',
      appointment: newAppointment
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Lỗi đặt lịch ngắm mẫu', error: error.message });
  }
});

app.get('/api/appointments', (req, res) => {
  res.json({
    success: true,
    total: (db.appointments || []).length,
    data: db.appointments || []
  });
});

// 404 handler — catch-all for unknown routes
app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Endpoint không tồn tại' });
});

// Centralized error handler — never leak internal details to the client
app.use((err, req, res, next) => {
  console.error('[Backend Core] Error:', err.message);
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ success: false, message: 'CORS không được cho phép' });
  }
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Lỗi máy chủ nội bộ'
  });
});

app.listen(PORT, () => {
  console.log(`[Backend Core] Ceramic E-Com & Workshop Server running on http://localhost:${PORT}`);
});
