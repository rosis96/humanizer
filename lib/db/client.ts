// Prisma client singleton. Imports the generated @prisma/client, so this file is excluded from
// the base tsconfig and only type-checks after `npm run db:generate`. A dev-time global cache
// avoids exhausting connections on hot reload.
import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
