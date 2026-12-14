import { afterEach, describe, expect, it, vi } from "vitest";
import { onLoginNotice, setLoginNotice, takeLoginNotice } from "./loginNotice";

afterEach(() => sessionStorage.clear());

describe("loginNotice", () => {
  it("guarda um aviso que é lido uma vez só", () => {
    setLoginNotice("Entre de novo.");
    expect(takeLoginNotice()).toBe("Entre de novo.");
    expect(takeLoginNotice()).toBeNull();
  });

  it("avisa quem está ouvindo quando chega um aviso novo", () => {
    const listener = vi.fn();
    const stop = onLoginNotice(listener);
    setLoginNotice("x");
    stop();
    setLoginNotice("y");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
