import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { OAuthConsentPage } from "./OAuthConsentPage";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

function setup(approveResult: unknown = { data: undefined }) {
  vi.mocked(useQuery).mockImplementation((args) => {
    const name = (
      args.query as unknown as { definitions: { name?: { value: string } }[] }
    ).definitions[0]?.name?.value;

    return [
      {
        data:
          name === "Campaigns"
            ? { campaigns: [{ id: "campaign-1", name: "Harrow" }] }
            : {
                oauthConsentRequest: {
                  clientId: "c1",
                  clientName: "Claude",
                  redirectHost: "claude.ai",
                },
              },
        fetching: false,
        stale: false,
      } as never,
      vi.fn() as never,
    ];
  });

  const approve = vi.fn().mockResolvedValue(approveResult);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false } as never,
    approve as never,
  ]);

  render(
    <MemoryRouter
      initialEntries={[
        "/oauth/consent?client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&code_challenge=abc&code_challenge_method=S256",
      ]}
    >
      <OAuthConsentPage />
    </MemoryRouter>,
  );

  return approve;
}

describe("OAuthConsentPage", () => {
  it("does not approve when the campaign limit is on but nothing is ticked", async () => {
    const approve = setup();
    const user = userEvent.setup();

    await user.click(screen.getByLabelText("Limit to specific campaigns"));
    await user.type(
      screen.getByLabelText("Current password"),
      "hunter2-correct",
    );
    await user.click(screen.getByRole("button", { name: "Allow" }));

    // An empty list means unrestricted to the server, so approving here would
    // hand the client every campaign the user belongs to.
    expect(approve).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /choose at least one campaign/i,
    );
  });

  it("sends the ticked campaigns when the limit is on", async () => {
    const approve = setup();
    const user = userEvent.setup();

    await user.click(screen.getByLabelText("Limit to specific campaigns"));
    await user.click(screen.getByLabelText("Harrow"));
    await user.type(
      screen.getByLabelText("Current password"),
      "hunter2-correct",
    );
    await user.click(screen.getByRole("button", { name: "Allow" }));

    expect(approve).toHaveBeenCalledWith({
      input: expect.objectContaining({
        campaignIds: ["campaign-1"],
        currentPassword: "hunter2-correct",
      }),
    });
  });

  it("does not approve without the current password", async () => {
    const approve = setup();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Allow" }));

    expect(approve).not.toHaveBeenCalled();
  });

  describe("once a redirect has started", () => {
    // jsdom's assign throws and can't be spied on; swap the whole location.
    const realLocation = window.location;
    const assignMock = vi.fn();

    function stubLocation() {
      assignMock.mockClear();
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { ...realLocation, assign: assignMock },
      });
    }

    afterEach(() => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: realLocation,
      });
    });

    it("disables Allow and Deny after Deny is clicked", async () => {
      const approve = setup();
      stubLocation();
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Deny" }));

      expect(assignMock).toHaveBeenCalledTimes(1);
      expect(assignMock.mock.calls[0]?.[0]).toContain("error=access_denied");
      expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();

      await user.click(screen.getByRole("button", { name: "Deny" }));
      expect(assignMock).toHaveBeenCalledTimes(1);
      expect(approve).not.toHaveBeenCalled();
    });

    it("disables Allow and Deny after an approved Allow, and never re-enables them", async () => {
      setup({
        data: { approveOAuthAuthorization: "https://claude.ai/cb?code=x" },
      });
      stubLocation();
      const user = userEvent.setup();

      await user.type(
        screen.getByLabelText("Current password"),
        "hunter2-correct",
      );
      await user.click(screen.getByRole("button", { name: "Allow" }));

      expect(assignMock).toHaveBeenCalledWith("https://claude.ai/cb?code=x");
      expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
    });

    it("leaves both enabled when the approval fails, so the user can retry", async () => {
      setup({ error: { message: "Wrong password", graphQLErrors: [] } });
      stubLocation();
      const user = userEvent.setup();

      await user.type(screen.getByLabelText("Current password"), "nope-nope");
      await user.click(screen.getByRole("button", { name: "Allow" }));

      expect(assignMock).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
    });
  });
});
