import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StrongLoginNotice } from "./StrongLoginNotice";

afterEach(cleanup);

describe("StrongLoginNotice", () => {
  it("explica o bloqueio e leva à conta ou ao novo login", () => {
    const onOpenAccount = vi.fn();
    const onSignOut = vi.fn();
    render(<StrongLoginNotice onOpenAccount={onOpenAccount} onSignOut={onSignOut} />);
    expect(screen.getByRole("status")).toHaveTextContent(/exige senha ou passkey/i);
    fireEvent.click(screen.getByRole("button", { name: /cadastrar passkey/i }));
    fireEvent.click(screen.getByRole("button", { name: /sair e entrar/i }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
