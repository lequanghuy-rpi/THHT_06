const path = require('path');
const express = require('express');
const prisma = require('./prisma');
const { syncEmailToLMS } = require('../../middleware/syncEmail');

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Kiểm tra định dạng email hợp lệ.
 * @param {unknown} email
 * @returns {boolean}
 */
function isValidEmail(email) {
  return typeof email === 'string' && EMAIL_REGEX.test(email.trim());
}

/**
 * GET /api/students
 * Lấy danh sách toàn bộ sinh viên trong hệ thống Academic.
 */
app.get('/api/students', async (req, res) => {
  try {
    const students = await prisma.student.findMany({
      orderBy: { student_id: 'asc' },
    });
    return res.status(200).json({
      success: true,
      data: students,
    });
  } catch (error) {
    console.error('[Academic] Lỗi lấy danh sách sinh viên:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi lấy danh sách sinh viên',
    });
  }
});

/**
 * PUT /api/students/:id/email
 * Body: { "new_email": "..." }
 * Cập nhật email sinh viên trên Academic DB rồi gọi middleware đồng bộ sang LMS.
 */
app.put('/api/students/:id/email', async (req, res) => {
  const studentId = (req.params.id || '').trim();
  const rawNewEmail = req.body ? req.body.new_email : undefined;

  // 1. Validate định dạng new_email
  if (!isValidEmail(rawNewEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Email mới không hợp lệ hoặc bị thiếu (new_email)',
    });
  }

  const newEmail = rawNewEmail.trim().toLowerCase();

  try {
    // 2. Kiểm tra sinh viên có tồn tại trong Academic không
    const existingStudent = await prisma.student.findUnique({
      where: { student_id: studentId },
    });

    if (!existingStudent) {
      return res.status(404).json({
        success: false,
        message: `Không tìm thấy sinh viên với mã ${studentId}`,
      });
    }

    // 3. Kiểm tra trùng email với sinh viên khác
    const duplicateOwner = await prisma.student.findUnique({
      where: { email: newEmail },
    });

    if (duplicateOwner && duplicateOwner.student_id !== studentId) {
      return res.status(409).json({
        success: false,
        message: `Email ${newEmail} đã được sử dụng bởi sinh viên ${duplicateOwner.student_id}`,
      });
    }

    // 4. Lưu old_email trước khi cập nhật DB Academic
    const oldEmail = existingStudent.email;

    const updatedStudent = await prisma.student.update({
      where: { student_id: studentId },
      data: { email: newEmail },
    });

    // 5. Tạo timestamp ISO 8601 (UTC) tại thời điểm đổi email và gọi middleware đồng bộ sang LMS
    const timestamp = new Date().toISOString();
    console.log(
      `[Academic] Đã cập nhật DB cho ${studentId} (${oldEmail} -> ${newEmail}). Đang đẩy đồng bộ sang LMS...`
    );

    const syncResult = await syncEmailToLMS({
      student_id: studentId,
      old_email: oldEmail,
      new_email: newEmail,
      timestamp,
    });

    return res.status(200).json({
      success: true,
      message: 'Cập nhật email trên Academic thành công',
      student: updatedStudent,
      sync: syncResult,
    });
  } catch (error) {
    console.error('[Academic] Lỗi khi cập nhật email sinh viên:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi cập nhật email',
    });
  }
});

module.exports = app;
