import path from "path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getDb } from "./client";

export const runMigrations = () =>
  migrate(getDb(), { migrationsFolder: path.join(__dirname, "migrations") });
