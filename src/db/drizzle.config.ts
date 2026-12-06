import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";

// Load environment variables
dotenv.config();

const rawUrl = (process.env.DIRECT_URL || process.env.DATABASE_URL || "").trim();
const slashIdx = rawUrl.indexOf("/", rawUrl.indexOf("://") + 3);
const connectionUrl =
  slashIdx !== -1
    ? `${rawUrl.slice(0, slashIdx)}${rawUrl.slice(slashIdx).split(/\s+/)[0]}`
    : rawUrl.split(/\s+/)[0];

if (!connectionUrl) {
  console.warn("DIRECT_URL or DATABASE_URL is not set in environment variables.");
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["public"],
  dbCredentials: {
    url: connectionUrl,
  },
  verbose: true,
});
