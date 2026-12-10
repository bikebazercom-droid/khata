import { defineConfig } from "drizzle-kit";
import path from "path";

const databaseUrl = process.env.MYSQL_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL (or MYSQL_DATABASE_URL), ensure the MySQL database is provisioned");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "mysql",
  dbCredentials: {
    url: databaseUrl,
  },
});
