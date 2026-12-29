import type { Role } from "../generated/prisma/client.js";

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  emailVerified: boolean;
  createdAt: Date;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: SafeUser;
  }
}
