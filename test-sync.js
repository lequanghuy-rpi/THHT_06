const assert = require('assert');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

// Dùng axios đã cài trong thư mục middleware (không cần cài thêm ở root)
const axios = require('./middleware/node_modules/axios');

const ACADEMIC_BASE_URL = process.env.ACADEMIC_URL || 'http://localhost:3000';
const LMS_BASE_URL = process.env.LMS_URL || 'http://localhost:3001';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isServerUp(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(url, name, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isServerUp(url)) return;
    await sleep(300);
  }
  throw new Error(`Timeout chờ ${name} khởi động tại ${url}`);
}

function startService(dirName, label) {
  const cwd = path.join(__dirname, dirName);
  const child = spawn(process.execPath, ['server.js'], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });

  child.stdout.on('data', (chunk) => {
    process.stdout.write(`[${label}] ${chunk}`);
  });
  child.stderr.on('data', (chunk) => {
    process.stderr.write(`[${label} ERR] ${chunk}`);
  });

  return child;
}

async function stopService(child) {
  if (!child || child.killed) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch (_) {}
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function runTests() {
  let academicProc = null;
  let lmsProc = null;
  let lmsManagedByTest = false;

  try {
    const lmsAlreadyUp = await isServerUp(`${LMS_BASE_URL}/api/students`);
    const academicAlreadyUp = await isServerUp(`${ACADEMIC_BASE_URL}/api/students`);

    if (!lmsAlreadyUp) {
      console.log('==> Đang khởi động LMS server...');
      lmsProc = startService('lms', 'LMS');
      lmsManagedByTest = true;
      await waitForServer(`${LMS_BASE_URL}/api/students`, 'LMS');
    } else {
      console.log('==> Phát hiện LMS đang chạy sẵn tại', LMS_BASE_URL);
    }

    if (!academicAlreadyUp) {
      console.log('==> Đang khởi động Academic server...');
      academicProc = startService('academic', 'Academic');
      await waitForServer(`${ACADEMIC_BASE_URL}/api/students`, 'Academic');
    } else {
      console.log('==> Phát hiện Academic đang chạy sẵn tại', ACADEMIC_BASE_URL);
    }

    // Lấy trạng thái ban đầu của SV001 để cuối test khôi phục lại
    const initialStudentsRes = await axios.get(`${ACADEMIC_BASE_URL}/api/students`);
    const initialSv001 = initialStudentsRes.data.data.find((s) => s.student_id === 'SV001');
    const initialSv002 = initialStudentsRes.data.data.find((s) => s.student_id === 'SV002');
    assert(initialSv001, 'Phải có sinh viên SV001 trong Academic DB (hãy chạy seed trước)');
    assert(initialSv002, 'Phải có sinh viên SV002 trong Academic DB (hãy chạy seed trước)');

    const testNewEmail = `an.nguyen.test.${Date.now()}@university.edu.vn`;

    // ------------------------------------------------------------------
    // TEST 1: Đổi email SV001 trên Academic -> kiểm tra LMS đã đổi & SyncLog SUCCESS
    // ------------------------------------------------------------------
    console.log('\n[TEST 1] Đổi email SV001 trên Academic và kiểm tra đồng bộ LMS...');
    const updateRes = await axios.put(`${ACADEMIC_BASE_URL}/api/students/SV001/email`, {
      new_email: testNewEmail,
    });
    assert.strictEqual(updateRes.status, 200);
    assert.strictEqual(updateRes.data.success, true);
    assert.strictEqual(updateRes.data.sync.ok, true, 'Middleware phải báo đồng bộ thành công');
    assert.strictEqual(updateRes.data.sync.status, 200);

    const lmsStudentsRes = await axios.get(`${LMS_BASE_URL}/api/students`);
    const lmsSv001 = lmsStudentsRes.data.data.find((s) => s.student_id === 'SV001');
    assert.strictEqual(lmsSv001.email, testNewEmail, 'Email SV001 trên LMS phải được cập nhật');

    const logsRes = await axios.get(`${LMS_BASE_URL}/api/sync/logs`);
    const latestSuccessLog = logsRes.data.data.find(
      (l) => l.student_id === 'SV001' && l.new_email === testNewEmail && l.status === 'SUCCESS'
    );
    assert(latestSuccessLog, 'Phải có 1 dòng SyncLog SUCCESS cho lần đổi email SV001');
    console.log('✓ PASS TEST 1');

    // ------------------------------------------------------------------
    // TEST 2: Sai student_id (404) trên cả Academic và LMS
    // ------------------------------------------------------------------
    console.log('\n[TEST 2] Kiểm tra lỗi sai student_id (404)...');
    const academic404 = await axios.put(
      `${ACADEMIC_BASE_URL}/api/students/SV999/email`,
      { new_email: 'khongtontai@university.edu.vn' },
      { validateStatus: () => true }
    );
    assert.strictEqual(academic404.status, 404);

    const lms404 = await axios.post(
      `${LMS_BASE_URL}/api/sync/email`,
      {
        student_id: 'SV999',
        old_email: 'old@university.edu.vn',
        new_email: 'new@university.edu.vn',
        timestamp: new Date().toISOString(),
      },
      { validateStatus: () => true }
    );
    assert.strictEqual(lms404.status, 404);
    assert.strictEqual(lms404.data.success, false);
    console.log('✓ PASS TEST 2');

    // ------------------------------------------------------------------
    // TEST 3: Email trùng (409) trên cả Academic và LMS
    // ------------------------------------------------------------------
    console.log('\n[TEST 3] Kiểm tra lỗi email trùng (409)...');
    const academic409 = await axios.put(
      `${ACADEMIC_BASE_URL}/api/students/SV001/email`,
      { new_email: initialSv002.email },
      { validateStatus: () => true }
    );
    assert.strictEqual(academic409.status, 409);

    const lms409 = await axios.post(
      `${LMS_BASE_URL}/api/sync/email`,
      {
        student_id: 'SV001',
        old_email: testNewEmail,
        new_email: initialSv002.email,
        timestamp: new Date().toISOString(),
      },
      { validateStatus: () => true }
    );
    assert.strictEqual(lms409.status, 409);
    assert.strictEqual(lms409.data.success, false);
    console.log('✓ PASS TEST 3');

    // ------------------------------------------------------------------
    // TEST 4: Thiếu field (400) trên cả Academic và LMS
    // ------------------------------------------------------------------
    console.log('\n[TEST 4] Kiểm tra lỗi thiếu field (400)...');
    const academic400 = await axios.put(
      `${ACADEMIC_BASE_URL}/api/students/SV001/email`,
      {},
      { validateStatus: () => true }
    );
    assert.strictEqual(academic400.status, 400);

    const lms400 = await axios.post(
      `${LMS_BASE_URL}/api/sync/email`,
      { student_id: 'SV001' },
      { validateStatus: () => true }
    );
    assert.strictEqual(lms400.status, 400);
    assert.strictEqual(lms400.data.success, false);
    console.log('✓ PASS TEST 4');

    // Kiểm tra các lỗi 404/409/400 gọi trực tiếp tới LMS đều được ghi SyncLog FAILED
    const failedLogsRes = await axios.get(`${LMS_BASE_URL}/api/sync/logs`);
    const failedLogs = failedLogsRes.data.data.filter((l) => l.status === 'FAILED');
    assert(failedLogs.length >= 3, 'LMS phải ghi SyncLog FAILED cho các request lỗi');

    // ------------------------------------------------------------------
    // TEST 5: Tắt LMS rồi đổi email -> middleware retry 3 lần (1s, 2s, 4s) rồi báo lỗi,
    //         Academic vẫn chạy bình thường và không bị sập.
    // ------------------------------------------------------------------
    console.log('\n[TEST 5] Tắt LMS rồi đổi email (kiểm tra retry & Academic không sập)...');
    if (lmsManagedByTest) {
      await stopService(lmsProc);
      lmsProc = null;

      const startTime = Date.now();
      const offlineEmail = `an.nguyen.offline.${Date.now()}@university.edu.vn`;
      const offlineRes = await axios.put(`${ACADEMIC_BASE_URL}/api/students/SV001/email`, {
        new_email: offlineEmail,
      });
      const elapsedMs = Date.now() - startTime;

      assert.strictEqual(offlineRes.status, 200, 'Academic vẫn phải trả HTTP 200 khi LMS tắt');
      assert.strictEqual(offlineRes.data.success, true);
      assert.strictEqual(offlineRes.data.sync.ok, false, 'Middleware phải báo đồng bộ thất bại');
      assert(elapsedMs >= 6500, `Thời gian retry (1s+2s+4s) phải >= 6.5s, thực tế: ${elapsedMs}ms`);

      // Kiểm tra Academic vẫn sống bình thường sau lỗi LMS
      const healthCheck = await axios.get(`${ACADEMIC_BASE_URL}/api/students`);
      assert.strictEqual(healthCheck.status, 200);
      console.log(`✓ PASS TEST 5 (retry hoàn tất sau ${elapsedMs}ms, Academic vẫn hoạt động bình thường)`);

      // Bật lại LMS để khôi phục email ban đầu cho SV001
      console.log('\n==> Đang bật lại LMS để khôi phục email gốc cho SV001...');
      lmsProc = startService('lms', 'LMS');
      await waitForServer(`${LMS_BASE_URL}/api/students`, 'LMS');
      await axios.put(`${ACADEMIC_BASE_URL}/api/students/SV001/email`, {
        new_email: initialSv001.email,
      });
    } else {
      console.log(
        '! Bỏ qua tự động tắt LMS vì LMS đang chạy từ tiến trình bên ngoài. ' +
          'Hãy tắt LMS thủ công hoặc dừng server trước khi chạy `node test-sync.js` để test tự động case 5.'
      );
    }

    console.log('\n=== TẤT CẢ CÁC BÀI KIỂM THỬ ĐÃ HOÀN TẤT THÀNH CÔNG ===');
  } finally {
    await stopService(academicProc);
    await stopService(lmsProc);
  }
}

runTests().catch((error) => {
  console.error('\n[TEST FAILED]', error);
  process.exit(1);
});
