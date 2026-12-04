const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const INITIAL_STUDENTS = [
  { student_id: 'SV001', full_name: 'Nguyễn Văn An', email: 'an.nv@university.edu.vn' },
  { student_id: 'SV002', full_name: 'Trần Thị Bình', email: 'binh.tt@university.edu.vn' },
  { student_id: 'SV003', full_name: 'Lê Hoàng Cường', email: 'cuong.lh@university.edu.vn' },
  { student_id: 'SV004', full_name: 'Phạm Minh Dũng', email: 'dung.pm@university.edu.vn' },
  { student_id: 'SV005', full_name: 'Hoàng Thị Em', email: 'em.ht@university.edu.vn' },
  { student_id: 'SV006', full_name: 'Vũ Đức Phong', email: 'phong.vd@university.edu.vn' },
  { student_id: 'SV007', full_name: 'Đặng Thùy Giang', email: 'giang.dt@university.edu.vn' },
  { student_id: 'SV008', full_name: 'Bùi Quốc Hải', email: 'hai.bq@university.edu.vn' },
  { student_id: 'SV009', full_name: 'Ngô Thanh Ivy', email: 'ivy.nt@university.edu.vn' },
  { student_id: 'SV010', full_name: 'Đinh Công Khải', email: 'khai.dc@university.edu.vn' },
];

async function main() {
  console.log('[Academic Seed] Đang seed 10 sinh viên...');

  for (const student of INITIAL_STUDENTS) {
    // Dùng upsert để có thể chạy seed nhiều lần an toàn và khôi phục dữ liệu gốc
    await prisma.student.upsert({
      where: { student_id: student.student_id },
      update: {
        full_name: student.full_name,
        email: student.email,
      },
      create: student,
    });
  }

  console.log('[Academic Seed] Hoàn tất seed 10 sinh viên.');
}

main()
  .catch((error) => {
    console.error('[Academic Seed] Lỗi khi seed dữ liệu:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
