const { PrismaClient } = require('@prisma/client');
const { INITIAL_STUDENTS } = require('../src/seedData');

const prisma = new PrismaClient();

async function main() {
  console.log('[LMS Seed] Đang seed 10 sinh viên...');

  for (const student of INITIAL_STUDENTS) {
    // Dùng upsert để đồng bộ lại đúng 10 sinh viên gốc giống Academic
    await prisma.student.upsert({
      where: { student_id: student.student_id },
      update: {
        full_name: student.full_name,
        email: student.email,
      },
      create: student,
    });
  }

  console.log('[LMS Seed] Hoàn tất seed 10 sinh viên.');
}

main()
  .catch((error) => {
    console.error('[LMS Seed] Lỗi khi seed dữ liệu:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
