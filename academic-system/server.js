// ============================================================
// Server.js - Hệ thống Academic (Quản lý đào tạo gốc)
// Bài tập lớn: Tích hợp hệ thống
// Stack: Node.js + Express + Prisma ORM + MySQL
// ============================================================

const express = require("express");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require("@prisma/client");

const app = express();
const prisma = new PrismaClient();
const PORT = process.env.PORT || 3000;

// Địa chỉ webhook LMS đích (hệ thống đồng bộ)
const LMS_SYNC_URL =
  process.env.LMS_SYNC_URL || "http://localhost:3001/api/sync/email";

// ── Middleware ───────────────────────────────────────────────
app.use(express.json());

// ── Logger Utility ──────────────────────────────────────────
const LOG_FILE = path.join(__dirname, "academic_sync.log");

/**
 * Ghi một dòng log vào file academic_sync.log
 * Format: [ISO-timestamp] LEVEL | message
 */
function writeLog(level, message) {
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] ${level} | ${message}\n`;

  // Ghi đồng bộ (append) – đơn giản, phù hợp bài tập
  fs.appendFileSync(LOG_FILE, line, "utf8");

  // Đồng thời in ra console để tiện debug
  if (level === "ERROR") {
    console.error(line.trim());
  } else {
    console.log(line.trim());
  }
}

// ── Helpers ─────────────────────────────────────────────────
/**
 * Kiểm tra định dạng email đơn giản bằng regex
 */
function isValidEmail(email) {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email);
}

// ── API Routes ──────────────────────────────────────────────

/**
 * GET /api/students
 * Lấy danh sách tất cả sinh viên (tiện cho việc kiểm thử)
 */
app.get("/api/students", async (_req, res) => {
  try {
    const students = await prisma.student.findMany({
      orderBy: { student_id: "asc" },
    });
    return res.json({ success: true, data: students });
  } catch (err) {
    return res
      .status(500)
      .json({ success: false, message: "Lỗi truy vấn CSDL", error: err.message });
  }
});

/**
 * PUT /api/students/:id/email
 * Cập nhật email sinh viên trong Academic + đồng bộ sang LMS
 *
 * Request Body: { "new_email": "new@example.com" }
 *
 * Luồng xử lý:
 *   1. Validate đầu vào
 *   2. Truy vấn sinh viên → lấy old_email
 *   3. Cập nhật email mới vào CSDL Academic
 *   4. Gọi webhook LMS (push data) để đồng bộ
 *   5. Trả response phù hợp (thành công / thành công một phần)
 */
app.put("/api/students/:id/email", async (req, res) => {
  const studentId = req.params.id;
  const { new_email } = req.body;

  // ── Bước 1: Validate đầu vào ─────────────────────────────
  if (!new_email) {
    return res.status(400).json({
      success: false,
      message: "Thiếu trường 'new_email' trong request body.",
    });
  }

  if (!isValidEmail(new_email)) {
    return res.status(400).json({
      success: false,
      message: `Email '${new_email}' không đúng định dạng.`,
    });
  }

  try {
    // ── Bước 2: Truy vấn sinh viên hiện tại ─────────────────
    const student = await prisma.student.findUnique({
      where: { student_id: studentId },
    });

    if (!student) {
      return res.status(404).json({
        success: false,
        message: `Không tìm thấy sinh viên với mã '${studentId}'.`,
      });
    }

    const old_email = student.email;

    // Nếu email mới trùng email cũ → không cần cập nhật
    if (old_email === new_email) {
      return res.status(200).json({
        success: true,
        message: "Email mới trùng với email hiện tại, không cần cập nhật.",
      });
    }

    // ── Bước 3: Cập nhật email trong CSDL Academic ──────────
    const updatedStudent = await prisma.student.update({
      where: { student_id: studentId },
      data: { email: new_email },
    });

    writeLog(
      "INFO",
      `Cập nhật email thành công | SV: ${studentId} | ${old_email} → ${new_email}`
    );

    // ── Bước 4: Đồng bộ sang LMS qua webhook (Push Data) ───
    const syncPayload = {
      student_id: studentId,
      old_email: old_email,
      new_email: new_email,
      timestamp: new Date().toISOString(),
    };

    let lmsSyncSuccess = false;
    let lmsSyncError = null;

    try {
      const lmsResponse = await axios.post(LMS_SYNC_URL, syncPayload, {
        timeout: 5000, // Timeout 5 giây
        headers: { "Content-Type": "application/json" },
      });

      lmsSyncSuccess = true;
      writeLog(
        "INFO",
        `Đồng bộ LMS thành công | SV: ${studentId} | LMS status: ${lmsResponse.status}`
      );
    } catch (syncErr) {
      // ── Bước 4b: Xử lý ngoại lệ khi LMS không sẵn sàng ──
      lmsSyncError = syncErr;

      const errorCode = syncErr.code || syncErr.response?.status || "UNKNOWN";
      const errorMsg = syncErr.message || "Không xác định";

      writeLog(
        "ERROR",
        `Đồng bộ LMS thất bại | SV: ${studentId} | Mã lỗi: ${errorCode} | Chi tiết: ${errorMsg}`
      );
    }

    // ── Bước 5: Trả response ────────────────────────────────
    if (lmsSyncSuccess) {
      return res.status(200).json({
        success: true,
        message: "Cập nhật email thành công và đã đồng bộ sang LMS.",
        data: {
          student_id: updatedStudent.student_id,
          full_name: updatedStudent.full_name,
          old_email: old_email,
          new_email: updatedStudent.email,
          lms_sync: "SUCCESS",
        },
      });
    } else {
      // Academic cập nhật OK, nhưng LMS sync thất bại
      return res.status(200).json({
        success: true,
        message:
          "Đã cập nhật Academic thành công, nhưng tiến trình đồng bộ sang LMS thất bại do hệ thống đích không phản hồi.",
        data: {
          student_id: updatedStudent.student_id,
          full_name: updatedStudent.full_name,
          old_email: old_email,
          new_email: updatedStudent.email,
          lms_sync: "FAILED",
          lms_error: lmsSyncError?.code || lmsSyncError?.message,
        },
      });
    }
  } catch (err) {
    writeLog("ERROR", `Lỗi hệ thống | SV: ${studentId} | ${err.message}`);
    return res.status(500).json({
      success: false,
      message: "Lỗi hệ thống khi cập nhật email.",
      error: err.message,
    });
  }
});

// ── Khởi động server ────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 Academic System đang chạy tại: http://localhost:${PORT}`);
  console.log(`📋 API danh sách SV:  GET  http://localhost:${PORT}/api/students`);
  console.log(`✏️  API cập nhật email: PUT  http://localhost:${PORT}/api/students/:id/email`);
  console.log(`📝 Log file: ${LOG_FILE}\n`);
});
