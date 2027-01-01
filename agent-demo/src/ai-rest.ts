// NGHỈ GỌI AI KHI AI ĐANG HỎNG (hết lượt miễn phí, quá tải, sai khoá...).
// Không trả lời được 2 lần liền thì nghỉ 15 phút, trong lúc đó code tự chọn. Hết giờ nghỉ thì gọi thử một lần:
// được thì dùng AI lại, không được thì nghỉ tiếp.

const MAX_FAILS = 2;
const REST_MS = 15 * 60_000;

export class AiRest {
  private inRow = 0;
  private until = 0;
  /** Tổng số lần hỏng, để biết lần gọi vừa rồi có phải do AI không trả lời. */
  fails = 0;
  constructor(private now: () => number = Date.now) {}

  resting = (): boolean => this.now() < this.until;
  worked(): void {
    if (this.inRow >= MAX_FAILS) console.log("🧠 AI đã trả lời lại, dùng AI tiếp.");
    this.inRow = 0;
    this.until = 0;
  }
  failed(): void {
    this.fails++;
    if (++this.inRow < MAX_FAILS) return;
    this.until = this.now() + REST_MS;
    console.log(`💤 AI không trả lời ${this.inRow} lần liền. Nghỉ gọi AI ${REST_MS / 60_000} phút, code tự chọn.`);
  }
}

export const aiRest = new AiRest();
