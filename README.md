# Hệ thống Đồng bộ Email Sinh viên (Academic → Middleware → LMS)

Ứng dụng minh họa giải quyết bài toán **Data Silos** giữa hai hệ thống độc lập (**Academic** trên cổng `3000` và **LMS** trên cổng `3001`) bằng **Middleware (Axios)** kèm cơ chế retry exponential backoff (`1s → 2s → 4s`).

## 1. Cấu trúc thư mục

```text
.
├── academic/       # Hệ thống Academic (Port 3000, DB: academic_db)
├── lms/            # Hệ thống LMS (Port 3001, DB: lms_db)
├── middleware/     # Module đồng bộ Axios (syncEmail.js)
├── test-sync.js    # Kịch bản kiểm thử tự động end-to-end
└── README.md
```

## 2. Yêu cầu môi trường

- **Node.js** `>= 16.13`
- **MySQL Server** `8.x` đang chạy tại `localhost:3306`

## 3. Hướng dẫn cài đặt và chạy lại demo

### Bước 1: Tạo 2 database trên MySQL
Đăng nhập MySQL bằng tài khoản `root` (MySQL Workbench hoặc CLI) và chạy:

```sql
CREATE DATABASE IF NOT EXISTS academic_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS lms_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'lms_sync'@'localhost' IDENTIFIED BY 'lms_sync_123';
GRANT ALL PRIVILEGES ON academic_db.* TO 'lms_sync'@'localhost';
GRANT ALL PRIVILEGES ON lms_db.* TO 'lms_sync'@'localhost';
FLUSH PRIVILEGES;
```

> Nếu dùng tài khoản MySQL khác (ví dụ `root`), chỉ cần chạy 2 dòng `CREATE DATABASE` rồi sửa lại `DATABASE_URL` ở Bước 2.

### Bước 2: Tạo file `.env`
Tạo file `.env` từ `.env.example` trong từng thư mục:

- **`academic/.env`**
  ```env
  PORT=3000
  DATABASE_URL="mysql://lms_sync:lms_sync_123@localhost:3306/academic_db"
  LMS_SYNC_URL="http://localhost:3001/api/sync/email"
  ```

- **`lms/.env`**
  ```env
  PORT=3001
  DATABASE_URL="mysql://lms_sync:lms_sync_123@localhost:3306/lms_db"
  ```

### Bước 3: Cài đặt thư viện, tạo bảng và seed 10 sinh viên mẫu
Mở terminal tại thư mục gốc dự án và chạy lần lượt:

**1) Middleware:**
```bash
cd middleware
npm install
```

**2) Hệ thống Academic:**
```bash
cd ../academic
npm install
npx prisma generate
npx prisma migrate deploy
npx prisma db seed
```

**3) Hệ thống LMS:**
```bash
cd ../lms
npm install
npx prisma generate
npx prisma migrate deploy
npx prisma db seed
```

> Ghi chú: Có thể thay `npx prisma migrate deploy` bằng `npx prisma db push`, và `npx prisma db seed` bằng `node prisma/seed.js`.

### Bước 4: Khởi chạy 2 server
Mở **2 terminal** riêng biệt:

- **Terminal 1 (Academic — http://localhost:3000):**
  ```bash
  cd academic
  npm start
  ```

- **Terminal 2 (LMS — http://localhost:3001):**
  ```bash
  cd lms
  npm start
  ```

## 4. Kiểm thử bằng Postman & Script tự động

### Kiểm thử trên Postman (bấm Send)
| Mục đích | Method | URL | Body (JSON) |
| :--- | :--- | :--- | :--- |
| Lấy DS sinh viên Academic | `GET` | `http://localhost:3000/api/students` | — |
| Đổi email & đồng bộ sang LMS | `PUT` | `http://localhost:3000/api/students/SV001/email` | `{"new_email": "an.moi@university.edu.vn"}` |
| Lấy DS sinh viên LMS | `GET` | `http://localhost:3001/api/students` | — |
| Xem lịch sử đồng bộ LMS | `GET` | `http://localhost:3001/api/sync/logs` | — |
| Bật/tắt giả lập LMS bảo trì | `POST` | `http://localhost:3001/api/admin/maintenance` | — |
| Reset dữ liệu demo LMS | `POST` | `http://localhost:3001/api/admin/reset` | — |

### Hoặc chạy kiểm thử tự động (`test-sync.js`)
Tại thư mục gốc, chạy:

```bash
node test-sync.js
```

Script tự kiểm tra đủ 5 ca: đồng bộ thành công (`200`), sai `student_id` (`404`), trùng email (`409`), thiếu/sai định dạng (`400`), và tắt LMS để kiểm tra retry `1s → 2s → 4s` mà Academic không sập.
