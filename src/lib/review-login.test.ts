import { describe, expect, it } from "vitest";
import { isReviewEmail, reviewCodeFor, reviewLogin } from "./review-login";

const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;
const on = env({ REVIEW_LOGIN_EMAIL: " Review@Example.com ", REVIEW_LOGIN_CODE: "042917" });

describe("review login (T-0609)", () => {
  it("is off unless both vars are set", () => {
    expect(reviewLogin(env({}))).toBeNull();
    expect(reviewLogin(env({ REVIEW_LOGIN_EMAIL: "review@example.com" }))).toBeNull();
    expect(reviewLogin(env({ REVIEW_LOGIN_CODE: "123456" }))).toBeNull();
  });

  it("is off when the code isn't six digits or the email isn't one", () => {
    for (const code of ["12345", "1234567", "12345a", "abcdef", ""]) {
      expect(reviewLogin(env({ REVIEW_LOGIN_EMAIL: "review@example.com", REVIEW_LOGIN_CODE: code }))).toBeNull();
    }
    expect(reviewLogin(env({ REVIEW_LOGIN_EMAIL: "review", REVIEW_LOGIN_CODE: "123456" }))).toBeNull();
  });

  it("normalizes the email", () => {
    expect(reviewLogin(on)).toEqual({ email: "review@example.com", code: "042917" });
    expect(isReviewEmail("REVIEW@example.com", on)).toBe(true);
    expect(isReviewEmail("player@example.com", on)).toBe(false);
    expect(isReviewEmail(undefined, on)).toBe(false);
    expect(isReviewEmail("review@example.com", env({}))).toBe(false);
  });

  it("gives the fixed code only to the review address, only for sign-in", () => {
    expect(reviewCodeFor("review@example.com", "sign-in", on)).toBe("042917");
    expect(reviewCodeFor("Review@Example.com", "sign-in", on)).toBe("042917");
    expect(reviewCodeFor("review@example.com", "forget-password", on)).toBeUndefined();
    expect(reviewCodeFor("player@example.com", "sign-in", on)).toBeUndefined();
    expect(reviewCodeFor("review@example.com", "sign-in", env({}))).toBeUndefined();
  });
});
