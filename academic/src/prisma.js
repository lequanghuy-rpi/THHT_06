const { PrismaClient } = require('@prisma/client');

// Khởi tạo PrismaClient dùng chung trong hệ thống Academic
const prisma = new PrismaClient();

module.exports = prisma;
