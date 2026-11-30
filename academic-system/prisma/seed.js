// ============================================================
// Seed Data - Tạo 10 sinh viên mẫu (SV001 → SV010)
// Chạy: npm run seed
// ============================================================

const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

const students = [
  { student_id: "SV001", full_name: "Nguyễn Văn An",    email: "an.nv@university.edu.vn" },
  { student_id: "SV002", full_name: "Trần Thị Bình",    email: "binh.tt@university.edu.vn" },
  { student_id: "SV003", full_name: "Lê Hoàng Cường",   email: "cuong.lh@university.edu.vn" },
  { student_id: "SV004", full_name: "Phạm Minh Dũng",   email: "dung.pm@university.edu.vn" },
  { student_id: "SV005", full_name: "Hoàng Thị Em",     email: "em.ht@university.edu.vn" },
  { student_id: "SV006", full_name: "Vũ Đức Phong",     email: "phong.vd@university.edu.vn" },
  { student_id: "SV007", full_name: "Đặng Thùy Giang",  email: "giang.dt@university.edu.vn" },
  { student_id: "SV008", full_name: "Bùi Quốc Hải",     email: "hai.bq@university.edu.vn" },
  { student_id: "SV009", full_name: "Ngô Thanh Ivy",     email: "ivy.nt@university.edu.vn" },
  { student_id: "SV010", full_name: "Đinh Công Khải",    email: "khai.dc@university.edu.vn" },
];

async function main() {
  console.log("🌱 Bắt đầu seed dữ liệu sinh viên...\n");

  for (const s of students) {
    const student = await prisma.student.upsert({
      where: { student_id: s.student_id },
      update: {},          // Không ghi đè nếu đã tồn tại
      create: s,
    });
    console.log(`  ✅ ${student.student_id} - ${student.full_name} (${student.email})`);
  }

  console.log("\n🎉 Seed hoàn tất! Đã thêm 10 sinh viên mẫu.");
}

main()
  .catch((e) => {
    console.error("❌ Seed thất bại:", e.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
