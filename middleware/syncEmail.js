const axios = require('axios');

const DEFAULT_LMS_SYNC_URL = 'http://localhost:3001/api/sync/email';
const REQUEST_TIMEOUT_MS = 5000;
const MAX_RETRIES = 3;
// Thời gian chờ exponential backoff (ms): 1s, 2s, 4s
const RETRY_DELAYS_MS = [1000, 2000, 4000];

/**
 * Tạm dừng thực thi trong khoảng thời gian ms.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Xác định lỗi có nên retry hay không:
 * - Lỗi mạng (không nhận được response từ LMS, timeout, ECONNREFUSED...): retry
 * - Lỗi HTTP 5xx từ LMS: retry
 * - Lỗi HTTP 4xx (dữ liệu sai, 404, 409...): KHÔNG retry
 * @param {import('axios').AxiosError} error
 * @returns {boolean}
 */
function shouldRetry(error) {
  if (!error.response) {
    // Không có response -> lỗi mạng / timeout / LMS chưa bật
    return true;
  }

  const status = error.response.status;
  return status >= 500 && status < 600;
}

/**
 * Đẩy sự kiện đổi email sinh viên từ Academic sang hệ thống LMS.
 * Hàm không bao giờ ném lỗi ra ngoài để đảm bảo không làm sập Academic khi LMS gặp sự cố.
 *
 * @param {{ student_id: string, old_email: string, new_email: string, timestamp: string }} payload
 * @returns {Promise<{ ok: boolean, status: number | null, message: string }>}
 */
async function syncEmailToLMS({ student_id, old_email, new_email, timestamp }) {
  const targetUrl = process.env.LMS_SYNC_URL || DEFAULT_LMS_SYNC_URL;
  const body = {
    student_id,
    old_email,
    new_email,
    timestamp: timestamp || new Date().toISOString(),
  };

  console.log('[Middleware] Bắt đầu đồng bộ email sang LMS:', {
    url: targetUrl,
    payload: body,
  });

  // Tổng số lần gửi tối đa = 1 lần đầu + MAX_RETRIES (3 lần retry)
  for (let retryCount = 0; retryCount <= MAX_RETRIES; retryCount++) {
    try {
      const response = await axios.post(targetUrl, body, {
        headers: {
          'Content-Type': 'application/json',
        },
        timeout: REQUEST_TIMEOUT_MS,
      });

      const { status, data } = response;
      console.log('[Middleware] Nhận response từ LMS:', {
        status,
        data,
        retriesUsed: retryCount,
      });

      // Coi là đồng bộ hoàn tất 100% khi LMS trả HTTP 200 và success === true
      if (status === 200 && data && data.success === true) {
        return {
          ok: true,
          status,
          message: data.message || 'LMS đồng bộ email thành công',
        };
      }

      // Trường hợp hiếm: HTTP 2xx nhưng không đúng format success === true
      return {
        ok: false,
        status,
        message: (data && data.message) || 'Phản hồi từ LMS không xác nhận thành công',
      };
    } catch (error) {
      const status = error.response ? error.response.status : null;
      const responseMessage =
        error.response && error.response.data && error.response.data.message
          ? error.response.data.message
          : error.message;

      console.error('[Middleware] Lỗi khi gọi LMS:', {
        attempt: retryCount + 1,
        retriesUsed: retryCount,
        status,
        message: responseMessage,
      });

      // Nếu không thuộc diện retry (vd 4xx) hoặc đã hết 3 lần retry thì trả kết quả lỗi
      if (!shouldRetry(error) || retryCount === MAX_RETRIES) {
        return {
          ok: false,
          status: status || 503,
          message: responseMessage || 'Không thể đồng bộ email sang LMS',
        };
      }

      const delayMs = RETRY_DELAYS_MS[retryCount] || 4000;
      console.warn(
        `[Middleware] Đang retry lần ${retryCount + 1}/${MAX_RETRIES} sau ${delayMs}ms...`
      );
      await sleep(delayMs);
    }
  }

  return {
    ok: false,
    status: 503,
    message: 'Đồng bộ sang LMS thất bại sau các lần thử lại',
  };
}

module.exports = {
  syncEmailToLMS,
};
