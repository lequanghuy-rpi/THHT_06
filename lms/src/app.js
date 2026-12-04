const path = require('path');
const express = require('express');
const prisma = require('./prisma');
const { INITIAL_STUDENTS } = require('./seedData');

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_8601_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

// Cờ giả lập chế độ LMS ngừng hoạt động / bảo trì trong bộ nhớ
let maintenanceMode = false;

/**
 * Kiểm tra chuỗi email hợp lệ.
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidEmail(value) {
  return typeof value === 'string' && EMAIL_REGEX.test(value.trim());
}

/**
 * Kiểm tra chuỗi thời gian chuẩn ISO 8601.
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidIsoTimestamp(value) {
  return (
    typeof value === 'string' &&
    ISO_8601_REGEX.test(value.trim()) &&
    !Number.isNaN(Date.parse(value.trim()))
  );
}

/**
 * Ghi log đồng bộ thất bại một cách an toàn để không che khuất lỗi gốc.
 * @param {{ student_id: string, old_email: string, new_email: string, http_status: number, error_message: string }} info
 */
async function writeFailedSyncLog({ student_id, old_email, new_email, http_status, error_message }) {
  try {
    await prisma.syncLog.create({
      data: {
        student_id: (student_id || 'UNKNOWN').slice(0, 20),
        old_email: (old_email || '').slice(0, 255),
        new_email: (new_email || '').slice(0, 255),
        status: 'FAILED',
        http_status: typeof http_status === 'number' ? http_status : null,
        error_message,
      },
    });
  } catch (logError) {
    console.error('[LMS] Không thể ghi SyncLog thất bại:', logError);
  }
}

/**
 * GET /api/students
 * Lấy danh sách sinh viên hiện có trên LMS (giữ nguyên hợp đồng API).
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
    console.error('[LMS] Lỗi lấy danh sách sinh viên:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi lấy danh sách sinh viên LMS',
    });
  }
});

/**
 * GET /api/sync/stats
 * Thống kê tổng quan cho 4 thẻ ở đầu trang LMS.
 */
app.get('/api/sync/stats', async (req, res) => {
  try {
    const [totalStudents, successCount, failedCount, latestLog] = await Promise.all([
      prisma.student.count(),
      prisma.syncLog.count({ where: { status: 'SUCCESS' } }),
      prisma.syncLog.count({ where: { status: 'FAILED' } }),
      prisma.syncLog.findFirst({
        orderBy: [{ synced_at: 'desc' }, { id: 'desc' }],
        select: { synced_at: true },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        totalStudents,
        successCount,
        failedCount,
        lastSyncedAt: latestLog ? latestLog.synced_at : null,
      },
    });
  } catch (error) {
    console.error('[LMS] Lỗi lấy thống kê đồng bộ:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi lấy thống kê đồng bộ',
    });
  }
});

/**
 * GET /api/sync/logs
 * Hỗ trợ lọc & phân trang: ?status=SUCCESS|FAILED&q=SV001&student_id=SV001&page=1&limit=10
 * Khi không truyền page/limit vẫn trả toàn bộ danh sách trong `data` để tương thích tuyệt đối.
 */
app.get('/api/sync/logs', async (req, res) => {
  try {
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawStudentId = typeof req.query.student_id === 'string' ? req.query.student_id.trim() : '';

    const where = {};
    if (rawStatus === 'SUCCESS' || rawStatus === 'FAILED') {
      where.status = rawStatus;
    }
    if (rawStudentId) {
      where.student_id = rawStudentId;
    } else if (rawQuery) {
      where.student_id = { contains: rawQuery };
    }

    const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));

    const total = await prisma.syncLog.count({ where });

    const logs = await prisma.syncLog.findMany({
      where,
      orderBy: [{ synced_at: 'desc' }, { id: 'desc' }],
      ...(hasPagination ? { skip: (page - 1) * limit, take: limit } : {}),
    });

    const effectiveLimit = hasPagination ? limit : Math.max(total, 1);
    const totalPages = hasPagination ? Math.max(1, Math.ceil(total / limit)) : 1;

    return res.status(200).json({
      success: true,
      data: logs,
      pagination: {
        page: hasPagination ? page : 1,
        limit: effectiveLimit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    console.error('[LMS] Lỗi lấy SyncLogs:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi lấy lịch sử đồng bộ',
    });
  }
});

/**
 * GET /api/admin/maintenance
 * Trả về trạng thái chế độ giả lập LMS ngừng hoạt động.
 */
app.get('/api/admin/maintenance', (req, res) => {
  return res.status(200).json({
    success: true,
    maintenance: maintenanceMode,
  });
});

/**
 * POST /api/admin/maintenance
 * Bật hoặc tắt chế độ bảo trì / ngừng hoạt động trong bộ nhớ.
 */
app.post('/api/admin/maintenance', (req, res) => {
  const body = req.body || {};
  if (typeof body.enabled === 'boolean') {
    maintenanceMode = body.enabled;
  } else if (typeof body.maintenance === 'boolean') {
    maintenanceMode = body.maintenance;
  } else {
    maintenanceMode = !maintenanceMode;
  }

  console.log(`[LMS] Chế độ LMS ngừng hoạt động: ${maintenanceMode ? 'BẬT' : 'TẮT'}`);

  return res.status(200).json({
    success: true,
    maintenance: maintenanceMode,
    message: maintenanceMode
      ? 'Đã bật chế độ LMS ngừng hoạt động (HTTP 503)'
      : 'Đã tắt chế độ ngừng hoạt động, LMS sẵn sàng nhận đồng bộ',
  });
});

/**
 * POST /api/admin/reset
 * Xóa toàn bộ SyncLog và khôi phục 10 sinh viên về email ban đầu.
 */
