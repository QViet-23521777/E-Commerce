// ĐƠN KẸT, BẢN NHIỀU BƯỚC (LangGraph): quyết định, làm luôn, chờ kết quả, chưa xong thì tính tiếp.
//
//   xem ──► quyet_dinh ──► lam ──► cho ──► xem ...
//    └──► bao_kho (giao hết, hết giờ, hoặc không còn cách nào)
//
// Đồ thị này chưa nối vào hệ thống thật. `World` là thế giới mà nó nhìn và tác động: hiện chỉ có bản giả lập.
// `lam` luôn đi qua luật của máy chủ (World.act), nên người quyết định là ai thì việc sai luật cũng bị chặn.

import { Annotation, END, START, StateGraph } from "@langchain/langgraph";

export type Act = { kind: "invite"; driver: string; ids: string[] } | { kind: "nudge"; driver: string }
  /** Hỏi vì sao từ chối; xin kho lân cận cho mượn người (kho đó đồng ý mới được). */
  | { kind: "ask"; driver: string } | { kind: "borrow"; hub: string };
/** `stop`: bỏ cuộc, báo kho. `waitMin`: xem lại sau chừng này phút dù chưa có gì mới. */
export type Decision = { acts: Act[]; stop?: boolean; waitMin?: number };
export type World = {
  /** Còn kiện chưa ai nhận và còn thời gian. */
  open: () => boolean;
  /** Làm từng việc; trả về lý do của những việc bị luật chặn. */
  act: (acts: Act[]) => string[];
  /** Tới lúc có chuyện mới, hoặc tối đa `max` phút. */
  wait: (max?: number) => void | Promise<void>;
};
/** `refused`: những việc vừa bị chặn ở bước trước. */
export type Decide = (refused: string[], step: number) => Promise<Decision>;

export const MAX_ROUNDS = 40;

const State = Annotation.Root({
  step: Annotation<number>,
  refused: Annotation<string[]>,
  decision: Annotation<Decision | null>,
  next: Annotation<"quyet_dinh" | "lam" | "bao_kho">,
});
type S = typeof State.State;

export async function runLoop(world: World, decide: Decide): Promise<{ steps: number }> {
  const xem = (s: S): Partial<S> => ({ next: world.open() && s.step < MAX_ROUNDS ? "quyet_dinh" : "bao_kho" });
  const quyet_dinh = async (s: S): Promise<Partial<S>> => {
    const decision = await decide(s.refused, s.step);
    return { decision, step: s.step + 1, next: decision.stop ? "bao_kho" : "lam" };
  };
  const lam = (s: S): Partial<S> => ({ refused: world.act(s.decision!.acts) });
  const cho = async (s: S): Promise<Partial<S>> => {
    // Bị chặn hết thì cho sửa sau 1 phút, không đứng đợi việc chưa hề được làm.
    const nothingDone = s.refused.length > 0 && s.refused.length === s.decision!.acts.length;
    await world.wait(nothingDone ? 1 : s.decision!.waitMin);
    return {};
  };
  const graph = new StateGraph(State)
    .addNode("xem", xem).addNode("quyet_dinh", quyet_dinh).addNode("lam", lam).addNode("cho", cho).addNode("bao_kho", () => ({}))
    .addEdge(START, "xem")
    .addConditionalEdges("xem", (s: S) => s.next, ["quyet_dinh", "bao_kho"])
    .addConditionalEdges("quyet_dinh", (s: S) => s.next, ["lam", "bao_kho"])
    .addEdge("lam", "cho").addEdge("cho", "xem").addEdge("bao_kho", END)
    .compile();
  const s = await graph.invoke({ step: 0, refused: [], decision: null }, { recursionLimit: MAX_ROUNDS * 4 + 10 });
  return { steps: s.step };
}
