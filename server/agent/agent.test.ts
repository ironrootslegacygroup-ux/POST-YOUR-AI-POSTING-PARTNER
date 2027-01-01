import { describe, expect, it } from "vitest";
import { CHAT_MODEL, MODE_CONTRACTS, POST_IDENTITY } from "./identity";
import { assemblePrompt, coreBlockFromRules } from "./memory";
import { KEPT_CRAFT_RULES } from "../viralityRuleAudit";

describe("dedicated Post agent Step 1", () => {
  it("identity carries baked-in commands and honesty rules", () => {
    expect(POST_IDENTITY).toContain("AI Posting Partner");
    expect(POST_IDENTITY).toContain("Hook in the first 2 seconds");
    expect(POST_IDENTITY).toContain("Max 2 posts per day");
    expect(POST_IDENTITY).toContain("Brands never mix");
    expect(POST_IDENTITY).toContain("Scores are estimates");
    expect(POST_IDENTITY).toContain("No essay after a reject");
    expect(POST_IDENTITY).not.toMatch(/historical viral hooks database|live trend analyzer|hardcoded/i);
  });

  it("chat/coach run on Haiku", () => {
    expect(CHAT_MODEL).toBe("claude-haiku-4-5");
  });

  it("protected core is the 7 canonical craft rules", () => {
    expect(KEPT_CRAFT_RULES).toHaveLength(7);
    const block = coreBlockFromRules([...KEPT_CRAFT_RULES]);
    expect(block).toContain("Protected core");
    expect(block).toContain("at most 2 videos per day");
  });

  it("memory layers assemble in priority order; testing excluded outside Engine mode", () => {
    const parts = {
      coreBlock: "CORE_BLOCK",
      personalBlock: "PERSONAL_BLOCK",
      testingBlock: "TESTING_BLOCK",
      sessionBlock: "SESSION_BLOCK",
    };
    const coach = assemblePrompt("coach", parts);
    expect(coach.indexOf("CORE_BLOCK")).toBeLessThan(coach.indexOf("PERSONAL_BLOCK"));
    expect(coach.indexOf("PERSONAL_BLOCK")).toBeLessThan(coach.indexOf("SESSION_BLOCK"));
    expect(coach).not.toContain("TESTING_BLOCK");
    expect(coach).toContain(MODE_CONTRACTS.coach);
    const engine = assemblePrompt("engine", parts);
    expect(engine).toContain("TESTING_BLOCK");
  });

  it("copy contract never claims measured trends", () => {
    expect(MODE_CONTRACTS.copy).toContain("Never claim a trend");
    expect(MODE_CONTRACTS.copy).not.toMatch(/trending hashtags|viral hook memory/i);
  });
});
