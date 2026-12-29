// In ra các mô hình Gemini mà khoá của bạn dùng được để chat (generateContent).
// Chạy: npm run gemini:models

import { GoogleGenAI } from "@google/genai";

if (!process.env.GEMINI_API_KEY) {
  console.error("Chưa có GEMINI_API_KEY trong file .env");
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
for await (const m of await ai.models.list()) {
  if (m.supportedActions?.includes("generateContent")) {
    console.log(`${(m.name ?? "").replace("models/", "").padEnd(40)} ${m.displayName ?? ""}`);
  }
}
console.log("\nChép tên ở cột đầu vào GEMINI_MODEL trong .env");
