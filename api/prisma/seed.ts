import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { z } from "zod";
import { PrismaClient, Role } from "../src/generated/prisma/client.js";

const seedEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  OWNER_EMAIL: z.string().email("OWNER_EMAIL must be a valid email address"),
  OWNER_PASSWORD: z
    .string()
    .min(8, "OWNER_PASSWORD must be at least 8 characters"),
});

const parsedEnv = seedEnvSchema.safeParse(process.env);
if (!parsedEnv.success) {
  const issues = parsedEnv.error.issues
    .map((issue) => `  - ${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("\n");
  console.error(
    `Invalid or missing environment variables for seeding:\n${issues}\nCheck api/.env against api/.env.example.`,
  );
  process.exit(1);
}

const seedEnv = parsedEnv.data;

const DELIVERY_ZONES: ReadonlyArray<{ name: string; fee: number }> = [
  { name: "Lekki", fee: 350_000 },
  { name: "Victoria Island", fee: 350_000 },
  { name: "Yaba", fee: 300_000 },
  { name: "Ikeja", fee: 400_000 },
  { name: "Mainland", fee: 450_000 },
  { name: "Other", fee: 0 },
];

const pool = new Pool({ connectionString: seedEnv.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main(): Promise<void> {
  for (const zone of DELIVERY_ZONES) {
    await prisma.deliveryZone.upsert({
      where: { name: zone.name },
      update: { fee: zone.fee, isActive: true },
      create: {
        name: zone.name,
        fee: zone.fee,
        isActive: true,
      },
    });
  }

  const ownerEmail = seedEnv.OWNER_EMAIL.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(seedEnv.OWNER_PASSWORD, 12);

  await prisma.user.upsert({
    where: { email: ownerEmail },
    update: {
      role: Role.OWNER,
      emailVerified: true,
    },
    create: {
      name: "Mrs. Bello",
      email: ownerEmail,
      passwordHash,
      role: Role.OWNER,
      emailVerified: true,
    },
  });

  console.log(
    `Seeded ${DELIVERY_ZONES.length} delivery zones and owner account.`,
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