app.post('/api/admin/reset', async (req, res) => {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.syncLog.deleteMany({});
      await tx.student.deleteMany({});
      await tx.student.createMany({
        data: INITIAL_STUDENTS,
      });
    });

    console.log('[LMS] Đã reset toàn bộ SyncLog và seed lại 10 sinh viên ban đầu.');

    return res.status(200).json({
      success: true,
      message: 'Đã xóa toàn bộ SyncLog và khôi phục 10 sinh viên về dữ liệu ban đầu',
    });
  } catch (error) {
    console.error('[LMS] Lỗi khi reset dữ liệu demo:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi reset dữ liệu demo',
    });
  }
});

/**
 * POST /api/sync/email
 * Endpoint nhận sự kiện đồng bộ email từ hệ thống Academic.
 */
app.post('/api/sync/email', async (req, res) => {
  const body = req.body || {};
  const studentId = typeof body.student_id === 'string' ? body.student_id.trim() : '';
  const oldEmail = typeof body.old_email === 'string' ? body.old_email.trim().toLowerCase() : '';
  const newEmail = typeof body.new_email === 'string' ? body.new_email.trim().toLowerCase() : '';
  const timestamp = typeof body.timestamp === 'string' ? body.timestamp.trim() : '';

  // 0. Nếu đang bật chế độ giả lập LMS ngừng hoạt động -> trả 503 và ghi SyncLog FAILED
  if (maintenanceMode) {
    const maintenanceMessage = 'LMS đang bảo trì, vui lòng thử lại sau';
    await writeFailedSyncLog({
      student_id: studentId,
      old_email: oldEmail,
      new_email: newEmail,
      http_status: 503,
      error_message: maintenanceMessage,
    });
    return res.status(503).json({
      success: false,
      message: maintenanceMessage,
    });
  }

  // 1. Validate toàn bộ payload đầu vào
  const validationErrors = [];
  if (!studentId) validationErrors.push('Thiếu hoặc sai student_id');
  if (!isValidEmail(oldEmail)) validationErrors.push('Thiếu hoặc sai định dạng old_email');
  if (!isValidEmail(newEmail)) validationErrors.push('Thiếu hoặc sai định dạng new_email');
  if (!isValidIsoTimestamp(timestamp)) {
    validationErrors.push('Thiếu hoặc sai định dạng timestamp (ISO 8601)');
  }

  if (validationErrors.length > 0) {
    const errorMessage = validationErrors.join('; ');
    await writeFailedSyncLog({
      student_id: studentId,
      old_email: oldEmail,
      new_email: newEmail,
      http_status: 400,
      error_message: errorMessage,
    });
    return res.status(400).json({
      success: false,
      message: errorMessage,
    });
  }

  try {
    // 2. Kiểm tra sinh viên tồn tại trong LMS
    const student = await prisma.student.findUnique({
      where: { student_id: studentId },
    });

    if (!student) {
      const errorMessage = `Không tìm thấy sinh viên với mã ${studentId} trên LMS`;
      await writeFailedSyncLog({
        student_id: studentId,
        old_email: oldEmail,
        new_email: newEmail,
        http_status: 404,
        error_message: errorMessage,
      });
      return res.status(404).json({
        success: false,
        message: errorMessage,
      });
    }

    // 3. Idempotent: nếu LMS đã có đúng new_email của sinh viên này thì vẫn trả 200 và ghi SyncLog SUCCESS
    if (student.email === newEmail) {
      await prisma.$transaction(async (tx) => {
        await tx.syncLog.create({
          data: {
            student_id: studentId,
            old_email: oldEmail,
            new_email: newEmail,
            status: 'SUCCESS',
            http_status: 200,
            error_message: null,
          },
        });
      });

      return res.status(200).json({
        success: true,
        message: 'LMS đồng bộ email thành công',
      });
    }

    // 4. Kiểm tra trùng new_email với sinh viên khác trên LMS
    const duplicateOwner = await prisma.student.findUnique({
      where: { email: newEmail },
    });

    if (duplicateOwner && duplicateOwner.student_id !== studentId) {
      const errorMessage = `Email ${newEmail} đã bị trùng với sinh viên ${duplicateOwner.student_id} trên LMS`;
      await writeFailedSyncLog({
        student_id: studentId,
        old_email: oldEmail,
        new_email: newEmail,
        http_status: 409,
        error_message: errorMessage,
      });
      return res.status(409).json({
        success: false,
        message: errorMessage,
      });
    }

    // 5. Cập nhật email và ghi SyncLog SUCCESS trong cùng một transaction của Prisma
    await prisma.$transaction(async (tx) => {
      await tx.student.update({
        where: { student_id: studentId },
        data: { email: newEmail },
      });

      await tx.syncLog.create({
        data: {
          student_id: studentId,
          old_email: oldEmail,
          new_email: newEmail,
          status: 'SUCCESS',
          http_status: 200,
          error_message: null,
        },
      });
    });

    console.log(`[LMS] Đồng bộ email thành công cho ${studentId}: ${oldEmail} -> ${newEmail}`);

    return res.status(200).json({
      success: true,
      message: 'LMS đồng bộ email thành công',
    });
  } catch (error) {
    console.error('[LMS] Lỗi server khi đồng bộ email:', error);
    const errorMessage = error.message || 'Lỗi server nội bộ';
    await writeFailedSyncLog({
      student_id: studentId,
      old_email: oldEmail,
      new_email: newEmail,
      http_status: 500,
      error_message: errorMessage,
    });

    return res.status(500).json({
      success: false,
      message: `Lỗi máy chủ LMS: ${errorMessage}`,
    });
  }
});

module.exports = app;
